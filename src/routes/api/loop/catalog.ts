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
              select distinct catalog.id,
                     catalog.bridge_title_id,
                     catalog.slug,
                     catalog.title,
                     catalog.synopsis,
                     coalesce(catalog.description, nullif(trim(bridge_title.long_synopsis), '')) as description,
                     catalog.content_type,
                     catalog.language,
                     catalog.year,
                     catalog.duration_minutes,
                     catalog.maturity_rating,
                     coalesce(
                       catalog.director,
                       (
                         select credit.value->>'name'
                         from public.bridge_titles as bridge_title
                         cross join lateral jsonb_array_elements(
                           case when jsonb_typeof(bridge_title.credits) = 'array' then bridge_title.credits else '[]'::jsonb end
                         ) as credit(value)
                         where bridge_title.id = catalog.bridge_title_id
                           and lower(trim(credit.value->>'job')) = 'director'
                           and nullif(trim(credit.value->>'name'), '') is not null
                         order by credit.value->>'name'
                         limit 1
                       )
                     ) as director,
                     catalog.is_original,
                     catalog.original_badge,
                     catalog.status,
                     catalog.listed,
                     catalog.published,
                     catalog.featured,
                     catalog.access_tier,
                     catalog.tvod_rental_price,
                     coalesce(lower(loop_title.metadata->>'included_with_plan') = 'true', false) as included_with_plan,
                     catalog.poster_available,
                     catalog.backdrop_available,
                     catalog.trailer_available
              from public.public_loop_catalog() as catalog
              join public.loop_titles as loop_title on loop_title.id::text = catalog.id::text
              left join public.bridge_titles as bridge_title on bridge_title.id = catalog.bridge_title_id
            `;
          },
        }),
    },
  },
});
