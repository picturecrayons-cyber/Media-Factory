/**
 * Internal free mastering tool (Abijith, 2026-12-20).
 *
 * A 39 GB master cannot be transcoded inside a Vercel function (time,
 * memory and disk limits) and paid transcoding services are ruled out.
 * So Bridge owns the mastering workflow — presets, status, buttons —
 * and the actual encode runs 0-cost on a machine we already own
 * (Super Admin's computer today, a free worker later) using the
 * generated ffmpeg script. The output is uploaded back into the
 * existing Streaming copy slot; Loop playback already prefers it.
 * No new paid service, no master ever leaves through a third party.
 */

export type MasteringPresetId = "loop-1080p-h265" | "loop-1080p-h264" | "loop-720p-h264";

export type MasteringPreset = {
  id: MasteringPresetId;
  label: string;
  detail: string;
  width: number;
  height: number;
  videoCodec: "libx265" | "libx264";
  videoBitrateKbps: number;
  maxRateKbps: number;
  bufSizeKbps: number;
  audioBitrateKbps: number;
  /** Tag written into the MP4 so the copy is identifiable later. */
  tag: string;
};

export const MASTERING_PRESETS: readonly MasteringPreset[] = [
  {
    id: "loop-1080p-h265",
    label: "1080p H.265 · 8 Mbps (recommended)",
    detail: "Smallest file, smooth on mobile data. Modern phones/TVs play H.265.",
    width: 1920,
    height: 1080,
    videoCodec: "libx265",
    videoBitrateKbps: 8000,
    maxRateKbps: 10000,
    bufSizeKbps: 16000,
    audioBitrateKbps: 192,
    tag: "hvc1",
  },
  {
    id: "loop-1080p-h264",
    label: "1080p H.264 · 12 Mbps (most compatible)",
    detail: "Plays everywhere including older devices. Bigger file than H.265.",
    width: 1920,
    height: 1080,
    videoCodec: "libx264",
    videoBitrateKbps: 12000,
    maxRateKbps: 15000,
    bufSizeKbps: 24000,
    audioBitrateKbps: 192,
    tag: "avc1",
  },
  {
    id: "loop-720p-h264",
    label: "720p H.264 · 5 Mbps (low internet)",
    detail: "Fastest start on weak connections, still sharp on phones.",
    width: 1280,
    height: 720,
    videoCodec: "libx264",
    videoBitrateKbps: 5000,
    maxRateKbps: 6500,
    bufSizeKbps: 10000,
    audioBitrateKbps: 160,
    tag: "avc1",
  },
] as const;

export function masteringPreset(id: string): MasteringPreset {
  return MASTERING_PRESETS.find((p) => p.id === id) ?? MASTERING_PRESETS[0];
}

/** Estimated output size for a runtime, so the desk can show it upfront. */
export function estimatedOutputBytes(preset: MasteringPreset, runtimeMinutes: number | null): number | null {
  if (!runtimeMinutes || runtimeMinutes <= 0) return null;
  const totalKbps = preset.videoBitrateKbps + preset.audioBitrateKbps;
  return Math.round((totalKbps * 1000 * runtimeMinutes * 60) / 8);
}

/** Master bitrate estimate; above ~20 Mbps mobile playback will buffer. */
export function masterBitrateMbps(byteSize: number | null, runtimeMinutes: number | null): number | null {
  if (!byteSize || byteSize <= 0 || !runtimeMinutes || runtimeMinutes <= 0) return null;
  return (byteSize * 8) / (runtimeMinutes * 60) / 1_000_000;
}

export type MasteringStatus = "no-master" | "needs-copy" | "copy-ready" | "copy-unsuitable";

/**
 * Status from the title's real assets only — never assumed.
 * A streaming copy counts ready only in the suitable playback band
 * (about 2.5–20 Mbps for the runtime), matching Loop playback rules.
 */
export function masteringStatus(args: {
  masterByteSize: number | null;
  streamingCopyByteSize: number | null;
  runtimeMinutes: number | null;
}): MasteringStatus {
  if (!args.masterByteSize || args.masterByteSize <= 0) return "no-master";
  if (!args.streamingCopyByteSize || args.streamingCopyByteSize <= 0) return "needs-copy";
  const mbps = masterBitrateMbps(args.streamingCopyByteSize, args.runtimeMinutes);
  // Loop prefers a copy in the 2.5-20 Mbps band; without runtime it
  // falls back to a 300 MiB-12 GiB size window. Mirror both exactly.
  if (mbps === null) {
    const bytes = args.streamingCopyByteSize;
    return bytes >= 300 * 1024 * 1024 && bytes <= 12 * 1024 * 1024 * 1024 ? "copy-ready" : "copy-unsuitable";
  }
  if (mbps < 2.5 || mbps > 20) return "copy-unsuitable";
  return "copy-ready";
}

export function streamingCopyFileName(titleName: string, preset: MasteringPreset): string {
  const slug = titleName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "film";
  return `${slug}-streaming-${preset.height}p.mp4`;
}

/**
 * The exact ffmpeg command. Scale never upscales and keeps aspect:
 * fit inside the preset box, even dimensions, faststart (moov first)
 * so Loop playback starts immediately. Audio re-encoded AAC stereo —
 * every browser/phone plays it; the master keeps the original audio.
 */
export function masteringFfmpegArgs(preset: MasteringPreset, inputName: string, outputName: string): string[] {
  return [
    "-i", inputName,
    "-map", "0:v:0",
    "-map", "0:a:0?",
    "-vf", `scale='min(${preset.width},iw)':'min(${preset.height},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`,
    "-c:v", preset.videoCodec,
    "-b:v", `${preset.videoBitrateKbps}k`,
    "-maxrate", `${preset.maxRateKbps}k`,
    "-bufsize", `${preset.bufSizeKbps}k`,
    "-pix_fmt", "yuv420p",
    "-profile:v", preset.videoCodec === "libx265" ? "main" : "high",
    "-tag:v", preset.tag,
    "-c:a", "aac",
    "-b:a", `${preset.audioBitrateKbps}k`,
    "-ac", "2",
    "-movflags", "+faststart",
    "-y", outputName,
  ];
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * Downloadable mastering script. The Super Admin drops it next to the
 * downloaded master, double-clicks, and it produces the streaming copy
 * beside it — then uploads that file in the Streaming copy slot.
 * Input is auto-detected (largest video file in the folder) so no
 * renaming or typing is needed.
 */
export function masteringScript(args: {
  titleName: string;
  preset: MasteringPreset;
  platform: "mac" | "windows";
}): string {
  const output = streamingCopyFileName(args.titleName, args.preset);
  // Title goes into script comments: one line only, no injection.
  const safeTitle = args.titleName.replace(/\s+/g, " ").replace(/[^\p{L}\p{N} .,_\-()]/gu, "").trim();
  const ffArgs = masteringFfmpegArgs(args.preset, "INPUT", output)
    .map((a) => (a === "INPUT" ? '"$INPUT"' : shellQuote(a)))
    .join(" ");
  if (args.platform === "windows") {
    const winArgs = masteringFfmpegArgs(args.preset, "%INPUT%", output)
      .map((a) => (a === "%INPUT%" ? '"%INPUT%"' : a.includes(" ") || a.includes("'") ? `"${a}"` : a))
      .join(" ");
    return [
      "@echo off",
      `rem Crayons Bridge mastering - ${safeTitle} - ${args.preset.label}`,
      "rem 0-cost: runs on this computer with free ffmpeg. Nothing is uploaded by this script.",
      "cd /d %~dp0",
      "where ffmpeg >nul 2>nul || (echo ffmpeg not found. Install it free from https://ffmpeg.org/download.html then run again. & pause & exit /b 1)",
      "set INPUT=",
      "for /f \"delims=\" %%F in ('dir /b /o-s *.mp4 *.mov *.mxf 2^>nul') do if not defined INPUT set INPUT=%%F",
      "if not defined INPUT (echo No master video found in this folder. Put this script next to the downloaded master. & pause & exit /b 1)",
      "echo Mastering %INPUT% ...",
      `ffmpeg ${winArgs}`,
      "if errorlevel 1 (echo Mastering failed - see messages above. & pause & exit /b 1)",
      `echo Done: ${output}`,
      "echo Now upload this file in Bridge: title - Prepare - Files - Streaming copy.",
      "pause",
      "",
    ].join("\r\n");
  }
  return [
    "#!/bin/bash",
    `# Crayons Bridge mastering — ${safeTitle} — ${args.preset.label}`,
    "# 0-cost: runs on this computer with free ffmpeg. Nothing is uploaded by this script.",
    'cd "$(dirname "$0")" || exit 1',
    'if ! command -v ffmpeg >/dev/null 2>&1; then echo "ffmpeg not found. Install it free: brew install ffmpeg (or https://ffmpeg.org/download.html)"; read -r -p "Press Enter to close"; exit 1; fi',
    'INPUT=$(ls -S *.mp4 *.mov *.mxf 2>/dev/null | head -n 1)',
    'if [ -z "$INPUT" ]; then echo "No master video found in this folder. Put this script next to the downloaded master."; read -r -p "Press Enter to close"; exit 1; fi',
    'echo "Mastering $INPUT ..."',
    `ffmpeg ${ffArgs}`,
    'STATUS=$?',
    'if [ $STATUS -ne 0 ]; then echo "Mastering failed — see messages above."; read -r -p "Press Enter to close"; exit $STATUS; fi',
    `echo "Done: ${output}"`,
    'echo "Now upload this file in Bridge: title → Prepare → Files → Streaming copy."',
    'read -r -p "Press Enter to close"',
    "",
  ].join("\n");
}
