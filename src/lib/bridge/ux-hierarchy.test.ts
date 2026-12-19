import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("first-click hierarchy: one primary, ghost secondaries, numbered steps", () => {
  const ia = read("../../components/bridge/ia-clarity.tsx");
  assert.ok(ia.includes("ONE filled primary command"));
  assert.ok(ia.includes("1 · Do this next"));

  const selling = read("../../components/bridge/dashboard-selling.tsx");
  assert.ok(!selling.includes("bg-accent px-5"), "choice cards must not be filled primaries");
  assert.ok(selling.includes("2 · Choose one"));

  const queue = read("../../components/bridge/next-actions.tsx");
  assert.ok(queue.includes("index === 0 ? hierarchy.primary : hierarchy.secondary"));

  const submit = read("../../routes/submit-film.tsx");
  for (const step of ["Step 1", "Step 2", "Step 3"]) assert.ok(submit.includes(step), step);
});

test("title workspace: next step matches the primary, plain Agreement only", () => {
  const title = read("../../routes/title.$id.tsx");
  assert.ok(!title.includes("Open Business"), "owners never see Open Business");
  assert.ok(!title.includes("Agreement check cheyyuka"));
  assert.ok(title.includes('"1 · Upload"'));
  assert.ok(title.includes('"2 · Agreement"'));
  assert.ok(title.includes('"3 · Status"'));
  assert.ok(title.includes("First click: the dark button"));
  assert.ok(title.includes('!legalReady ? "Agreement"'));
});
