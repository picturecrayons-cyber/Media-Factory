import test from "node:test";
import assert from "node:assert/strict";
import { convertCaptions, parseCaptions } from "./converter.ts";

test("converts SRT to WebVTT and preserves cue timing and text", () => {
  const srt = "1\n00:00:01,200 --> 00:00:03,400\nHello\nworld\n";
  const vtt = convertCaptions(srt, "srt", "vtt");
  assert.match(vtt, /^WEBVTT/);
  assert.match(vtt, /00:00:01\.200 --> 00:00:03\.400/);
  assert.match(vtt, /Hello\nworld/);
});

test("converts WebVTT to iTT and back to SRT", () => {
  const vtt = "WEBVTT\n\n00:00:02.000 --> 00:00:04.000\nA caption\n";
  const itt = convertCaptions(vtt, "vtt", "itt");
  assert.match(itt, /<p begin="00:00:02\.000s" end="00:00:04\.000s">A caption<\/p>/);
  const cues = parseCaptions(itt, "itt");
  assert.equal(cues.length, 1);
  assert.equal(cues[0].text, "A caption");
  assert.match(convertCaptions(itt, "itt", "srt"), /00:00:02,000 --> 00:00:04,000/);
});

test("rejects malformed and empty caption documents", () => {
  assert.throws(() => parseCaptions("", "srt"), /Choose a subtitle file/);
  assert.throws(() => parseCaptions("not a subtitle", "vtt"), /No valid caption cues/);
});
