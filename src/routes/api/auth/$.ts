import { createFileRoute } from "@tanstack/react-router";
import { bridgeEnv } from "@/lib/bridge/env";

function authConfigurationResponse() {
  try {
    const authUrl = bridgeEnv.supabaseUrl();
    if (!authUrl) throw new Error("Supabase URL configuration is missing.");
    return Response.json({ status: "active", authority: "supabase", authUrl });
  } catch {
    return Response.json(
      { status: "unavailable", authority: "supabase", code: "AUTH_ENVIRONMENT_MISMATCH" },
      { status: 503 },
    );
  }
}

export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: () => authConfigurationResponse(),
      POST: () => authConfigurationResponse(),
    },
  },
});
