import { timingSafeEqual } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { bridgeEnv } from "@/lib/bridge/env";
import { executeSystemVerification } from "@/lib/bridge/system-verification";

function validBearer(header: string | null, secret: string) {
  if (!header?.startsWith("Bearer ")) return false;
  const supplied = Buffer.from(header.slice(7));
  const expected = Buffer.from(secret);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export const Route = createFileRoute("/api/system-verification")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const secret = bridgeEnv.cronSecret();
        if (!secret) return Response.json({ error: "Scheduled verification is not configured" }, { status: 503 });
        if (!validBearer(request.headers.get("authorization"), secret)) {
          return Response.json({ error: "Unauthorized" }, { status: 401 });
        }
        try {
          const result = await executeSystemVerification("SCHEDULED");
          return Response.json({ ok: true, ...result });
        } catch {
          return Response.json({ error: "Verification run could not be persisted" }, { status: 503 });
        }
      },
    },
  },
});
