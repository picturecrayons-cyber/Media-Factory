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
