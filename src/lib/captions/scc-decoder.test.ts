import test from "node:test";
import assert from "node:assert/strict";
import { decodeScenaristScc } from "./scc-decoder.ts";

const parity = (value: number) => {
  const data = value & 0x7f;
  let ones = 0;
  for (let n = data; n; n >>>= 1) ones += n & 1;
  return (ones % 2 ? data : data | 0x80).toString(16).padStart(2, "0");
};
const word = (a: number, b: number) => parity(a) + parity(b);

test("decodes common SCC pop-on text and closes a cue on the next display event", () => {
  const source = [
    "Scenarist_SCC V1.0",
    "00:00:01:00 " + word(0x14,0x20) + " " + word(0x48,0x49) + " " + word(0x14,0x2f),
    "00:00:03:00 " + word(0x14,0x2c),
  ].join("\n");
  const result = decodeScenaristScc(source, "30");
  assert.equal(result.cues.length, 1);
  assert.equal(result.cues[0].text, "HI");
  assert.equal(result.cues[0].startMs, 1000);
  assert.equal(result.cues[0].endMs, 3000);
});

test("rejects invalid parity and invalid drop-frame labels", () => {
  assert.throws(() => decodeScenaristScc("Scenarist_SCC V1.0\n00:00:01:00 c8e8", "30"), /odd parity/);
  assert.throws(() => decodeScenaristScc("Scenarist_SCC V1.0\n00:01:00:00 " + word(0x14,0x20), "29.97-drop"), /drop-frame/);
});

test("reports a warning when the file contains no decodable display text", () => {
  const result = decodeScenaristScc("Scenarist_SCC V1.0\n00:00:01:00 " + word(0x14,0x2c), "30");
  assert.equal(result.cues.length, 0);
  assert.ok(result.warnings.length > 0);
});
