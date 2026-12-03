import { createFileRoute } from "@tanstack/react-router";
import { randomUUID } from "node:crypto";
import { assertSameSiteRequest, CrossSiteRequestError } from "@/lib/auth/isolation.server";
import { requireUser, UnauthorizedError } from "@/lib/auth/verify.server";
import { assertNotDevUser } from "@/lib/bridge/guards";
import { assertPermission } from "@/lib/bridge/rbac";
import { requireVerifiedActor } from "@/lib/bridge/session";
import { getSql } from "@/lib/db";

const MAX_BODY_BYTES = 8 * 1024;
const REQUEST_TYPES = new Set([
  "Private screener",
  "Territory catalogue",
  "Licensing discussion",
  "Airline / broadcaster catalogue",
]);

function boundedText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export const Route = createFileRoute("/api/buyer/catalogue-inquiry")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          assertSameSiteRequest();
          const authorization = request.headers.get("authorization") ?? "";
          const token = /^Bearer\s+(.+)$/i.exec(authorization)?.[1];
          if (!token) return Response.json({ error: "Unauthorized" }, { status: 401 });

          const user = await requireUser(token);
          assertNotDevUser(user.id);
          const actor = await requireVerifiedActor(user.id);
          if (actor.accountType !== "buyer" || actor.internalRole) {
            return Response.json({ error: "Buyer account required" }, { status: 403 });
          }
          assertPermission(actor, "title.read_catalog");

          const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
          if (!contentType.includes("application/json")) {
            return Response.json({ error: "JSON required" }, { status: 415 });
          }
          const declaredLength = Number(request.headers.get("content-length") ?? "0");
          if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
            return Response.json({ error: "Request too large" }, { status: 413 });
          }
          const raw = await request.text();
          if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
            return Response.json({ error: "Request too large" }, { status: 413 });
          }

          let payload: unknown;
          try { payload = JSON.parse(raw); }
          catch { return Response.json({ error: "Invalid JSON" }, { status: 400 }); }
          if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
            return Response.json({ error: "Invalid request" }, { status: 400 });
          }
          const body = payload as Record<string, unknown>;
          const contactName = boundedText(body.name, 120);
          const companyName = boundedText(body.company, 160);
          const email = boundedText(body.email, 254).toLowerCase();
          const requestType = boundedText(body.interest, 80);
          const requirements = boundedText(body.message, 2000);
          const country = boundedText(body.country, 80);
          if (!contactName || !companyName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
              !REQUEST_TYPES.has(requestType)) {
            return Response.json({ error: "Enter a valid name, company, business email and request type." }, { status: 400 });
          }
          if (!user.email || user.email.toLowerCase() !== email) {
            return Response.json({ error: "Use the verified email address on your Buyer account." }, { status: 400 });
          }

          const sql = await getSql();
          const message = `Request: ${requestType}\\nTerritory: ${country}\\n\\n${requirements}`;
          const prior = await sql<{ id: string }>`
            select id
            from public.bridge_business_enquiries
            where submitter_user_id = ${actor.userId}
              and source = 'BUYER_CATALOGUE_INQUIRY'
              and message = ${message}
              and created_at > now() - interval '10 minutes'
            order by created_at desc
            limit 1
          `;
          if (prior[0]) return Response.json({ ok: true, duplicate: true }, { status: 200 });

          const enquiryId = randomUUID();
          await sql`
            insert into public.bridge_business_enquiries (
              id, category, contact_name, email, company_name, country, message,
              source, status, submitter_user_id, created_at, updated_at
            ) values (
              ${enquiryId}, 'BUYER', ${contactName}, ${email}, ${companyName}, ${country},
              ${message}, 'BUYER_CATALOGUE_INQUIRY', 'NEW', ${actor.userId}, now(), now()
            )
          `;
          return Response.json({ ok: true, duplicate: false }, { status: 201 });
        } catch (error) {
          if (error instanceof UnauthorizedError) return Response.json({ error: "Unauthorized" }, { status: 401 });
          if (error instanceof CrossSiteRequestError) return Response.json({ error: "Forbidden" }, { status: 403 });
          console.error("[bridge] buyer catalogue inquiry failed", {
            errorType: error instanceof Error ? error.name : "unknown",
          });
          return Response.json({ error: "Inquiry could not be stored" }, { status: 503 });
        }
      },
    },
  },
});
