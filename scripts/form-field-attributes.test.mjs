import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const sourceRoot = path.resolve("src");
const controlPattern = /<(input|select|textarea)\\b([^>]*)>/g;
const idPattern = /\\bid\\s*=\\s*(?:"([^"]+)"|'([^']+)'|\\{([^}]+)\\})/;
const namePattern = /\\bname\\s*=\\s*(?:"([^"]+)"|'([^']+)'|\\{([^}]+)\\})/;

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(fullPath);
    return /\\.tsx$/.test(entry.name) ? [fullPath] : [];
  }));
  return nested.flat();
}

test("every JSX form control has an id or name and literal ids are unique per file", async () => {
  const files = await sourceFiles(sourceRoot);
  const failures = [];
  for (const file of files) {
    const source = await readFile(file, "utf8");
    const ids = new Set();
    for (const match of source.matchAll(controlPattern)) {
      const attributes = match[2];
      const id = attributes.match(idPattern);
      const name = attributes.match(namePattern);
      const line = source.slice(0, match.index).split("\\n").length;
      if (!id && !name) failures.push(`${path.relative(process.cwd(), file)}:${line} <${match[1]}> has neither id nor name`);
      if (id?.[1] || id?.[2]) {
        const literalId = id[1] ?? id[2];
        if (ids.has(literalId)) failures.push(`${path.relative(process.cwd(), file)}:${line} duplicates id "${literalId}"`);
        ids.add(literalId);
      }
    }
  }
  assert.deepEqual(failures, [], failures.join("\\n"));
});
