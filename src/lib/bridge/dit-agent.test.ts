import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("DIT title authorization excludes TEST-classified titles at the server query boundary", () => {
  const source = readFileSync(new URL("./dit-agent.ts", import.meta.url), "utf8");
  const start = source.indexOf("async function requireStudioTitle");
  const end = source.indexOf("\nasync function requireSession", start);
  assert.notEqual(start, -1, "requireStudioTitle must exist");
  assert.notEqual(end, -1, "requireSession must follow requireStudioTitle");
  const authorizationQuery = source.slice(start, end);
  assert.match(authorizationQuery, /coalesce\(record_classification,\s*'UNCLASSIFIED'\)\s*<>\s*'TEST'/);
});
