import { createFileRoute } from "@tanstack/react-router";
import { resolveCanonicalSupabaseUrl } from "@/lib/supabase-url";

function json(body: Record<string, unknown>, status = 200): Response {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store, private",
      "Vary": "Cookie, Authorization",
    },
  });
}

/**
 * Compatibility/status endpoint for the Supabase-backed Bridge auth surface.
 *
 * It intentionally does not issue, refresh, or accept sessions. Supabase Auth
 * remains the only identity/session authority; browser SDK calls go directly
 * to the environment's canonical project and server functions verify bearer
 * tokens against that same project.
 */
function authStatus(): Response {
  try {
    const supabaseUrl = resolveCanonicalSupabaseUrl(
      process.env.VITE_SUPABASE_URL,
      process.env.NEXT_PUBLIC_SUPABASE_URL,
    );
    if (!supabaseUrl) {
      return json({ status: "unavailable", authority: "supabase", code: "CONFIG_MISSING" }, 503);
    }
    return json({ status: "active", authority: "supabase" });
  } catch {
    return json({ status: "unavailable", authority: "supabase", code: "CONFIG_MISMATCH" }, 503);
  }
}

export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: () => authStatus(),
      HEAD: () => authStatus(),
      POST: () =>
        json({
          status: "unsupported",
          authority: "supabase",
          message: "Use the Supabase Auth client for sign-in, sign-out, and session refresh.",
        }, 405),
      PUT: () =>
        json({
          status: "unsupported",
          authority: "supabase",
          message: "Use the Supabase Auth client for account and session changes.",
        }, 405),
      DELETE: () =>
        json({
          status: "unsupported",
          authority: "supabase",
          message: "Use the Supabase Auth client to sign out.",
        }, 405),
    },
  },
});
