import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
import { loadPublicLoopHomeEditorial } from "@/lib/bridge/loop-home-editorial";

function validRequest(request: Request): boolean {
  const secret = process.env.BRIDGE_LOOP_HOME_SHARED_SECRET?.trim();
  const timestamp = request.headers.get("x-loop-timestamp") ?? "";
  const signature = request.headers.get("x-loop-signature") ?? "";
  if (!secret || !/^\d{10}$/.test(timestamp) || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (age > 300) return false;
  const expected = createHmac("sha256", secret)
    .update(`${timestamp}\nGET\n/api/loop/home-editorial`)
    .digest();
  const supplied = Buffer.from(signature, "hex");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export const Route = createFileRoute("/api/loop/home-editorial")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const authFailure = requestAuthFailure(request);
        if (authFailure) {
          console.warn("[loop-home-editorial] signed request rejected", { reason: authFailure });
          return Response.json({ error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
        }
        try {
          const config = await loadPublicLoopHomeEditorial();
          return Response.json(config, {
            status: 200,
            headers: { "Cache-Control": "private, no-store", "Vary": "x-loop-signature" },
          });
        } catch (error) {
          const errorName = error instanceof Error ? error.name : "UnknownError";
          const rawMessage = error instanceof Error ? error.message : "Unknown failure";
          const safeMessage = rawMessage
            .replace(/(postgres(?:ql)?:\/\/[^:\s]+:)[^@\s]+@/gi, "$1[redacted]@")
            .replace(/(?:password|secret|token|authorization)=?[^\\s&]+/gi, "[redacted]")
            .slice(0, 240);
          const requestId = randomUUID();
          console.error("[loop-home-editorial] request failed", {
            requestId,
            errorName,
            message: safeMessage,
          });
          return Response.json({ error: "Editorial configuration unavailable", requestId }, {
            status: 503, headers: { "Cache-Control": "no-store", "x-request-id": requestId },
          });
        }
      },
    },
  },
});
