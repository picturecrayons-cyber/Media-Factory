import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  createResumableSha256,
  finishResumableSha256,
  updateResumableSha256,
} from "./resumable-sha256.ts";

test("resumable SHA-256 matches Node across chunk boundaries and JSON checkpoints", () => {
  for (const size of [0, 1, 55, 56, 63, 64, 65, 1024, 1024 * 1024 + 19]) {
    const input = new Uint8Array(size);
    for (let i = 0; i < size; i++) input[i] = (i * 31 + 7) & 0xff;
    const expected = createHash("sha256").update(input).digest("hex");
    let state = createResumableSha256();
    let offset = 0;
    const chunks = [1, 7, 63, 4096, 17];
    let index = 0;
    while (offset < input.length) {
      const end = Math.min(input.length, offset + chunks[index++ % chunks.length]);
      state = updateResumableSha256(state, input.subarray(offset, end));
      state = JSON.parse(JSON.stringify(state));
      offset = end;
    }
    assert.equal(finishResumableSha256(state), expected, `size ${size}`);
  }
});

test("resumable SHA-256 rejects malformed checkpoint state", () => {
  assert.throws(() => updateResumableSha256({ h: [], buffer: [], bytes: 0 }, new Uint8Array()), /Invalid/);
  assert.throws(() => finishResumableSha256({ h: [1], buffer: [], bytes: 0 }), /Invalid/);
});
