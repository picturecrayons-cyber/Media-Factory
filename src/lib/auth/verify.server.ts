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
  user_metadata?: Record<string, unknown>;
  assurance_level: "aal1" | "aal2" | null;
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
    // The Auth endpoint above validates this bearer token. Read the signed JWT's
    // assurance claim only after that server-side validation succeeds.
    let assuranceLevel: "aal1" | "aal2" | null = null;
    try {
      const payload = bearerToken.split(".")[1];
      if (payload) {
        const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
        const claims = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="))) as { aal?: unknown };
        if (claims.aal === "aal1" || claims.aal === "aal2") assuranceLevel = claims.aal;
      }
    } catch {
      // Missing or malformed assurance claims remain null and fail closed.
    }
    return {
      id: user.id,
      email: user.email ?? null,
      email_confirmed_at: user.email_confirmed_at ?? null,
      user_metadata: user.user_metadata,
      assurance_level: assuranceLevel,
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
