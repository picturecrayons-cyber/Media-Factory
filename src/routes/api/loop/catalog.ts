import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";
import {
  handleLoopCatalogRequest,
  type PublicCatalogRow,
} from "@/lib/bridge/loop-catalog-handler";

export const Route = createFileRoute("/api/loop/catalog")({
  server: {
    handlers: {
      POST: async ({ request }) =>
        handleLoopCatalogRequest(request, {
          secret: process.env.BRIDGE_MEDIA_SHARED_SECRET,
          loadCatalog: async () => {
            const sql = await getSql();
            // Bridge's existing authorization function is the sole publication
            // authority. Only its public projection plus one safe boolean is returned.
            return sql<PublicCatalogRow>`
              select catalog.*,
                     coalesce(lower(loop_title.metadata->>'included_with_plan') = 'true', false) as included_with_plan
              from public.public_loop_catalog() as catalog
              join public.loop_titles as loop_title on loop_title.id = catalog.id
            `;
          },
        }),
    },
  },
});
