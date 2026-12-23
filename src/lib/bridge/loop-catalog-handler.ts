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
};

const CATALOG_REQUEST = JSON.stringify({ operation: "public_catalog" });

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
        titles,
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
