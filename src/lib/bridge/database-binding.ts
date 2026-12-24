type DatabaseBindingEnv = {
  VERCEL_ENV?: string;
  BRIDGE_DATABASE_TARGET?: string;
  DATABASE_URL?: string;
  POSTGRES_URL?: string;
  SUPABASE_DB_URL?: string;
  SUPABASE_DATABASE_URL?: string;
  SUPABASE_URL?: string;
  VITE_SUPABASE_URL?: string;
  NEXT_PUBLIC_SUPABASE_URL?: string;
};

function firstConfigured(...values: Array<string | undefined>): string | undefined {
  return values.find((value) => typeof value === "string" && value.trim().length > 0);
}

function projectRefFromSupabaseUrl(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const hostname = new URL(value).hostname.toLowerCase();
    const match = hostname.match(/^([a-z0-9]{20})\.supabase\.co$/);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * Select a server-side Postgres binding and prove it belongs to the Supabase
 * project selected for this Bridge deployment. Preview must be explicitly
 * STAGING; Production must match Bridge Production, never Loop Production.
 */
export function resolveBridgeDatabaseUrl(env: DatabaseBindingEnv): string | undefined {
  const selected = firstConfigured(
    env.DATABASE_URL,
    env.POSTGRES_URL,
    env.SUPABASE_DB_URL,
    env.SUPABASE_DATABASE_URL,
  );
  const deployment = env.VERCEL_ENV;

  if (deployment === "preview" && env.BRIDGE_DATABASE_TARGET !== "staging") {
    throw new Error(
      "Bridge Preview is blocked: BRIDGE_DATABASE_TARGET must explicitly equal staging. Production database fallback is forbidden.",
    );
  }

  if (deployment !== "preview" && deployment !== "production") return selected;

  const isProduction = deployment === "production";
  const targetLabel = isProduction ? "Bridge Production" : "STAGING Preview";
  if (!selected) {
    throw new Error(
      isProduction
        ? "DATABASE_URL or POSTGRES_URL for Bridge Production is required on Vercel."
        : "DATABASE_URL or POSTGRES_URL for the approved STAGING Supabase project is required on Bridge Preview.",
    );
  }

  const expectedRef = projectRefFromSupabaseUrl(
    firstConfigured(env.SUPABASE_URL, env.VITE_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_URL),
  );
  if (!expectedRef) {
    throw new Error(
      isProduction
        ? "A valid Bridge Production Supabase URL is required to verify the Production database binding."
        : "A valid STAGING Supabase URL is required to verify the Preview database binding.",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(selected.trim());
  } catch {
    throw new Error(`The ${targetLabel} database binding is not a valid PostgreSQL URL.`);
  }
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error(`The ${targetLabel} database binding must use postgres:// or postgresql://.`);
  }

  const hostMatches = parsed.hostname.toLowerCase() === `db.${expectedRef}.supabase.co`;
  let username = parsed.username.toLowerCase();
  try {
    username = decodeURIComponent(username);
  } catch {
    throw new Error(`The ${targetLabel} database binding has an invalid encoded username.`);
  }
  const poolerUsernameMatches = username.split(".").includes(expectedRef);
  if (!hostMatches && !poolerUsernameMatches) {
    throw new Error(
      isProduction
        ? "Production database binding does not match Bridge Production Supabase project; refusing the connection."
        : "Preview database binding does not match the configured STAGING Supabase project; refusing the connection.",
    );
  }

  return selected;
}
