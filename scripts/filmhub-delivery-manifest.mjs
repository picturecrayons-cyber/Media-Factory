#!/usr/bin/env node
/**
 * Build a DIT-compatible manifest for a Filmhub-delivered title package.
 *
 * This utility does not log in to Filmhub, scrape protected pages, or download
 * media. Operators must obtain the package through an authorized Filmhub
 * delivery/recovery workflow before running it.
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

const ALLOWED_EXTENSIONS = new Set([
  ".mp4", ".mov", ".mpg", ".mpeg", ".ts", ".mkv", ".ogg",
  ".srt", ".vtt", ".jpg", ".jpeg", ".png", ".webp", ".csv",
]);

function flag(name, fallback = "") {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] ?? fallback : fallback;
}

async function hashFile(filePath) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest("hex");
}

async function walk(root, directory = root, files = []) {
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name, "en"));
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    const info = await lstat(absolute);
    if (info.isSymbolicLink()) throw new Error(`Symlinks are not allowed: ${absolute}`);
    if (info.isDirectory()) {
      await walk(root, absolute, files);
      continue;
    }
    if (!info.isFile()) continue;
    const extension = path.extname(entry.name).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(extension)) {
      throw new Error(`Unsupported file type in delivery package: ${path.relative(root, absolute)}`);
    }
    if (info.size <= 0) throw new Error(`Empty delivery asset: ${path.relative(root, absolute)}`);
    files.push({
      relativePath: path.relative(root, absolute).split(path.sep).join("/"),
      byteSize: info.size,
      sha256: await hashFile(absolute),
    });
    if (files.length > 10000) throw new Error("A delivery package is limited to 10,000 files");
  }
  return files;
}

async function main() {
  const source = process.argv[2];
  const output = path.resolve(flag("--output", "./filmhub-delivery-manifest.json"));
  if (!source) {
    throw new Error("Usage: node scripts/filmhub-delivery-manifest.mjs <delivery-package-folder> --output manifest.json");
  }
  const root = path.resolve(source);
  const rootInfo = await lstat(root);
  if (!rootInfo.isDirectory()) throw new Error("The delivery package path must be a directory");
  const files = await walk(root);
  if (!files.length) throw new Error("The delivery package contains no supported assets");
  files.sort((a, b) => a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0);
  const canonical = files.map(({ relativePath, byteSize, sha256 }) => ({ relativePath, byteSize, sha256 }));
  const manifestSha256 = createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
  const totalBytes = files.reduce((total, file) => total + file.byteSize, 0);
  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    source: "FILMHUB_AUTHORIZED_DELIVERY",
    root,
    fileCount: files.length,
    totalBytes,
    files,
    manifestSha256,
  };
  await writeFile(output, JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
  process.stdout.write(
    `Manifest saved: ${output}\nFiles: ${files.length} | Bytes: ${totalBytes}\nSHA-256: ${manifestSha256}\nNo media files were copied, moved, renamed or deleted.\n`,
  );
}

main().catch((error) => {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
  process.exitCode = 1;
});
