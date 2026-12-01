import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { isValidHostingerBearer } from "@/lib/bridge/hostinger-incoming";

const cloudflareWorkerBuild = import.meta.env?.MODE === "cloudflare";

/**
 * Preview-only runtime probe. It is disabled in Vercel/Production builds and
 * requires a short-lived bearer token. It performs read-only SELECTs only.
 */
export const Route = createFileRoute("/api/bridge-worker-smoke")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!cloudflareWorkerBuild) {
          return new Response(null, { status: 404 });
        }

        const token = typeof process === "undefined"
          ? ""
          : process.env.BRIDGE_PREVIEW_SMOKE_TOKEN?.trim() || "";
        if (!token) return new Response(null, { status: 404 });
        if (!isValidHostingerBearer(request.headers.get("authorization"), token)) {
          return new Response(null, { status: 401 });
        }

        try {
          const sql = await getSql();
          const selectRows = await sql.query<{ ok: number }>("select 1::int as ok");
          const transactionRows = await sql.transaction((tx) =>
            tx.query<{ ok: number }>("select 1::int as ok"),
          );

          const selectOk = selectRows[0]?.ok === 1;
          const transactionOk = transactionRows[0]?.ok === 1;
          if (!selectOk || !transactionOk) {
            return Response.json({ ok: false, code: "DB_SMOKE_FAILED" }, { status: 503 });
          }

          return Response.json({
            ok: true,
            target: "testing",
            select: true,
            transaction: true,
          });
        } catch {
          return Response.json({ ok: false, code: "DB_SMOKE_FAILED" }, { status: 503 });
        }
      },
    },
  },
});
