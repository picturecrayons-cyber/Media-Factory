import assert from "node:assert/strict";
import test from "node:test";
import {
  MASTERING_PRESETS,
  estimatedOutputBytes,
  masterBitrateMbps,
  masteringFfmpegArgs,
  masteringPreset,
  masteringScript,
  masteringStatus,
  streamingCopyFileName,
} from "./mastering.ts";

test("presets stay in the suitable Loop playback band", () => {
  for (const preset of MASTERING_PRESETS) {
    const totalMbps = (preset.videoBitrateKbps + preset.audioBitrateKbps) / 1000;
    assert.ok(totalMbps >= 2.5 && totalMbps <= 20, preset.id);
  }
  assert.equal(masteringPreset("unknown").id, "loop-1080p-h265");
});

test("Jananam-scale master is flagged heavy and needs a copy", () => {
  const mbps = masterBitrateMbps(39_675_600_000, 106);
  assert.ok(mbps !== null && mbps > 49 && mbps < 51);
  assert.equal(
    masteringStatus({ masterByteSize: 39_675_600_000, streamingCopyByteSize: null, runtimeMinutes: 106 }),
    "needs-copy",
  );
  assert.equal(
    masteringStatus({ masterByteSize: null, streamingCopyByteSize: null, runtimeMinutes: 106 }),
    "no-master",
  );
});

test("a suitable copy is ready, a heavy copy is not", () => {
  // ~8.2 Mbps for 106 min ≈ 6.5 GB
  assert.equal(
    masteringStatus({ masterByteSize: 39_675_600_000, streamingCopyByteSize: 6_500_000_000, runtimeMinutes: 106 }),
    "copy-ready",
  );
  assert.equal(
    masteringStatus({ masterByteSize: 39_675_600_000, streamingCopyByteSize: 30_000_000_000, runtimeMinutes: 106 }),
    "copy-unsuitable",
  );
});

test("estimated output size matches the preset bitrate", () => {
  const bytes = estimatedOutputBytes(masteringPreset("loop-1080p-h265"), 106);
  assert.ok(bytes !== null && bytes > 6_000_000_000 && bytes < 7_000_000_000);
  assert.equal(estimatedOutputBytes(masteringPreset("loop-1080p-h265"), null), null);
});

test("ffmpeg args: no upscale, faststart, AAC, correct codec tag", () => {
  const args = masteringFfmpegArgs(masteringPreset("loop-1080p-h265"), "master.mp4", "out.mp4");
  const joined = args.join(" ");
  assert.match(joined, /libx265/);
  assert.match(joined, /\+faststart/);
  assert.match(joined, /min\(1920,iw\)/);
  assert.match(joined, /hvc1/);
  assert.match(joined, /aac/);
  assert.equal(args[args.length - 1], "out.mp4");
});

test("scripts auto-detect the master and name the output", () => {
  const preset = masteringPreset("loop-1080p-h264");
  const mac = masteringScript({ titleName: "Jananam 1947 Pranayam Thudarunnu", preset, platform: "mac" });
  assert.match(mac, /ls -S/);
  assert.match(mac, /jananam-1947-pranayam-thudarunnu-streaming-1080p\.mp4/);
  assert.match(mac, /Streaming copy/);
  const win = masteringScript({ titleName: "Jananam 1947 Pranayam Thudarunnu", preset, platform: "windows" });
  assert.match(win, /where ffmpeg/);
  assert.match(win, /libx264/);
  assert.equal(streamingCopyFileName("!!!", preset), "film-streaming-1080p.mp4");
});

test("undersized or unverifiable copies are not ready; title cannot inject script lines", () => {
  assert.equal(
    masteringStatus({ masterByteSize: 39_675_600_000, streamingCopyByteSize: 100_000_000, runtimeMinutes: 106 }),
    "copy-unsuitable",
  );
  assert.equal(
    masteringStatus({ masterByteSize: 39_675_600_000, streamingCopyByteSize: 6_500_000_000, runtimeMinutes: null }),
    "copy-ready",
  );
  assert.equal(
    masteringStatus({ masterByteSize: 39_675_600_000, streamingCopyByteSize: 100_000_000, runtimeMinutes: null }),
    "copy-unsuitable",
  );
  const script = masteringScript({
    titleName: "Film\nrm -rf ~",
    preset: masteringPreset("loop-1080p-h265"),
    platform: "mac",
  });
  assert.ok(!script.split("\n").some((line) => line.trim() === "rm -rf ~"));
});

test("windows script title cannot break out of the rem comment", () => {
  const script = masteringScript({
    titleName: "Film & del /q * %PATH%",
    preset: masteringPreset("loop-1080p-h264"),
    platform: "windows",
  });
  assert.ok(!script.includes("Film &"));
  assert.ok(!script.includes("%PATH%"));
});
