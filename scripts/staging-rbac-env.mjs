const REQUIRED_PROJECT_REF = "jbymleftneggcgutlcqu";

function parseUrl(value, label) {
  try {
    return new URL(value);
  } catch {
    throw new Error(`Refusing to run: ${label} is missing or invalid.`);
  }
}

/**
 * Resolve the isolated Testing connection without requiring duplicate secret
 * names. Existing branch-scoped Vercel Preview values are accepted only when
 * the explicit STAGING guard, exact Supabase URL, and PostgreSQL host all
 * identify the approved Testing project.
 *
 * Never log the returned connection string.
 */
export function resolveStagingOnlyConnection(env = process.env) {
  if (env.BRIDGE_DATABASE_TARGET !== "staging") {
    throw new Error("Refusing to run: BRIDGE_DATABASE_TARGET must equal staging.");
  }

  const configuredProjectRef = env.BRIDGE_STAGING_PROJECT_REF;
  if (configuredProjectRef && configuredProjectRef !== REQUIRED_PROJECT_REF) {
    throw new Error(`Refusing to run: BRIDGE_STAGING_PROJECT_REF must equal ${REQUIRED_PROJECT_REF}.`);
  }

  const supabaseUrlText =
    env.BRIDGE_STAGING_SUPABASE_URL ||
    env.SUPABASE_URL ||
    env.VITE_SUPABASE_URL;

  if (!supabaseUrlText) {
    throw new Error("Refusing to run: provide the Testing-only Supabase URL.");
  }

  const supabaseUrl = parseUrl(supabaseUrlText, "Testing Supabase URL");
  if (
    supabaseUrl.protocol !== "https:" ||
    supabaseUrl.hostname !== `${REQUIRED_PROJECT_REF}.supabase.co`
  ) {
    throw new Error("Refusing to run: Supabase URL does not identify the exact approved Testing project.");
  }

  // Prefer the explicit smoke-test name. The fallback is safe only because
  // the exact branch-scoped target and project-host checks above are mandatory.
  const databaseUrlText =
    env.BRIDGE_STAGING_DATABASE_URL ||
    env.DATABASE_URL;

  if (!databaseUrlText) {
    throw new Error("Refusing to run: provide the Testing-only PostgreSQL connection string.");
  }

  const databaseUrl = parseUrl(databaseUrlText, "Testing PostgreSQL URL");
  if (!["postgres:", "postgresql:"].includes(databaseUrl.protocol)) {
    throw new Error("Refusing to run: database URL must use the PostgreSQL protocol.");
  }

  const directStagingHost =
    databaseUrl.hostname === `db.${REQUIRED_PROJECT_REF}.supabase.co`;

  let poolerUsername = "";
  try {
    poolerUsername = decodeURIComponent(databaseUrl.username);
  } catch {
    throw new Error("Refusing to run: PostgreSQL username is invalid.");
  }

  const stagingPooler =
    databaseUrl.hostname.endsWith(".pooler.supabase.com") &&
    poolerUsername.includes(REQUIRED_PROJECT_REF);

  if (!directStagingHost && !stagingPooler) {
    throw new Error("Refusing to run: database host/user does not prove the exact Testing project. Production and unrecognized hosts are blocked.");
  }

  return databaseUrlText;
}
