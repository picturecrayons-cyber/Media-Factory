import test from "node:test";
import assert from "node:assert/strict";
import { validateScenaristScc } from "./scc.ts";

test("validates a basic Scenarist SCC file and reports event counts", () => {
  const source = "Scenarist_SCC V1.0\n\n00:00:01:00 9420 9420 c8e9 8c20\n00:00:02:00 942f 942f\n";
  const result = validateScenaristScc(source);
  assert.equal(result.eventCount, 2);
  assert.equal(result.wordCount, 6);
  assert.equal(result.printableByteCount, 7);
  assert.equal(result.events[0].timecode, "00:00:01:00");
});

test("rejects an invalid SCC header, malformed event and invalid parity", () => {
  assert.throws(() => validateScenaristScc("not SCC"), /Unsupported SCC header/);
  assert.throws(() => validateScenaristScc("Scenarist_SCC V1.0\n00:00:01:00 nope"), /Invalid SCC event line/);
  assert.throws(() => validateScenaristScc("Scenarist_SCC V1.0\n00:00:01:00 c8e8"), /invalid CEA-608 parity/);
});

test("rejects invalid frame values and out-of-order events", () => {
  assert.throws(() => validateScenaristScc("Scenarist_SCC V1.0\n00:00:01:30 9420"), /Invalid SCC timecode/);
  assert.throws(() => validateScenaristScc("Scenarist_SCC V1.0\n00:00:02:00 9420\n00:00:01:00 9420"), /ascending order/);
});

test("rejects empty SCC documents and files without timed events", () => {
  assert.throws(() => validateScenaristScc(""), /Choose an SCC file/);
  assert.throws(() => validateScenaristScc("Scenarist_SCC V1.0\n"), /no timed caption data/);
});
