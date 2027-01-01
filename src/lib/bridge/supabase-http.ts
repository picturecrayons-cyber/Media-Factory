// Supabase PostgREST (HTTP) fallback for read paths on Cloudflare Workers,
// where direct pg socket connections to the pooler are terminated.
// Uses the server-only secret key; never expose it to the client.
export function supabaseHttpConfig(): { base: string; key: string } | null {
  const base = (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    "https://mlmgugivsyoxzdgwkbpu.supabase.co"
  ).replace(/\/$/, "");
  const key =
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "";
  if (!base || !key) return null;
  return { base, key };
}

export async function supabaseRest<T>(
  path: string,
  init?: { method?: string; body?: unknown },
): Promise<T> {
  const cfg = supabaseHttpConfig();
  if (!cfg) throw new Error("Supabase HTTP fallback not configured");
  const res = await fetch(`${cfg.base}/rest/v1/${path}`, {
    method: init?.method ?? "GET",
    headers: {
      apikey: cfg.key,
      // New sb_secret_ keys are apikey-only; sending them as Bearer JWT
      // makes PostgREST reject with "Invalid API key".
      ...(cfg.key.startsWith("sb_")
        ? {}
        : { Authorization: `Bearer ${cfg.key}` }),
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `Supabase REST ${path.split("?")[0]} failed ${res.status}: ${text.slice(0, 200)}`,
    );
  }
  return (await res.json()) as T;
}
