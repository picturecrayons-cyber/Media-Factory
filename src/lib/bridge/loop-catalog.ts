import { createHmac, timingSafeEqual } from "node:crypto";
import { projectVerifiedPublicMetadata } from "./title-metadata.ts";

// Signed, read-only Loop catalogue contract.
//
// Bridge is the publication authority: rows come only from
// public.public_loop_catalog(), which already joins the authorized
// publication, VALID rights grant, approved/owner-accepted licence,
// AUTHORIZED CRAYONS_LOOP destination, QC PASSED and legal APPROVED
// records and requires listed + published titles. This module adds a
// second, fail-closed layer: a timestamped HMAC over a fixed
// method/path body, a defensive published/listed filter, and an
// explicit public-field allowlist so no internal rights, revenue
// split, legal, owner or asset-location data can leak to Loop.

export const LOOP_CATALOG_MAX_SKEW_SECONDS = 60;

// A fixed request body prevents method/path confusion and makes the
// HMAC unambiguous. Loop must send exactly this value in the
// x-loop-request header and sign `${timestamp}.${body}`.
export const LOOP_CATALOG_REQUEST_BODY = JSON.stringify({
  method: "GET",
  path: "/api/loop/catalog",
});

// Public catalogue fields only. tvod_rental_price is the consumer
// rental price Loop displays; internal pricing, splits, rights,
// licence and legal fields are deliberately absent.
export const LOOP_CATALOG_FIELDS = [
  "id", "bridge_title_id", "slug", "title", "synopsis", "description",
  "content_type", "language", "year", "duration_minutes", "maturity_rating",
  "director", "producer", "cast", "genres", "credits", "original_title",
  "is_original", "original_badge", "status", "listed", "published",
  "featured", "access_tier", "tvod_rental_price", "included_with_plan",
  "exploitation_models", "poster_available",
  "backdrop_available", "trailer_available",
] as const;

export function verifyLoopCatalogRequest(
  rawBody: string,
  timestamp: string,
  signature: string,
  secret: string,
  nowMs: number = Date.now(),
): boolean {
  if (rawBody !== LOOP_CATALOG_REQUEST_BODY) return false;
  if (!/^\d{10}$/.test(timestamp) || !/^[a-f0-9]{64}$/i.test(signature) || !secret) return false;
  const requestTime = Number(timestamp);
  if (!Number.isSafeInteger(requestTime)) return false;
  // Replay window: signatures older/newer than the skew bound are stale.
  if (Math.abs(Math.floor(nowMs / 1000) - requestTime) > LOOP_CATALOG_MAX_SKEW_SECONDS) return false;
  const expected = createHmac("sha256", secret).update(timestamp + "." + rawBody).digest();
  const supplied = Buffer.from(signature, "hex");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function projectLoopCatalogRows(
  rows: ReadonlyArray<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  return rows
    .filter((row) => {
      const status = typeof row.status === "string" ? row.status.toLowerCase() : "";
      return row.published === true && row.listed === true && (status === "approved" || status === "published");
    })
    .map((row) => {
      const safe: Record<string, unknown> = {};
      for (const field of LOOP_CATALOG_FIELDS) safe[field] = row[field] ?? null;
      // Verified public metadata only. The catalogue route enriches each
      // authorized row with the canonical Bridge metadata (credits in
      // {role,name} or legacy {job,name} shape, genres, original title,
      // synopsis) plus metadata_verified, derived from PASSED QC +
      // APPROVED legal. Unverified/missing fields stay null/[]; the raw
      // enrichment fields themselves are never in the allowlist.
      const metadata = projectVerifiedPublicMetadata({
        metadataVerified: row.metadata_verified,
        description: row.description,
        longSynopsis: row.long_synopsis,
        synopsis: row.bridge_synopsis ?? row.synopsis,
        originalTitle: row.original_title,
        genres: row.genres,
        credits: row.credits,
      });
      safe.description = metadata.description;
      safe.original_title = metadata.original_title;
      safe.director = metadata.director;
      safe.producer = metadata.producer;
      safe.cast = metadata.cast;
      safe.genres = metadata.genres;
      safe.credits = metadata.credits;
      // Artwork *availability* comes from the authorized catalogue
      // projection itself: public_loop_catalog() only returns listed,
      // published titles behind the VALID rights/licence/QC/legal join,
      // and poster_available/backdrop_available there mean that
      // authorized artwork exists. Strict OCI provenance
      // (poster_verified/backdrop_verified, checked server-side in the
      // route) is a separate verification signal surfaced as
      // Verified/Unverified in the admin Publishing preview; it must
      // not hide an already-authorized public poster (e.g. Jananam,
      // whose provenance record is not yet verified) and it is never
      // faked here. No object key/path is exposed by this allowlist,
      // and media signing stays behind the authorized media route.
      safe.poster_available = row.poster_available === true;
      safe.backdrop_available = row.backdrop_available === true;
      // TVOD-only (founder decision 2026-12-26): Include in plan is
      // removed. Whatever legacy SVOD / included-with-plan metadata a
      // row carries, the catalogue output is always ₹99 TVOD rent and
      // never plan-included. A Loop plan still gates the trailer in
      // Loop; it does not unlock the full film.
      safe.access_tier = "TVOD";
      safe.tvod_rental_price = 99;
      safe.included_with_plan = false;
      safe.exploitation_models = ["TVOD"];
      return safe;
    });
}

export interface LoopCatalogDeps {
  secret: string | undefined;
  fetchRows: () => Promise<ReadonlyArray<Record<string, unknown>>>;
  nowMs?: number;
}

export async function handleLoopCatalogRequest(
  request: Request,
  deps: LoopCatalogDeps,
): Promise<Response> {
  const secret = deps.secret?.trim();
  if (!secret) {
    return Response.json(
      { error: "Loop catalogue integration is not configured" },
      { status: 503 },
    );
  }

  const timestamp = request.headers.get("x-loop-timestamp") ?? "";
  const signature = request.headers.get("x-loop-signature") ?? "";
  const rawBody = request.headers.get("x-loop-request") ?? "";
  if (!verifyLoopCatalogRequest(rawBody, timestamp, signature, secret, deps.nowMs)) {
    return Response.json({ error: "Unauthorized catalogue request" }, { status: 401 });
  }

  try {
    const titles = projectLoopCatalogRows(await deps.fetchRows());
    return Response.json(
      { success: true, count: titles.length, titles },
      { headers: { "Cache-Control": "private, no-store", Vary: "x-loop-signature" } },
    );
  } catch (error) {
    console.error("[bridge] loop catalogue fetch failed " + JSON.stringify({
      errorType: error instanceof Error ? error.name : "unknown",
      errorCode:
        error && typeof error === "object" && "code" in error
          ? String((error as { code?: unknown }).code ?? "")
          : "",
      errorMessage:
        error instanceof Error ? error.message.slice(0, 300) : "unknown",
    }));
    return Response.json(
      { error: "Authoritative Loop catalogue unavailable" },
      { status: 503 },
    );
  }
}
