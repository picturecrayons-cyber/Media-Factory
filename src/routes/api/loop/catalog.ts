import { createFileRoute } from "@tanstack/react-router";
import { createHmac, timingSafeEqual } from "node:crypto";
import { getSql } from "@/lib/db";

const MAX_SKEW_SECONDS = 60;

function verifyRequest(rawBody: string, timestamp: string, signature: string, secret: string): boolean {
  if (!/^\\d{10}$/.test(timestamp) || !/^[a-f0-9]{64}$/i.test(signature) || !secret) return false;
  const requestTime = Number(timestamp);
  if (!Number.isSafeInteger(requestTime) || Math.abs(Math.floor(Date.now() / 1000) - requestTime) > MAX_SKEW_SECONDS) return false;
  const expected = createHmac("sha256", secret).update(timestamp + "." + rawBody).digest();
  const supplied = Buffer.from(signature, "hex");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

const SELECTED_FIELDS = [
  "id", "bridge_title_id", "slug", "title", "synopsis", "description",
  "content_type", "language", "year", "duration_minutes", "maturity_rating",
  "director", "is_original", "original_badge", "status", "listed", "published",
  "featured", "access_tier", "tvod_rental_price", "poster_available",
  "backdrop_available", "trailer_available"
] as const;

export const Route = createFileRoute("/api/loop/catalog")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const secret = process.env.LOOP_CATALOG_SHARED_SECRET?.trim();
        if (!secret) return Response.json({ error: "Loop catalogue integration is not configured" }, { status: 503 });

        const timestamp = request.headers.get("x-loop-timestamp") ?? "";
        const signature = request.headers.get("x-loop-signature") ?? "";
        const rawBody = request.headers.get("x-loop-request") ?? "";
        // A fixed request body prevents method/path confusion and makes the HMAC unambiguous.
        const expectedBody = JSON.stringify({ method: "GET", path: "/api/loop/catalog" });
        if (rawBody !== expectedBody || !verifyRequest(rawBody, timestamp, signature, secret)) {
          return Response.json({ error: "Unauthorized catalogue request" }, { status: 401 });
        }

        try {
          const sql = await getSql();
          const rows = await sql<Record<string, unknown>>`select * from public.public_loop_catalog()`;
          const titles = rows.map((row) => {
            const safe: Record<string, unknown> = {};
            for (const field of SELECTED_FIELDS) safe[field] = row[field] ?? null;
            return safe;
          });
          return Response.json(
            { success: true, count: titles.length, titles },
            { headers: { "Cache-Control": "private, no-store", "Vary": "x-loop-signature" } },
          );
        } catch {
          return Response.json({ error: "Authoritative Loop catalogue unavailable" }, { status: 503 });
        }
      },
    },
  },
});
