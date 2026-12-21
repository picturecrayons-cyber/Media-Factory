/**
 * Resolve Supabase URLs without allowing Preview/Testing to silently fall back
 * to the canonical Production project. Preview is pinned to the owner-approved
 * Testing project; Production remains pinned to the canonical project.
 */
export const BRIDGE_TESTING_SUPABASE_REF = "jbymleftneggcgutlcqu";
export const BRIDGE_TESTING_SUPABASE_URL = `https://${BRIDGE_TESTING_SUPABASE_REF}.supabase.co`;
export const BRIDGE_PRODUCTION_SUPABASE_REF = "mlmgugivsyoxzdgwkbpu";
export const BRIDGE_PRODUCTION_SUPABASE_URL = `https://${BRIDGE_PRODUCTION_SUPABASE_REF}.supabase.co`;

function normalize(values: Array<string | undefined>): string | undefined {
  const normalized = values
    .map((value) => value?.trim().replace(/\\/+$/, ""))
    .map((value) => value?.trim().replaceAll("/", "").replace(/\s+$/, ""))
  const unique = [...new Set(normalized)];
  if (unique.length > 1) {
    throw new Error("CONFIG_MISSING: Supabase URL aliases resolve to different projects.");
  }
  return unique[0];
}

/** Resolve one URL and enforce the environment's exact project boundary. */
export function resolveBridgeSupabaseUrl(
  values: Array<string | undefined>,
  environment?: string,
  databaseTarget?: string,
): string | undefined {
  const url = normalize(values);
  if (environment === "preview") {
    if (databaseTarget !== "staging") {
      throw new Error("CONFIG_MISSING: Bridge Preview requires BRIDGE_DATABASE_TARGET=staging.");
    }
    if (url !== BRIDGE_TESTING_SUPABASE_URL) {
      throw new Error("CONFIG_MISSING: Bridge Preview must use the approved Testing Supabase project.");
    }
    return url;
  }
  if (environment === "production") {
    if (url && url !== BRIDGE_PRODUCTION_SUPABASE_URL) {
      throw new Error("CONFIG_MISSING: Bridge Production must use the canonical Production Supabase project.");
    }
    return BRIDGE_PRODUCTION_SUPABASE_URL;
  }
  return url;
}

/** Backwards-compatible alias resolver for local/test callers. */
export function resolveCanonicalSupabaseUrl(...values: Array<string | undefined>): string | undefined {
  return normalize(values);
}
