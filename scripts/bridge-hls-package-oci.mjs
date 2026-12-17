#!/usr/bin/env node
import { createWriteStream } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Transform, Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { fetchObjectResponse } from "../src/lib/bridge/oci-object-storage.server.ts";
import { bridgeEnv } from "../src/lib/bridge/env.ts";
import { packageMasterToHls } from "./bridge-hls-package.mjs";

const MAX_SOURCE_BYTES = 2 * 1024 * 1024 * 1024 * 1024;

export async function packageOciPrimaryMaster({ objectKey, outputDir, bucket }) {
  if (!objectKey || objectKey.startsWith("/") || objectKey.includes("\\0")) {
    throw new Error("A valid exact OCI Primary object key is required");
  }
  const primaryBucket = bucket?.trim() || bridgeEnv.ociBucket();
  if (!primaryBucket || primaryBucket !== bridgeEnv.ociBucket()) {
    throw new Error("Source must be read from the configured OCI Primary bucket");
  }
  const response = await fetchObjectResponse(objectKey, primaryBucket, undefined, null);
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error("OCI Primary source read failed (" + response.status + ")");
  }

  const temporaryRoot = await mkdtemp(join(tmpdir(), "bridge-hls-master-"));
  const temporaryMaster = join(temporaryRoot, "source-master");
  let downloadedBytes = 0;
  try {
    const sizeLimit = new Transform({
      transform(chunk, _encoding, callback) {
        downloadedBytes += chunk.length;
        if (downloadedBytes > MAX_SOURCE_BYTES) {
          callback(new Error("OCI source master exceeds the supported processing size"));
          return;
        }
        callback(null, chunk);
      },
    });
    await pipeline(
      Readable.fromWeb(response.body),
      sizeLimit,
      createWriteStream(temporaryMaster, { flags: "wx", mode: 0o600 }),
    );

    const result = await packageMasterToHls({ source: temporaryMaster, outputDir });
    const complete = {
      ...result,
      source: {
        ...result.source,
        objectKey,
        bucket: primaryBucket,
        provider: "OCI",
        temporarySourceRemoved: true,
      },
    };
    const manifestPath = join(resolve(outputDir), "bridge-hls-manifest.json");
    await writeFile(manifestPath, JSON.stringify(complete, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    return { ...complete, manifestPath };
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

async function main() {
  const [objectKey, outputDir, bucket] = process.argv.slice(2);
  if (!objectKey || !outputDir) {
    throw new Error("Usage: node --experimental-strip-types scripts/bridge-hls-package-oci.mjs <exact-primary-object-key> <new-output-directory> [primary-bucket]");
  }
  const result = await packageOciPrimaryMaster({ objectKey, outputDir, bucket });
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + "\n");
    process.exitCode = 1;
  });
}
