import { Buffer } from "node:buffer";
import { getSql } from "../db";
import { resolveCanonicalSupabaseUrl } from "../supabase-url.ts";

function trimKey(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed || undefined;
}

// Use the same URL aliases as the browser client. If both are configured,
// resolveCanonicalSupabaseUrl fails closed when they identify different projects.
const supabaseUrl = resolveCanonicalSupabaseUrl(
  process.env.VITE_SUPABASE_URL,
  process.env.NEXT_PUBLIC_SUPABASE_URL,
);

const supabasePublishableKey =
  trimKey(process.env.SUPABASE_PUBLISHABLE_KEY) ??
  trimKey(process.env.VITE_SUPABASE_PUBLISHABLE_KEY) ??
  trimKey(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) ??
  trimKey(process.env.SUPABASE_ANON_KEY) ??
  trimKey(process.env.VITE_SUPABASE_ANON_KEY) ??
  trimKey(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

export class UnauthorizedError extends Error {
  readonly status = 401;
  constructor(message = "Unauthorized") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

export type VerifiedUser = {
  id: string;
  email: string | null;
  email_confirmed_at: string | null;
  aal: "aal1" | "aal2";
  banned_until?: string | null;
  user_metadata?: Record<string, unknown>;
};

export async function getSessionUser(bearerToken?: string): Promise<VerifiedUser | null> {
  if (!bearerToken) return null;

  try {
    const headers = new Headers();
    if (!supabaseUrl || !supabasePublishableKey) return null;
    headers.set("apikey", supabasePublishableKey);
    headers.set("Authorization", `Bearer ${bearerToken}`);

    const response = await fetch(`${supabaseUrl}/auth/v1/user`, { headers });

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new UnauthorizedError("Supabase authentication session is invalid or expired.");
      }
      throw new Error(`Supabase authentication service returned ${response.status}.`);
    }
    const user = (await response.json()) as {
      id?: string;
      email?: string | null;
      email_confirmed_at?: string | null;
      user_metadata?: Record<string, unknown>;
    };

    if (!user.id) return null;

    // Supabase access JWTs can remain cryptographically valid after a global
    // sign-out. Require the JWT's session_id to still exist in auth.sessions,
    // and read the authoritative ban timestamp from auth.users on every
    // server-authenticated request. Missing claims or DB errors fail closed.
    let sessionId: string | null = null;
    try {
      const payload = bearerToken.split(".")[1];
      if (!payload) throw new Error("Missing JWT payload");
      const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
        session_id?: unknown;
        sub?: unknown;
        aal?: unknown;
      };
      if (claims.sub !== user.id || typeof claims.session_id !== "string" ||
          (claims.aal !== "aal1" && claims.aal !== "aal2")) {
        throw new Error("Missing or mismatched session claims");
      }
      sessionId = claims.session_id;
    } catch {
      throw new UnauthorizedError("Authentication session claims are invalid.");
    }

    const sql = await getSql();
    const sessionRows = await sql<{ id: string }>`
      select id::text as id
      from auth.sessions
      where id = ${sessionId}::uuid
        and user_id = ${user.id}::uuid
        and (not_after is null or not_after > now())
      limit 1
    `;
    if (!sessionRows[0]) {
      throw new UnauthorizedError("Authentication session has been revoked or expired.");
    }

    const accountRows = await sql<{ banned_until: string | null; deleted_at: string | null }>`
      select banned_until, deleted_at
      from auth.users
      where id = ${user.id}::uuid
      limit 1
    `;
    const account = accountRows[0];
    if (!account || account.deleted_at ||
        (account.banned_until && new Date(account.banned_until).getTime() > Date.now())) {
      throw new UnauthorizedError("This account is suspended or unavailable.");
    }

    return {
      id: user.id,
      email: user.email ?? null,
      email_confirmed_at: user.email_confirmed_at ?? null,
      aal: (JSON.parse(Buffer.from(bearerToken.split(".")[1], "base64url").toString("utf8")) as { aal: "aal1" | "aal2" }).aal,
      banned_until: account.banned_until ?? null,
      user_metadata: user.user_metadata,
    };
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err;
    console.error("[auth] Failed to verify Supabase token:", err);
    throw err;
  }
}

export async function requireUser(bearerToken?: string): Promise<VerifiedUser> {
  const user = await getSessionUser(bearerToken);
  if (!user) throw new UnauthorizedError("Valid Supabase authentication session required.");
  return user;
}

export async function requireUserId(bearerToken?: string): Promise<string> {
  const user = await requireUser(bearerToken);
  return user.id;
}
