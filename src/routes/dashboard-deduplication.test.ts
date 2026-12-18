import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("Super Admin has one canonical home route", () => {
  const dashboard = read("./dashboard.tsx");
  const app = read("./app.tsx");
  const shell = read("../components/bridge/shell.tsx");

  assert.match(dashboard, /Navigate to="\/admin" replace/);
  assert.match(app, /Navigate to="\/admin" replace/);
  assert.match(shell, /actor\.internalRole === "super_admin" \? "\/admin"/);
  assert.doesNotMatch(shell, /actor\.internalRole === "super_admin" \? "\/dashboard"/);
});
