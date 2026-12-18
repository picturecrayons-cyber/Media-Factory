import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.cwd();
const sourceRoot = join(root, "src");
const routeTree = readFileSync(join(sourceRoot, "routeTree.gen.ts"), "utf8");

function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return walk(path);
    return /\.(?:tsx?|jsx?)$/.test(entry.name) && !entry.name.endsWith(".test.ts") ? [path] : [];
  });
}

function normalize(path) {
  const pathname = path.split(/[?#]/, 1)[0];
  return pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname;
}

test("static internal route destinations resolve to generated TanStack routes", () => {
  const registered = new Set(
    [...routeTree.matchAll(/fullPath:\s*['"]([^'"]+)['"]/g)].map((match) => normalize(match[1])),
  );
  assert.ok(registered.has("/"), "generated route tree must contain the root route");

  const failures = [];
  for (const file of walk(sourceRoot)) {
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/\b(to|href)\s*=\s*[\'"](\/[^\'"]*)[\'"]/g)) {
      const attribute = match[1];
      const destination = normalize(match[2]);
      const finalSegment = destination.split("/").pop() ?? "";
      if (attribute === "href" && finalSegment.includes(".")) continue;
      if (!registered.has(destination)) failures.push(relative(root, file) + " -> " + destination);
    }
  }
  assert.deepEqual(failures, [], "unregistered internal navigation targets found");
});
