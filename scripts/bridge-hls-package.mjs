#!/usr/bin/env node
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readdir, readFile, stat } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";

const MAX_SOURCE_BYTES = 2 * 1024 * 1024 * 1024 * 1024;
const HLS_MIME = "application/vnd.apple.mpegurl";

function run(command, args) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-12000);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`${command} exited with code ${code}: ${stderr.trim().slice(-4000)}`));
    });
  });
}

async function sha256File(path) {
  const hash = createHash("sha256");
  let byteSize = 0;
  for await (const chunk of createReadStream(path)) {
    byteSize += chunk.length;
    hash.update(chunk);
  }
  return { byteSize, sha256: hash.digest("hex") };
}

function resourceIdFor(relativePath) {
  if (relativePath === "master.m3u8") return "master";
  const stem = relativePath.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9_-]+/g, "_");
  const id = "hls_" + stem;
  if (id.length > 128) throw new Error("Generated HLS resource identifier is too long");
  return id;
}

function contentTypeFor(path) {
  if (path.endsWith(".m3u8")) return HLS_MIME;
  if (path.endsWith(".m4s") || path.endsWith(".mp4")) return "video/mp4";
  throw new Error("Unsupported generated HLS resource extension: " + path);
}

async function walkFiles(root, current = root) {
  const entries = await readdir(current, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.isSymbolicLink()) throw new Error("HLS output must not contain symbolic links");
    const path = join(current, entry.name);
    if (entry.isDirectory()) files.push(...await walkFiles(root, path));
    else if (entry.isFile()) files.push(path);
    else throw new Error("HLS output contains an unsupported filesystem entry");
  }
  return files;
}

export async function buildHlsResourceManifest(outputDir) {
  const root = resolve(outputDir);
  const paths = (await walkFiles(root)).map((path) => relative(root, path).split(sep).join("/")).sort();
  if (!paths.includes("master.m3u8") || !paths.includes("init.mp4") ||
      !paths.some((path) => /^segments\/segment_\d{5}\.m4s$/.test(path))) {
    throw new Error("Generated HLS package is incomplete (master playlist, init segment or media segments missing)");
  }

  const resources = [];
  for (const path of paths) {
    const fullPath = join(root, ...path.split("/"));
    const info = await stat(fullPath);
    if (!info.isFile() || info.size <= 0) throw new Error("Generated HLS resource is empty or invalid: " + path);
    const digest = await sha256File(fullPath);
    resources.push({
      resourceId: resourceIdFor(path),
      resourceKind: path.endsWith(".m3u8") ? "MANIFEST" : "SEGMENT",
      relativePath: path,
      contentType: contentTypeFor(path),
      byteSize: digest.byteSize,
      sha256: digest.sha256,
      isEntrypoint: path === "master.m3u8",
    });
  }
  if (resources.filter((item) => item.isEntrypoint).length !== 1) {
    throw new Error("HLS package must contain exactly one master entrypoint");
  }
  return {
    schemaVersion: 1,
    packaging: { format: "HLS", mode: "VOD", segmentType: "fMP4", rendition: "source-capped-1080p" },
    resources,
    totals: {
      resourceCount: resources.length,
      totalBytes: resources.reduce((sum, item) => sum + item.byteSize, 0),
    },
  };
}

export async function packageMasterToHls({ source, outputDir, ffmpeg = "ffmpeg", ffprobe = "ffprobe" }) {
  const input = resolve(source);
  const output = resolve(outputDir);
  const sourceInfo = await stat(input);
  if (!sourceInfo.isFile() || sourceInfo.size <= 0 || sourceInfo.size > MAX_SOURCE_BYTES) {
    throw new Error("Source master is not a valid supported file");
  }
  if (input === output || output.startsWith(input + sep) || input.startsWith(output + sep)) {
    throw new Error("Source master and HLS output directory must be separate");
  }
  try {
    await stat(output);
    throw new Error("HLS output directory already exists; refusing to overwrite existing media");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  await mkdir(dirname(output), { recursive: true });
  await mkdir(output, { recursive: false });
  await mkdir(join(output, "segments"), { recursive: false });

  const probeArgs = ["-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration", "-of", "json", input];
  const probe = await new Promise((resolvePromise, reject) => {
    const child = spawn(ffprobe, probeArgs, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr = (stderr + chunk).slice(-4000); });
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolvePromise(stdout) : reject(new Error("ffprobe failed: " + stderr.trim())));
  });
  const metadata = JSON.parse(probe);
  const video = metadata.streams?.find((stream) => stream.codec_type === "video");
  if (!video || !Number.isFinite(Number(metadata.format?.duration)) || Number(metadata.format.duration) <= 0) {
    throw new Error("Source master must contain a valid video stream and duration");
  }
  const hasAudio = metadata.streams?.some((stream) => stream.codec_type === "audio") ?? false;

  const args = [
    "-hide_banner", "-nostdin", "-y", "-i", input,
    "-map", "0:v:0", ...(hasAudio ? ["-map", "0:a:0"] : []),
    "-vf", "scale=w='min(1920,iw)':h=-2",
    "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p",
    ...(hasAudio ? ["-c:a", "aac", "-b:a", "192k"] : ["-an"]),
    "-f", "hls", "-hls_time", "6", "-hls_playlist_type", "vod",
    "-hls_segment_type", "fmp4", "-hls_fmp4_init_filename", "init.mp4",
    "-hls_segment_filename", join(output, "segments", "segment_%05d.m4s"),
    "-hls_flags", "independent_segments",
    join(output, "master.m3u8"),
  ];
  try { await run(ffmpeg, args); } catch (error) { await rm(output, { recursive: true, force: true }); throw error; }
  const playlist = await readFile(join(output, "master.m3u8"), "utf8");
  if (!playlist.startsWith("#EXTM3U") || !playlist.includes('#EXT-X-MAP:URI="init.mp4"')) {
    throw new Error("FFmpeg output did not produce the expected fMP4 VOD playlist");
  }
  const manifest = await buildHlsResourceManifest(output);
  return {
    source: { fileName: basename(input), byteSize: sourceInfo.size, durationSeconds: Number(metadata.format.duration) },
    outputDir: output,
    ...manifest,
  };
}

async function main() {
  const [source, outputDir] = process.argv.slice(2);
  if (!source || !outputDir) {
    throw new Error("Usage: node scripts/bridge-hls-package.mjs <existing-master-file> <new-output-directory>");
  }
  const result = await packageMasterToHls({ source, outputDir });
  const manifestPath = join(resolve(outputDir), "bridge-hls-manifest.json");
  const { writeFile } = await import("node:fs/promises");
  await writeFile(manifestPath, JSON.stringify(result, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  process.stdout.write(JSON.stringify({ manifestPath, ...result }, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  });
}
