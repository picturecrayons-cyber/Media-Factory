import { createHash } from "node:crypto";
import { createFileRoute } from "@tanstack/react-router";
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
          const token = /^Bearer\\s+(.+)$/i.exec(authorization)?.[1];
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
          if (!contactName || !companyName || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email) ||
              !REQUEST_TYPES.has(requestType)) {
            return Response.json({ error: "Enter a valid name, company, business email and request type." }, { status: 400 });
          }
          if (!user.email || user.email.toLowerCase() !== email) {
            return Response.json({ error: "Use the verified email address on your Buyer account." }, { status: 400 });
          }

          const sql = await getSql();
          const exists = await sql<{ present: boolean }>`
            select exists (
              select 1 from information_schema.tables
              where table_schema = 'public'
                and table_name = 'bridge_buyer_catalogue_enquiries'
            ) as present
          `;
          if (!exists[0]?.present) {
            return Response.json({ error: "Catalogue inquiry is not yet available. Please contact the Crayons licensing team." }, { status: 503 });
          }

          const duplicateKey = createHash("sha256")
            .update([actor.userId, email, requestType, requirements].join("\\u0000"))
            .digest("hex");
          const prior = await sql<{ id: string }>`
            select id from public.bridge_buyer_catalogue_enquiries
            where buyer_user_id = ${actor.userId}
              and buyer_email = ${email}
              and request_type = ${requestType}
              and coalesce(requirements, '') = ${requirements}
              and created_at > now() - interval '10 minutes'
            order by created_at desc
            limit 1
          `;
          if (prior[0]) return Response.json({ ok: true, duplicate: true }, { status: 200 });

          await sql`
            insert into public.bridge_buyer_catalogue_enquiries (
              buyer_user_id, buyer_email, contact_name, company_name, request_type, requirements
            ) values (
              ${actor.userId}, ${email}, ${contactName}, ${companyName}, ${requestType},
              ${requirements || null}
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
