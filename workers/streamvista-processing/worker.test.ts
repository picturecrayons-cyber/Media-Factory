import test from "node:test";
import assert from "node:assert/strict";
import {loadConfig,assertTestingDatabaseUrl,assertSourcePathAllowed,assertTestingBucket} from "./worker.ts";
import {MASTERING_PRESETS,masteringFfmpegArgs} from "../../src/lib/bridge/mastering.ts";

test("worker requires Testing environment marker",()=>{
  const old=process.env.STREAMVISTA_WORKER_ENV;delete process.env.STREAMVISTA_WORKER_ENV;
  assert.throws(()=>loadConfig(),/STREAMVISTA_WORKER_ENV=testing/);
  if(old!==undefined) process.env.STREAMVISTA_WORKER_ENV=old;
});
test("Testing DB URL is pinned to project ref",()=>{
  assert.doesNotThrow(()=>assertTestingDatabaseUrl("postgres://postgres:example@db.jbymleftneggcgutlcqu.supabase.co:5432/postgres","jbymleftneggcgutlcqu"));
  assert.throws(()=>assertTestingDatabaseUrl("postgres://postgres:example@db.mlmgugivsyoxzdgwkbpu.supabase.co:5432/postgres","jbymleftneggcgutlcqu"));
});
test("source storage path must stay under Testing prefix",()=>{
  assert.doesNotThrow(()=>assertSourcePathAllowed("sv-testing/source/a.mov","sv-testing/source"));
  assert.throws(()=>assertSourcePathAllowed("bridge/master.mov","sv-testing/source"));
  assert.throws(()=>assertSourcePathAllowed("sv-testing/source/../master.mov","sv-testing/source"));
});
test("mastering uses argv preserving spaces and fixed profile codecs",()=>{
  const preset=MASTERING_PRESETS.find(p=>p.id==="loop-1080p-h264")!;
  const args=masteringFfmpegArgs(preset,"/tmp/source clip.mov","/tmp/output copy.mp4");
  assert.equal(args[0],"-i");assert.equal(args[1],"/tmp/source clip.mov");
  assert.ok(args.includes("libx264"));assert.equal(args.at(-1),"/tmp/output copy.mp4");
});

test("worker rejects an unapproved OCI bucket name",()=>{
  assert.doesNotThrow(()=>assertTestingBucket("streamvista-testing-01","streamvista-testing-01"));
  assert.throws(()=>assertTestingBucket("streamvista-production","streamvista-testing-01"),/approved Testing bucket/);
});
