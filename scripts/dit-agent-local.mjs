#!/usr/bin/env node
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { constants } from "node:fs";
import { createServer } from "node:http";
import { lstat, open, readdir } from "node:fs/promises";
import path from "node:path";

function flag(name, fallback = "") {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] ?? fallback : fallback;
}
function safeEqual(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
async function hashFile(filePath) {
  const handle = await open(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = await handle.stat();
    if (!before.isFile()) throw new Error(`Not a regular file: ${filePath}`);
    const hash = createHash("sha256");
    const stream = handle.createReadStream({ autoClose: false });
    for await (const chunk of stream) hash.update(chunk);
    const after = await handle.stat();
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs) {
      throw new Error(`File changed while hashing; scan again: ${filePath}`);
    }
    return { byteSize: after.size, sha256: hash.digest("hex") };
  } finally {
    await handle.close();
  }
}
async function walk(root, directory = root, entries = []) {
  const rows = await readdir(directory, { withFileTypes: true });
  rows.sort((a, b) => a.name.localeCompare(b.name, "en"));
  for (const row of rows) {
    const absolute = path.join(directory, row.name);
    const info = await lstat(absolute);
    if (info.isSymbolicLink()) throw new Error(`Symlink is not allowed on a camera card: ${absolute}`);
    if (info.isDirectory()) await walk(root, absolute, entries);
    else if (info.isFile()) {
      const relativePath = path.relative(root, absolute).split(path.sep).join("/");
      const result = await hashFile(absolute);
      entries.push({ relativePath, ...result });
      if (entries.length > 10000) throw new Error("A camera card is limited to 10,000 files");
    }
  }
  return entries;
}
async function main() {
  const root = path.resolve(process.argv[2] ?? "");
  const cameraUnit = flag("--camera");
  const cardLabel = flag("--card");
  const origin = flag("--origin");
  if (!process.argv[2] || !["A", "B", "C"].includes(cameraUnit) || !cardLabel || !origin) {
    throw new Error('Usage: node scripts/dit-agent-local.mjs "/path/to/camera-card" --camera A --card A001 --origin https://bridge.example');
  }
  const originUrl = new URL(origin);
  if (originUrl.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(originUrl.hostname)) {
    throw new Error("--origin must use HTTPS (localhost is allowed for local development)");
  }
  const rootInfo = await lstat(root);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error("Camera source must be a real directory");
  process.stdout.write("Scanning camera card with streaming SHA-256…\n");
  const files = await walk(root);
  if (!files.length) throw new Error("The selected camera card contains no files");
  files.sort((a, b) => a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0);
  const canonical = files.map(({ relativePath, byteSize, sha256 }) => ({ relativePath, byteSize, sha256 }));
  const manifestSha256 = createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    root,
    cameraUnit,
    cardLabel,
    fileCount: files.length,
    totalBytes: files.reduce((sum, file) => sum + file.byteSize, 0),
    files,
    manifestSha256,
  };
  const token = randomBytes(32).toString("hex");
  const allowedOrigin = originUrl.origin;
  let paired = false;
  const server = createServer((req, res) => {
    const requestOrigin = req.headers.origin;
    if (requestOrigin !== allowedOrigin) {
      res.writeHead(403, { "content-type": "application/json" }).end(JSON.stringify({ error: "Origin not allowed" }));
      return;
    }
    const requestHost = new URL("http://" + (req.headers.host ?? "")).hostname;
    if (!["127.0.0.1", "localhost"].includes(requestHost)) {
      res.writeHead(403).end();
      return;
    }
    res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
    res.setHeader("Vary", "Origin");
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "Authorization, Content-Type", "Access-Control-Max-Age": "60", "Access-Control-Allow-Private-Network": "true" }).end();
      return;
    }
    if (req.method !== "GET" || req.url !== "/manifest") {
      res.writeHead(404).end();
      return;
    }
    if (paired) {
      res.writeHead(409, { "content-type": "application/json" }).end(JSON.stringify({ error: "This pairing token has already been used" }));
      return;
    }
    const supplied = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
    if (!safeEqual(supplied, token)) {
      res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: "Invalid pairing token" }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    paired = true;
    res.end(JSON.stringify(manifest), () => server.close());
  });
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    process.stdout.write([
      "DIT scan ready. Keep this process running until Bridge imports the manifest.",
      `Local endpoint: http://127.0.0.1:${address.port}/manifest`,
      `Pairing token: ${token}`,
      `Camera: ${cameraUnit} | Card: ${cardLabel}`,
      `Files: ${manifest.fileCount} | Bytes: ${manifest.totalBytes}`,
      `Manifest SHA-256: ${manifestSha256}`,
      "The agent is read-only: it does not move, rename or delete camera files.",
      "Press Ctrl+C to stop the local agent.",
      "",
    ].join("\n"));
  });
}
main().catch((error) => {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
  process.exitCode = 1;
});
