import { createFileRoute } from "@tanstack/react-router";
import { getSql } from "@/lib/db";

type PublicBridgeTitle = {
  id: string;
  slug: string;
  name: string;
  name_ml: string | null;
  synopsis: string;
  language: string;
  year: number | null;
  runtime_minutes: number | null;
  content_type: string;
  genres: unknown;
  published_at: string | Date;
};

const publicCache = {
  "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=120",
  "X-Content-Type-Options": "nosniff",
};

export const Route = createFileRoute("/api/public/titles")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const slug = url.searchParams.get("slug")?.trim() ?? "";
        const sql = await getSql();

        if (slug) {
          if (slug.length > 160 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
            return Response.json({ error: "Title Not Found" }, { status: 404 });
          }
          const rows = await sql<PublicBridgeTitle>`
            select id, slug, name, name_ml, synopsis, language, year,
                   runtime_minutes, content_type, genres, published_at
            from public.public_bridge_titles_view
            where slug = ${slug}
            limit 1
          `;
          if (!rows[0]) {
            return Response.json(
              { error: "Title Not Found" },
              { status: 404, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } },
            );
          }
          const row = rows[0];
          return Response.json({
            title: {
              ...row,
              published_at: row.published_at instanceof Date
                ? row.published_at.toISOString()
                : String(row.published_at),
            },
          }, { headers: publicCache });
        }

        const rows = await sql<PublicBridgeTitle>`
          select id, slug, name, name_ml, synopsis, language, year,
                 runtime_minutes, content_type, genres, published_at
          from public.public_bridge_titles_view
          order by published_at desc, name asc
          limit 100
        `;
        return Response.json({
          titles: rows.map((row) => ({
            ...row,
            published_at: row.published_at instanceof Date
              ? row.published_at.toISOString()
              : String(row.published_at),
          })),
        }, { headers: publicCache });
      },
    },
  },
});
