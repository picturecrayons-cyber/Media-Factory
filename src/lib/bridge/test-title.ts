/** Obvious test/internal title names only. Plausible real catalogue titles
 * must never match: archive is for clutter like "test", "TESTING",
 * "INTERNAL TEST ONLY — OCI Storage E2E", keyboard-mash drafts. */
const EXACT_TEST_NAMES = new Set(["hgujlh", "fjjfv"]);

export function isObviousTestTitle(name: string): boolean {
  const n = name.trim().toLowerCase();
  if (!n) return false;
  if (EXACT_TEST_NAMES.has(n)) return true;
  if (/^(test|testing)\b/.test(n)) return true;
  if (/^testsis/.test(n)) return true;
  if (/\binternal test\b/.test(n)) return true;
  if (/\boci (upload|storage)\b/.test(n)) return true;
  return false;
}

/**
 * Hard routing exclusion (2026-12-20): a test/internal title must never
 * reach Loop (public), Buyers (private) or Investors (private) — not via
 * listing, audience mapping, invitation mapping or Loop publication, and
 * never as a "ready to route" queue item, however clean its gates look.
 * Returns the blocker message, or null for a routable catalogue title.
 */
export function testTitleRoutingBlock(name: string | null | undefined): string | null {
  if (!name || !isObviousTestTitle(name)) return null;
  return "Test/internal title — routing to Loop, Buyers and Investors is blocked. Archive it from Library cleanup instead.";
}
