import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm, stat, statfs } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
export...[truncated]