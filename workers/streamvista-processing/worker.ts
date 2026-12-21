import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm, stat, statfs } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import postgres from "postgres";
import * as common from "oci-common";
import * as objectStorage from "oci-objectstorage";
import { MASTERING_PRESETS, masteringFfmpegArgs } from "../../src/lib/bridge/mastering.ts";

const TESTING_PROJECT_REF = "jbymleftneggcgutlcqu";
const OUTPUT_PREFIX = "streamvista-testing";

type Job = {
  job_id:string; lease_token:string; attempt_count:number; service_order_id:string; entitlement_id:string;
  owner_user_id:string; project_id:string; service_id:string; quantity:number; input_asset_id:string;
  input_storage_path:string; input_file_name:string; input_content_type:string; input_byte_size:string|number;
  input_sha256:string; rendition_profile:string;
};
type Config = {
  workerId:string; databaseUrl:string; ociNamespace:string; ociBucket:string; ociRegion:string;
  ociTenancy:string; ociUser:string; ociFingerprint:string; ociPrivateKey:string;
  sourcePrefix:string; pollIntervalMs:number; leaseSeconds:number; workRoot:string;
  ffmpegPath:string; ffprobePath:string;
};

function required(name:string):string {
  const v=process.env[name]?.trim(); if(!v) throw new Error(`Missing worker setting: ${name}`); return v;
}
export function assertTestingDatabaseUrl(databaseUrl:string,projectRef:string):void {
  const url=new URL(databaseUrl);
  if(url.hostname!==`db.${projectRef}.supabase.co`
     && !(url.hostname.endsWith(".pooler.supabase.com") && url.username.includes(projectRef))) {
    throw new Error("Worker database URL does not match the isolated Testing Supabase project.");
  }
}
export function assertTestingBucket(actual:string,expected:string):void {
  if(!actual||!expected||actual!==expected) throw new Error("OCI bucket does not match the approved Testing bucket.");
}
export function assertSourcePathAllowed(path:string,prefix:string):void {
  const clean=prefix.replace(/^\/+|\/+$/g,"");
  if(!clean || !path.startsWith(`${clean}/`) || path.includes("..") || path.startsWith("/")) {
    throw new Error("Source object is outside the configured OCI Testing prefix.");
  }
}
export function loadConfig():Config {
  if(process.env.STREAMVISTA_WORKER_ENV!=="testing") throw new Error("This worker runs only with STREAMVISTA_WORKER_ENV=testing.");
  const databaseUrl=required("DATABASE_URL");
  assertTestingDatabaseUrl(databaseUrl,TESTING_PROJECT_REF);
  const testingBucket=required("OCI_TESTING_BUCKET");
  assertTestingBucket(testingBucket,required("OCI_EXPECTED_TESTING_BUCKET"));
  const ociRegion=required("OCI_REGION");
  if(ociRegion!=="ap-mumbai-1") throw new Error("Worker OCI region must be the Mumbai Testing region (ap-mumbai-1).");
  const sourcePrefix=required("OCI_TESTING_SOURCE_PREFIX");
  if(!sourcePrefix.toLowerCase().includes("test") || sourcePrefix.startsWith("bridge/") || sourcePrefix.toLowerCase().startsWith("production/")) throw new Error("A Testing-only OCI source prefix is required.");
  const pollIntervalMs=Number(process.env.WORKER_POLL_INTERVAL_MS||5000);
  const leaseSeconds=Number(process.env.WORKER_LEASE_SECONDS||300);
  if(!Number.isInteger(pollIntervalMs)||pollIntervalMs<1000||pollIntervalMs>60000) throw new Error("Invalid worker poll interval.");
  if(!Number.isInteger(leaseSeconds)||leaseSeconds<60||leaseSeconds>1800) throw new Error("Invalid worker lease seconds.");
  return {
    workerId:process.env.WORKER_ID?.trim()||`sv-worker-${randomUUID()}`,databaseUrl,
    ociNamespace:required("OCI_NAMESPACE"),ociBucket:testingBucket,
    ociRegion,ociTenancy:required("OCI_TENANCY_OCID"),ociUser:required("OCI_USER_OCID"),
    ociFingerprint:required("OCI_FINGERPRINT"),ociPrivateKey:required("OCI_PRIVATE_KEY"),
    sourcePrefix,pollIntervalMs,leaseSeconds,workRoot:process.env.WORKER_TMPDIR||tmpdir(),
    ffmpegPath:process.env.FFMPEG_PATH||"ffmpeg",ffprobePath:process.env.FFPROBE_PATH||"ffprobe"
  };
}
function makeOci(cfg:Config) {
  const provider=new common.SimpleAuthenticationDetailsProvider(
    cfg.ociTenancy,cfg.ociUser,cfg.ociFingerprint,cfg.ociPrivateKey,null,
    common.Region.fromRegionId(cfg.ociRegion)
  );
  return new objectStorage.ObjectStorageClient({authenticationDetailsProvider:provider});
}
function runProcess(command:string,args:string[],cwd:string,timeoutMs:number,signal:AbortSignal):Promise<void> {
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(new Error("WORKER_LEASE_LOST"));return;}
    const child=spawn(command,args,{cwd,stdio:["ignore","ignore","pipe"],shell:false});
    let tail=""; const timer=setTimeout(()=>child.kill("SIGKILL"),timeoutMs);
    let abortKill:NodeJS.Timeout|undefined;
    const abort=()=>{child.kill("SIGTERM");abortKill=setTimeout(()=>child.kill("SIGKILL"),15000);};
    signal.addEventListener("abort",abort,{once:true});
    child.stderr.setEncoding("utf8"); child.stderr.on("data",(chunk:string)=>{tail=(tail+chunk).slice(-2000);});
    child.once("error",e=>{clearTimeout(timer);if(abortKill)clearTimeout(abortKill);signal.removeEventListener("abort",abort);reject(e);});
    child.once("close",code=>{
      clearTimeout(timer);if(abortKill)clearTimeout(abortKill);signal.removeEventListener("abort",abort);
      if(signal.aborted) reject(new Error("WORKER_LEASE_LOST"));
      else if(code===0) resolve();
      else reject(new Error(`${command} exited ${code}: ${tail}`));
    });
  });
}
async function hashFile(path:string) {
  const hash=createHash("sha256"); let bytes=0;
  for await(const chunk of createReadStream(path)){hash.update(chunk);bytes+=chunk.byteLength;}
  return {sha256:hash.digest("hex"),byteSize:bytes};
}
async function probe(cfg:Config,path:string):Promise<Record<string,unknown>> {
  let out="";
  await new Promise<void>((resolve,reject)=>{
    const p=spawn(cfg.ffprobePath,["-v","error","-show_entries","format=duration,size:stream=codec_type,codec_name,width,height","-of","json",path],{shell:false});
    p.stdout.setEncoding("utf8");p.stdout.on("data",(x:string)=>out+=x);p.once("error",reject);
    p.once("close",code=>code===0?resolve():reject(new Error("ffprobe failed")));
  });
  const result=JSON.parse(out) as {format?:{duration?:string};streams?:Array<{codec_type?:string}>};
  if(!result.format?.duration||Number(result.format.duration)<=0||!result.streams?.some(s=>s.codec_type==="video")) throw new Error("OUTPUT_MEDIA_INVALID");
  return JSON.parse(out) as Record<string,unknown>;
}
async function download(client:objectStorage.ObjectStorageClient,cfg:Config,key:string,dest:string,signal:AbortSignal) {
  const response=await client.getObject({namespaceName:cfg.ociNamespace,bucketName:cfg.ociBucket,objectName:key});
  await pipeline(response.value as NodeJS.ReadableStream,createWriteStream(dest,{flags:"wx"}),{signal});
}
async function upload(client:objectStorage.ObjectStorageClient,cfg:Config,key:string,path:string) {
  const file=await stat(path);
  const input=createReadStream(path);
  await client.putObject({namespaceName:cfg.ociNamespace,bucketName:cfg.ociBucket,objectName:key,putObjectBody:input,contentLength:file.size,contentType:"video/mp4"});
}
async function verifyObject(client:objectStorage.ObjectStorageClient,cfg:Config,key:string,expected:{sha256:string;byteSize:number}) {
  const response=await client.getObject({namespaceName:cfg.ociNamespace,bucketName:cfg.ociBucket,objectName:key});
  const hash=createHash("sha256");let size=0;
  for await(const chunk of response.value as NodeJS.ReadableStream){const b=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk as any);hash.update(b);size+=b.byteLength;}
  if(size!==expected.byteSize||hash.digest("hex")!==expected.sha256) throw new Error("OCI_OUTPUT_CHECKSUM_MISMATCH");
}
async function processJob(cfg:Config,sql:ReturnType<typeof postgres>,client:objectStorage.ObjectStorageClient,job:Job,shutdownSignal?:AbortSignal) {
  const abort=new AbortController();
  const onShutdown=()=>abort.abort();
  shutdownSignal?.addEventListener("abort",onShutdown,{once:true});
  if(shutdownSignal?.aborted) abort.abort();
  let heartbeatBusy=false;
  const heartbeat=setInterval(async()=>{
    if(heartbeatBusy||abort.signal.aborted)return;
    heartbeatBusy=true;
    try{
      const rows=await sql`select public.heartbeat_streamvista_processing_job(${job.job_id},${job.lease_token},50,${cfg.leaseSeconds}) ok`;
      if(!rows[0]?.ok) abort.abort();
    }catch{abort.abort();}
    finally{heartbeatBusy=false;}
  },Math.max(15000,Math.floor(cfg.leaseSeconds*1000/3)));
  let dir:string|undefined;
  try {
    assertSourcePathAllowed(job.input_storage_path,cfg.sourcePrefix);
    const preset=MASTERING_PRESETS.find(p=>p.id===job.rendition_profile);
    if(!preset) throw new Error("UNSUPPORTED_RENDITION_PROFILE");
    dir=await mkdtemp(join(cfg.workRoot,"sv-processing-"));
    const input=join(dir,"source-media");const output=join(dir,"streaming-copy.mp4");
    const outputKey=`${OUTPUT_PREFIX}/${job.owner_user_id}/${job.project_id}/${job.job_id}/${job.attempt_count}-${preset.id}.mp4`;
    await download(client,cfg,job.input_storage_path,input,abort.signal);
    if(abort.signal.aborted) throw new Error("WORKER_LEASE_LOST");
    const source=await hashFile(input);
    if(source.byteSize!==Number(job.input_byte_size)||source.sha256!==job.input_sha256.toLowerCase()) throw new Error("SOURCE_CHECKSUM_MISMATCH");
    const fs=await statfs(dir);
    if(Number(fs.bavail)*Number(fs.bsize)<source.byteSize*2) throw new Error("INSUFFICIENT_WORKER_DISK_SPACE");
    await runProcess(cfg.ffmpegPath,masteringFfmpegArgs(preset,input,output),dir,6*60*60*1000,abort.signal);
    const result=await hashFile(output);const mediaProbe=await probe(cfg,output);
    if(abort.signal.aborted) throw new Error("WORKER_LEASE_LOST");
    await upload(client,cfg,outputKey,output);
    await verifyObject(client,cfg,outputKey,result);
    if(abort.signal.aborted) throw new Error("WORKER_LEASE_LOST");
    const verifying=await sql`select public.set_streamvista_processing_verifying(${job.job_id},${job.lease_token}) ok`;
    if(!verifying[0]?.ok) throw new Error("LEASE_OR_ENTITLEMENT_LOST");
    const completed=await sql`select public.complete_streamvista_processing_job(
      ${job.job_id},${job.lease_token},${outputKey},${result.byteSize},${result.sha256},
      'video/mp4',${sql.json(JSON.parse(JSON.stringify(mediaProbe)))},${preset.id}) ok`;
    if(!completed[0]?.ok) throw new Error("JOB_COMPLETION_REJECTED");
  } catch(error) {
    if(!abort.signal.aborted){
      const code=error instanceof Error?error.name:"WORKER_ERROR";
      const message=error instanceof Error?error.message:"Processing failed";
      await sql`select public.retry_streamvista_processing_job(${job.job_id},${job.lease_token},${code},${message.slice(0,500)})`;
    }
    throw error;
  } finally {
    clearInterval(heartbeat);
    shutdownSignal?.removeEventListener("abort",onShutdown);
    if(dir) await rm(dir,{recursive:true,force:true});
  }
}
export async function runWorker(cfg=loadConfig(),signal?:AbortSignal) {
  const sql=postgres(cfg.databaseUrl,{max:4,idle_timeout:20,connect_timeout:10});const client=makeOci(cfg);
  try {
    while(!signal?.aborted) {
      const jobs=await sql<Job[]>`select * from public.claim_streamvista_processing_job(${cfg.workerId},${cfg.leaseSeconds})`;
      if(!jobs[0]) {await sleep(cfg.pollIntervalMs,undefined,{signal}).catch(()=>{});continue;}
      try {await processJob(cfg,sql,client,jobs[0],signal);}
      catch(error){console.error(JSON.stringify({event:"processing_failed",jobId:jobs[0].job_id,attempt:jobs[0].attempt_count,code:error instanceof Error?error.name:"WORKER_ERROR"}));}
    }
  } finally {client.close();await sql.end({timeout:5});}
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])) {
  const controller=new AbortController();process.once("SIGINT",()=>controller.abort());process.once("SIGTERM",()=>controller.abort());
  runWorker(undefined,controller.signal).catch(error=>{console.error(error);process.exitCode=1;});
}
