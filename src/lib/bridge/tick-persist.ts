// Tick persistence (Abijith, 2026-12-19: "once tick cheythaal ath marked
// aavande" — coming back to a title must not mean ticking everything again).
// Declaration / confirmation ticks are saved per user + title in the
// browser and restored pre-ticked on return. Un-ticking saves too.
// Legal-approval and sign confirmations deliberately stay fresh each time:
// those are the explicit human decisions recorded in the audit trail.

export function tickKey(userId: string, titleId: string, scope: string): string {
  return `bridge-tick:v1:${userId}:${titleId}:${scope}`;
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function browserStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function loadTick(key: string, storage: StorageLike | null = browserStorage()): boolean {
  try {
    return storage?.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function saveTick(key: string, value: boolean, storage: StorageLike | null = browserStorage()): void {
  try {
    storage?.setItem(key, value ? "1" : "0");
  } catch {
    // Private mode / quota: tick still works for this visit.
  }
}

export function loadTicks(
  key: string,
  allowed: readonly string[],
  storage: StorageLike | null = browserStorage(),
): string[] {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((v): v is string => typeof v === "string" && allowed.includes(v));
  } catch {
    return [];
  }
}

export function saveTicks(key: string, values: readonly string[], storage: StorageLike | null = browserStorage()): void {
  try {
    storage?.setItem(key, JSON.stringify(values));
  } catch {
    // Private mode / quota: ticks still work for this visit.
  }
}
