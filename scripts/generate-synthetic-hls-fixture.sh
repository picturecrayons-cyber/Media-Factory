#!/usr/bin/env bash
set -euo pipefail

# Creates a disposable, deterministic-content HLS test package locally.
# It does not contact OCI, Supabase, Vercel, or Production.
OUT_DIR="${1:-./.tmp/synthetic-hls}"
mkdir -p "$OUT_DIR"
OUT_DIR="$(cd "$OUT_DIR" && pwd)"

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "ffmpeg is required to generate the synthetic HLS fixture." >&2
  exit 2
fi

rm -f "$OUT_DIR"/*
ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i "testsrc2=size=640x360:rate=24" \
  -f lavfi -i "sine=frequency=1000:sample_rate=48000" \
  -t 12 -c:v libx264 -preset ultrafast -pix_fmt yuv420p \
  -g 48 -keyint_min 48 -sc_threshold 0 \
  -c:a aac -b:a 96k -ac 2 \
  -f hls -hls_time 4 -hls_playlist_type vod \
  -hls_segment_filename "$OUT_DIR/segment_%03d.ts" \
  "$OUT_DIR/variant.m3u8"

cat > "$OUT_DIR/master.m3u8" <<'PLAYLIST'
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=640x360
variant.m3u8
PLAYLIST

node - "$OUT_DIR" <<'NODE'
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = process.argv[2];
const files = fs.readdirSync(root).filter((name) => fs.statSync(path.join(root, name)).isFile() && name !== 'manifest.json').sort();
const resources = files.map((name) => {
  const bytes = fs.readFileSync(path.join(root, name));
  return {
    resource_id: name.replace(/[^A-Za-z0-9_-]/g, '_'),
    relative_path: name,
    content_type: name.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t',
    byte_size: bytes.byteLength,
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
  };
});
const manifest = {
  fixture: 'crayons-bridge-synthetic-hls-v1',
  generated_at: new Date().toISOString(),
  synthetic_only: true,
  duration_seconds: 12,
  resources,
};
fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({ output: root, resource_count: resources.length, manifest: path.join(root, 'manifest.json') }, null, 2));
NODE

echo "Synthetic HLS fixture created at: $OUT_DIR"
echo "No cloud storage was accessed. Upload only to an isolated Testing OCI bucket after credentials are configured."
