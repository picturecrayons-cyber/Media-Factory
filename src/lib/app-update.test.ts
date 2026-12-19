import assert from "node:assert/strict";
import test from "node:test";
import { extractEntryAsset, isUpdateAvailable } from "./app-update.ts";

const html = (entry: string) =>
  `<!DOCTYPE html><html><head><link rel="modulepreload" href="${entry}"/></head>` +
  `<body><script type="module" async src="${entry}"></script></body></html>`;

test("extractEntryAsset finds the hashed entry chunk in served HTML", () => {
  assert.equal(
    extractEntryAsset(html("/assets/index-DTmzD7YN.js")),
    "/assets/index-DTmzD7YN.js",
  );
  // Route chunks must not be mistaken for the entry chunk.
  assert.equal(
    extractEntryAsset(
      '<link rel="modulepreload" href="/assets/creator-B9rnij8M.js"/>' +
        '<link rel="modulepreload" href="/assets/notifications-panel-DB6ggELu.js"/>',
    ),
    null,
  );
  assert.equal(extractEntryAsset(""), null);
});

test("isUpdateAvailable prompts only on a known, different entry asset", () => {
  // Same deployment: no prompt.
  assert.equal(
    isUpdateAvailable("/assets/index-AAA111.js", "/assets/index-AAA111.js"),
    false,
  );
  // New deployment while the tab stayed open: prompt.
  assert.equal(
    isUpdateAvailable("/assets/index-AAA111.js", "/assets/index-BBB222.js"),
    true,
  );
  // Unknown values never prompt (dev, fetch failure, markup change).
  assert.equal(isUpdateAvailable(null, "/assets/index-BBB222.js"), false);
  assert.equal(isUpdateAvailable("/assets/index-AAA111.js", null), false);
  assert.equal(isUpdateAvailable(null, null), false);
});
