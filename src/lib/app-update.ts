// Detecting a newer deployment from a long-open tab.
//
// Bridge is a client-routed app: a tab opened before a production deploy
// keeps running the old JavaScript bundle indefinitely (client navigation
// never re-fetches the HTML), so merged features silently never appear
// until a manual hard refresh. That is exactly how the at-a-glance
// notifications panel (#1289, production READY 2026-12-19 10:47 IST) was
// missing from a creator dashboard screenshot taken at 11:02 IST while
// production was already serving the new bundle.
//
// The entry chunk filename is content-hashed per build
// (/assets/index-<hash>.js). Comparing the entry asset referenced by a
// freshly fetched HTML document against the one this tab booted with is a
// reliable, config-free "a new version is live" signal.

const ENTRY_ASSET_PATTERN = /\/assets\/index-[A-Za-z0-9_-]+\.js/;

/** Entry chunk path referenced by an HTML document, or null if absent. */
export function extractEntryAsset(html: string): string | null {
  return html.match(ENTRY_ASSET_PATTERN)?.[0] ?? null;
}

/**
 * True only when both entry assets are known and differ. Unknown values
 * (dev server, fetch failure, unexpected markup) never prompt a refresh.
 */
export function isUpdateAvailable(
  bootedEntryAsset: string | null,
  latestEntryAsset: string | null,
): boolean {
  return Boolean(
    bootedEntryAsset && latestEntryAsset && bootedEntryAsset !== latestEntryAsset,
  );
}
