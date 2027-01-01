import { createHash } from "node:crypto";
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
  process.env.SUPABASE_URL,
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
  user_metadata?: Record<string, unknown>;
};

// Every server function verifies the bearer token with a network round-trip
// to Supabase Auth; a title page fires 5-8 of them. Cache successful
// verifications briefly (keyed by token hash, never the token) and dedupe
// concurrent verifications of the same token. Trade-off: a revoked token may
// be accepted for up to the TTL on a warm instance.
const VERIFY_CACHE_TTL_MS = 30_000;
const verifyCache = new Map<string, { user: VerifiedUser; expiresAt: number }>();
const verifyInFlight = new Map<string, Promise<VerifiedUser | null>>();

export async function getSessionUser(bearerToken?: string): Promise<VerifiedUser | null> {
  if (!bearerToken) return null;
  const cacheKey = createHash("sha256").update(bearerToken).digest("hex");
  const cached = verifyCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.user;
  const inFlight = verifyInFlight.get(cacheKey);
  if (inFlight) return inFlight;
  const promise = verifySessionUserUncached(bearerToken)
    .then((user) => {
      if (user) {
        if (verifyCache.size > 500) verifyCache.clear();
        verifyCache.set(cacheKey, { user, expiresAt: Date.now() + VERIFY_CACHE_TTL_MS });
      }
      return user;
    })
    .finally(() => verifyInFlight.delete(cacheKey));
  verifyInFlight.set(cacheKey, promise);
  return promise;
}

async function verifySessionUserUncached(bearerToken: string): Promise<VerifiedUser | null> {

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
    return {
      id: user.id,
      email: user.email ?? null,
      email_confirmed_at: user.email_confirmed_at ?? null,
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
