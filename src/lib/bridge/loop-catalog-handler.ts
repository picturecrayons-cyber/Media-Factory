import { verifyLoopMediaSignature } from "./loop-media-auth.ts";

export type PublicCatalogRow = {
  id: string;
  bridge_title_id: string;
  slug: string;
  title: string;
  synopsis: string | null;
  description: string | null;
  content_type: string;
  language: string;
  year: number | null;
  duration_minutes: number | null;
  maturity_rating: string | null;
  director: string | null;
  is_original: boolean;
  original_badge: string | null;
  status: string;
  listed: boolean;
  published: boolean;
  featured: boolean;
  access_tier: string;
  tvod_rental_price: number | string | null;
  included_with_plan: boolean;
  poster_available: boolean;
  backdrop_available: boolean;
  trailer_available: boolean;
  territories: string[];
  exploitation_models: string[];
  window_start: string | null;
  window_end: string | null;
};

const CATALOG_REQUEST = JSON.stringify({ operation: "public_catalog" });

function publicCatalogProjection(row: PublicCatalogRow): PublicCatalogRow {
  return {
    id: row.id,
    bridge_title_id: row.bridge_title_id,
    slug: row.slug,
    title: row.title,
    synopsis: row.synopsis,
    description: row.description,
    content_type: row.content_type,
    language: row.language,
    year: row.year,
    duration_minutes: row.duration_minutes,
    maturity_rating: row.maturity_rating,
    director: row.director,
    is_original: row.is_original,
    original_badge: row.original_badge,
    status: row.status,
    listed: row.listed,
    published: row.published,
    featured: row.featured,
    access_tier: row.access_tier,
    tvod_rental_price: row.tvod_rental_price,
    included_with_plan: row.included_with_plan,
    poster_available: row.poster_available,
    backdrop_available: row.backdrop_available,
    trailer_available: row.trailer_available,
    territories: row.territories,
    exploitation_models: row.exploitation_models,
    window_start: row.window_start,
    window_end: row.window_end,
  };
}


export async function handleLoopCatalogRequest(
  request: Request,
  dependencies: {
    secret: string | undefined;
    loadCatalog: () => Promise<PublicCatalogRow[]>;
    nowMs?: number;
  },
): Promise<Response> {
  const secret = dependencies.secret?.trim();
  if (!secret) {
    return Response.json(
      { success: false, code: "CATALOG_INTEGRATION_NOT_CONFIGURED" },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }

  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > 256) {
    return Response.json(
      { success: false, code: "UNAUTHORIZED_CATALOG_REQUEST" },
      { status: 401, headers: { "cache-control": "no-store" } },
    );
  }

  const timestamp = request.headers.get("x-bridge-timestamp") ?? "";
  const signature = request.headers.get("x-bridge-signature") ?? "";
  const rawBody = await request.text();

  if (
    rawBody.length > 256 ||
    rawBody !== CATALOG_REQUEST ||
    !verifyLoopMediaSignature(rawBody, timestamp, signature, secret, dependencies.nowMs)
  ) {
    return Response.json(
      { success: false, code: "UNAUTHORIZED_CATALOG_REQUEST" },
      { status: 401, headers: { "cache-control": "no-store" } },
    );
  }

  try {
    const titles = await dependencies.loadCatalog();
    return Response.json(
      {
        success: true,
        source: "bridge_authorized_catalog",
        count: titles.length,
        titles: titles.map(publicCatalogProjection),
      },
      { status: 200, headers: { "cache-control": "no-store" } },
    );
  } catch {
    return Response.json(
      { success: false, code: "BRIDGE_CATALOG_UNAVAILABLE" },
      { status: 503, headers: { "cache-control": "no-store" } },
    );
  }
}
