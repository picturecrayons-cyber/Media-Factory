import { pendingMigrations } from "../../scripts/migration-plan.mjs";
import { resolveBridgeDatabaseUrl } from "./bridge/database-binding";
import { getRequest } from "@tanstack/react-start/server";
import { getOrCreateBridgeCloudflareSql } from "./bridge/cloudflare-request-context";

/** Which database backend is active. */
export type DbSource = "postgres" | "pglite";

const cloudflareWorkerBuild = import.meta.env.MODE === "cloudflare";

// Prefer an explicit DATABASE_URL when present. On Vercel, the native Supabase
// integration injects POSTGRES_URL, so accept that as the canonical fallback.
// Empty/whitespace values are treated as unset to avoid a silent PGLite fallback.
const rawDatabaseUrl =
  typeof process !== "undefined"
    ? resolveBridgeDatabaseUrl(process.env)
    : undefined;
function normalizePostgresUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  try {
    const url = new URL(trimmed);
    if (!["postgres:", "postgresql:"].includes(url.protocol)) {
      throw new Error("Database URL must use postgres:// or postgresql://");
    }
    if (!url.hostname || url.hostname === "base") {
      throw new Error("Database URL host is invalid");
    }
    // pg-connection-string can override the explicit ssl object when sslmode is
    // present in the URL. Remove SSL query params so node-postgres uses the
    // explicit runtime TLS configuration below.
    for (const key of ["sslmode", "sslrootcert", "sslcert", "sslkey", "uselibpqcompat"]) {
      url.searchParams.delete(key);
    }
    return url.toString();
  } catch (err) {
    const message = err instanceof Error ? err.message : "invalid database URL";
    throw new Error(`Invalid Bridge database binding: ${message}`);
  }
}
const databaseUrl = normalizePostgresUrl(
  rawDatabaseUrl && rawDatabaseUrl.trim() ? rawDatabaseUrl : undefined,
);

/**
 * Vercel serverless has no PGLite wasm data file (`/var/task/_libs/pglite.data`).
 * The Grok sandbox keeps the embedded fallback; Vercel must use real Postgres.
 */
const vercelRuntime =
  typeof process !== "undefined" && Boolean(process.env.VERCEL);
const vercelWithoutPostgres = vercelRuntime && !databaseUrl;

function vercelPostgresRequired(): never {
  throw new Error(
    "DATABASE_URL or POSTGRES_URL is required on Vercel. Embedded PGLite cannot boot on serverless and is sandbox-only.",
  );
}

/**
 * Active backend: real **Postgres** when `DATABASE_URL` is set (deployed / configured
 * sandbox), otherwise a local embedded **PGLite** (Postgres compiled to WASM) so
 * the app has a working database even with nothing configured — the live preview
 * included. Set `DATABASE_URL` or `POSTGRES_URL` to use the canonical production Postgres database.
 *
 * Exception: on Vercel without `DATABASE_URL`, `dbSource` still reports `pglite`
 * but `getSql()` / `getPglite()` fail closed instead of booting WASM.
 */
export const dbSource: DbSource = cloudflareWorkerBuild || databaseUrl ? "postgres" : "pglite";

/**
 * Minimal shared SQL surface, satisfied by both Neon and PGLite. Both the
 * tagged-template and `.query()` forms resolve to an array of row objects:
 *
 *   const sql = await getSql();
 *   const rows = await sql`select * from todos where id = ${id}`; // parameterized
 *   const rows2 = await sql.query("select * from todos where id = $1", [id]);
 */
export interface Sql {
  <T = Record<string, unknown>>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<T[]>;
  query<T = Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ): Promise<T[]>;
  transaction<T>(fn: (tx: Sql) => Promise<T>): Promise<T>;
}

/**
 * Init state lives on globalThis as promises: dev HMR creates new instances of
 * this module, and two instances racing module-level state would open a second
 * pool or run two concurrent PGLite migration passes (whose duplicate
 * `_migrations` insert rejects — and would get memoized, poisoning every later
 * `getSql()`). A failed init clears its slot so the next call retries.
 */
const globalRef = globalThis as typeof globalThis & {
  __pgSqlPromise__?: Promise<Sql>;
  __pgliteInstance__?: Promise<import("@electric-sql/pglite").PGlite>;
  __pgliteMigrateChain__?: Promise<void>;
};

/**
 * Result-type parity: Postgres sends every value as text plus a type OID — the
 * JS value is the DRIVER's parsing choice, and pg and PGLite disagree (pg:
 * int8 -> string, date -> local-midnight Date; PGLite: int8 -> BigInt, which
 * JSON.stringify rejects, date -> UTC Date). Normalize both so preview and
 * production return identical, JSON-safe shapes:
 *   int8/bigint (incl. count(*)) -> number (past 2^53 loses precision — cast
 *                                   `::text` if you ever need huge integers)
 *   date                         -> 'YYYY-MM-DD' string
 *   interval                     -> Postgres interval text
 * numeric already comes back as a string on both (arbitrary precision).
 */
const OID_INT8 = 20;
const OID_DATE = 1082;
const OID_INTERVAL = 1186;
const identity = (v: string) => v;

type Run = <T>(text: string, params: unknown[]) => Promise<T[]>;

/** Wrap a query runner in the tagged-template + `.query()` `Sql` surface. */
function toSql(run: Run, transaction?: <T>(fn: (tx: Sql) => Promise<T>) => Promise<T>): Sql {
  const sql = (async <T = Record<string, unknown>>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<T[]> => {
    // Rebuild with $1, $2, … placeholders so values stay parameterized.
    let text = strings[0];
    for (let i = 0; i < values.length; i += 1) text += `$${i + 1}${strings[i + 1]}`;
    return run<T>(text, values);
  }) as unknown as Sql;
  sql.query = <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
    run<T>(text, params);
  sql.transaction = transaction ?? (async <T>(fn: (tx: Sql) => Promise<T>) => fn(sql));
  return sql;
}

function createPostgresSql(): Promise<Sql> {
  globalRef.__pgSqlPromise__ ??= (async () => {
    // Regular Postgres driver: node-postgres (`pg`) — works directly with Neon's
    // pooled endpoint. One pool per process; warm serverless instances reuse it.
    const { Pool, types } = await import("pg");
    types.setTypeParser(OID_INT8, Number);
    types.setTypeParser(OID_DATE, identity);
    types.setTypeParser(OID_INTERVAL, identity);
    const pool = new Pool({ connectionString: databaseUrl, ssl: { rejectUnauthorized: false } });
    const runPool: Run = async <T>(text: string, params: unknown[]) => {
      const res = await pool.query(text, params);
      return res.rows as T[];
    };
    return toSql(runPool, async <T>(fn: (tx: Sql) => Promise<T>) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const tx = toSql(async <R>(text: string, params: unknown[]) => {
          const res = await client.query(text, params);
          return res.rows as R[];
        });
        const result = await fn(tx);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    });
  })().catch((err) => {
    globalRef.__pgSqlPromise__ = undefined;
    throw err;
  });
  return globalRef.__pgSqlPromise__;
}

/**
 * A Hyperdrive client belongs to one TanStack Start Request. Cloudflare
 * Hyperdrive performs upstream connection pooling; this client is closed when
 * that Request completes, so no SQL connection or credentials cross requests.
 */
async function createHyperdriveSql(connectionString: string): Promise<{ sql: Sql; close: () => Promise<void> }> {
  const { Client, types } = await import("pg");
  types.setTypeParser(OID_INT8, Number);
  types.setTypeParser(OID_DATE, identity);
  types.setTypeParser(OID_INTERVAL, identity);
  const client = new Client({ connectionString, ssl: { rejectUnauthorized: false } });
  await client.connect();
  const run: Run = async <T>(text: string, params: unknown[]) => {
    const result = await client.query(text, params);
    return result.rows as T[];
  };
  const sql = toSql(run, async <T>(fn: (tx: Sql) => Promise<T>) => {
    await client.query("BEGIN");
    try {
      const tx = toSql(async <R>(text: string, params: unknown[]) => {
        const result = await client.query(text, params);
        return result.rows as R[];
      });
      const value = await fn(tx);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  });
  return { sql, close: async () => { await client.end(); } };
}
async function createPgliteSql(): Promise<Sql> {
  if (vercelWithoutPostgres) vercelPostgresRequired();
  // Embedded Postgres, imported on demand so it never loads on the Neon path.
  // One in-memory instance per process, shared across HMR module instances, so
  // data survives source edits (it resets on dev-server restart).
  globalRef.__pgliteInstance__ ??= (async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const pg = new PGlite({
      parsers: {
        [OID_INT8]: Number,
        [OID_DATE]: identity,
        [OID_INTERVAL]: identity,
      },
    });
    await pg.waitReady;
    await pg.exec(
      "create table if not exists _migrations (name text primary key, applied_at timestamptz not null default now())",
    );
    return pg;
  })().catch((err) => {
    globalRef.__pgliteInstance__ = undefined;
    throw err;
  });
  const pg = await globalRef.__pgliteInstance__;

  // Apply migrations/ (the single schema source) so preview matches production.
  // SQL is inlined by the bundler via import.meta.glob (no runtime fs); applied
  // files are tracked in _migrations. The glob does not descend, so the opt-in
  // auth schema under migrations/auth/ stays out. Runs once per module instance
  // — so an HMR reload after adding a migration file applies it live — with
  // passes serialized on a global chain so concurrent callers never
  // double-apply.
  const migrate = async (): Promise<void> => {
    const migrations = import.meta.glob("/migrations/*.sql", {
      query: "?raw",
      import: "default",
      eager: true,
    }) as Record<string, string>;
    const doneRows = await pg.query<{ name: string }>(
      "select name from _migrations",
    );
    const done = doneRows.rows.map((r) => r.name);
    for (const { name, path } of pendingMigrations(Object.keys(migrations), done)) {
      // Apply + record atomically (parity with scripts/migrate.mjs) so a failed
      // statement can't leave a file half-applied but untracked.
      await pg.transaction(async (tx) => {
        await tx.exec(migrations[path]);
        await tx.query("insert into _migrations (name) values ($1)", [name]);
      });
    }
  };
  const pass = (globalRef.__pgliteMigrateChain__ ?? Promise.resolve())
    .catch(() => undefined) // an earlier failed pass must not wedge the chain
    .then(migrate);
  globalRef.__pgliteMigrateChain__ = pass;
  await pass;

  return toSql(
    async <T>(text: string, params: unknown[]) => {
      const result = await pg.query<T>(text, params);
      return result.rows;
    },
    async <T>(fn: (tx: Sql) => Promise<T>) =>
      pg.transaction(async (pgtx) => {
        const tx = toSql(async <R>(text: string, params: unknown[]) => {
          const result = await pgtx.query<R>(text, params);
          return result.rows;
        });
        return fn(tx);
      }),
  );
}

let sqlPromise: Promise<Sql> | null = null;

async function createSql(): Promise<Sql> {
  if (typeof window !== "undefined") {
    throw new Error(
      "@/lib/db is server-only — call getSql() from a createServerFn handler " +
        "or a server route loader, never from client code.",
    );
  }
  if (vercelWithoutPostgres) vercelPostgresRequired();
  return dbSource === "postgres" ? createPostgresSql() : createPgliteSql();
}

/**
 * Get the shared, **server-only** SQL client. Postgres when `DATABASE_URL`/`POSTGRES_URL` is set,
 * otherwise the local PGLite fallback. Memoized — safe to call per request.
 *
 * Schema comes from `migrations/*.sql`, auto-applied before the first query on
 * both backends — define tables there, never inline in server functions.
 */
export function getSql(): Promise<Sql> {
  if (cloudflareWorkerBuild) {
    const request = getRequest();
    return getOrCreateBridgeCloudflareSql(request, createHyperdriveSql);
  }
  sqlPromise ??= createSql().catch((err) => {
    sqlPromise = null; // don't memoize failures — let the next call retry
    throw err;
  });
  return sqlPromise;
}

/**
 * The shared PGLite instance (preview only), with `migrations/*.sql` applied.
 * Lets Better Auth persist to the SAME embedded DB as app data in preview (via a
 * Kysely dialect). Throws when `DATABASE_URL` is set (that path uses Neon).
 */
export async function getPglite(): Promise<import("@electric-sql/pglite").PGlite> {
  if (cloudflareWorkerBuild) {
    throw new Error("PGLite is disabled in Cloudflare Workers; use the request-scoped Testing Hyperdrive binding.");
  }
  if (vercelWithoutPostgres) vercelPostgresRequired();
  if (dbSource !== "pglite") {
    throw new Error("getPglite() is only available on the PGLite fallback (no DATABASE_URL)");
  }
  await getSql();
  const pg = await globalRef.__pgliteInstance__;
  if (!pg) throw new Error("PGLite instance failed to initialize");
  return pg;
}

/**
 * Finish DB bootstrap before the server handles traffic.
 *
 * - **PGLite** (preview / no `DATABASE_URL`): open the in-memory DB and apply
 *   `migrations/*.sql`. Idempotent — concurrent callers share one promise.
 * - **Postgres**: no-op (pool is created lazily on first query).
 * - **Vercel without `DATABASE_URL`**: no-op. Do not boot PGLite (ENOENT on
 *   `/var/task/_libs/pglite.data`). Queries fail closed via `getSql()`.
 *
 * Vite `configureServer` awaits this at dev startup; production imports of this
 * module kick it off immediately (see bottom of file).
 */
export function ensureDbReady(): Promise<void> {
  if (cloudflareWorkerBuild || dbSource !== "pglite" || vercelWithoutPostgres) return Promise.resolve();
  return getSql().then(() => undefined);
}

// Server-only eager start: kick PGLite bootstrap as soon as this module loads in
// Node. Skip on Vercel — serverless has no wasm data file. Client bundles never
// hit this path (`getSql` throws in the browser).
const globalBoot = globalThis as typeof globalThis & {
  __pgBootstrapPromise__?: Promise<void>;
};
if (
  typeof window === "undefined" &&
  !cloudflareWorkerBuild &&
  dbSource === "pglite" &&
  !vercelWithoutPostgres
) {
  globalBoot.__pgBootstrapPromise__ ??= ensureDbReady().catch((err) => {
    globalBoot.__pgBootstrapPromise__ = undefined;
    console.error("[db] PGLite bootstrap failed:", err);
    throw err;
  });
}
