/**
 * Cloudflare Hyperdrive binding selection for the isolated Bridge Preview.
 *
 * This module deliberately does not read process.env. Cloudflare bindings are
 * request/runtime scoped and must be passed in by the Cloudflare entrypoint.
 */
export type BridgeCloudflareEnv = {
  BRIDGE_DATABASE_TARGET?: string;
  BRIDGE_TESTING_SUPABASE_REF?: string;
  SUPABASE_URL?: string;
  HYPERDRIVE?: { connectionString?: string };
};

const PRODUCTION_SUPABASE_REF = "mlmgugivsyoxzdgwkbpu";
const TESTING_SUPABASE_REF = "jbymleftneggcgutlcqu";

function supabaseProjectRef(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const host = new URL(value).hostname.toLowerCase();
    return host.match(/^([a-z0-9]{20})\.supabase\.co$/)?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * Resolve only the approved Testing project's Hyperdrive binding.
 * Missing, ambiguous, or Production-targeted configuration fails closed.
 */
export function resolveBridgeHyperdriveConnectionString(
  env: BridgeCloudflareEnv,
): string {
  if (env.BRIDGE_DATABASE_TARGET !== "testing") {
    throw new Error("Cloudflare Bridge Preview requires BRIDGE_DATABASE_TARGET=testing.");
  }

  const configuredRef = env.BRIDGE_TESTING_SUPABASE_REF?.trim();
  if (configuredRef !== TESTING_SUPABASE_REF || configuredRef === PRODUCTION_SUPABASE_REF) {
    throw new Error("Cloudflare Bridge Preview is restricted to the approved Supabase Testing project.");
  }

  const actualRef = supabaseProjectRef(env.SUPABASE_URL);
  if (actualRef !== TESTING_SUPABASE_REF || actualRef === PRODUCTION_SUPABASE_REF) {
    throw new Error("Cloudflare Preview SUPABASE_URL does not identify the approved Testing project.");
  }

  const connectionString = env.HYPERDRIVE?.connectionString?.trim();
  if (!connectionString) {
    throw new Error("Cloudflare Preview HYPERDRIVE binding is missing its connection string.");
  }

  let parsed: URL;
  try {
    parsed = new URL(connectionString);
  } catch {
    throw new Error("Cloudflare Preview Hyperdrive connection string is invalid.");
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("Cloudflare Preview Hyperdrive binding must use PostgreSQL.");
  }

  return connectionString;
}
