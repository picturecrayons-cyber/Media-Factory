import { createClient } from "@supabase/supabase-js";
import { resolveBridgeSupabaseUrl } from "./supabase-url.ts";

const supabaseUrl = resolveBridgeSupabaseUrl(
  [
    import.meta.env.VITE_SUPABASE_URL as string | undefined,
    import.meta.env.NEXT_PUBLIC_SUPABASE_URL as string | undefined,
  ],
  import.meta.env.VITE_VERCEL_ENV as string | undefined,
  import.meta.env.VITE_BRIDGE_DATABASE_TARGET as string | undefined,
);
const supabasePublishableKey =
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() ||
  (import.meta.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim();

if (!supabaseUrl) {
  throw new Error("CONFIG_MISSING: Supabase URL configuration is missing.");
}
if (!supabasePublishableKey) {
  throw new Error("CONFIG_MISSING: Supabase publishable key configuration is missing.");
}

export const supabase = createClient(supabaseUrl, supabasePublishableKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storageKey: "crayons-bridge.sb-auth-token",
  },
});
