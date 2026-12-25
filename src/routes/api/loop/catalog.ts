import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import { bridgeEnv } from "@/lib/bridge/env";
import { handleLoopCatalogRequest } from "@/lib/bridge/loop-catalog";

// Read-only: the only query is the Bridge-authorized public catalogue
// projection. No Bridge data is written by this route.
export const Route = createFileRoute("/api/loop/catalog")({
  server: {
    handlers: {
      GET: async ({ request }) =>
        handleLoopCatalogRequest(request, {
          secret: bridgeEnv.loopCatalogSharedSecret(),
          fetchRows: async () => {
            const sql = await getSql();
            return sql<Record<string, unknown>>`select * from public.public_loop_catalog()`;
          },
        }),
    },
  },
});
