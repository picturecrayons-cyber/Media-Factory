// Canonical public-metadata contract for Bridge titles.
//
// Bridge records credits in two shapes: the current flow writes
// { role, name } while older records (e.g. Jananam) use { job, name }.
// Every reader/writer must go through normalizeCredits so a director
// recorded under `job` is never silently dropped from a projection.
//
// "Verified" public metadata: a field is projected to Loop only when
// the caller supplies metadataVerified === true (the signed catalogue
// route derives that from the title's PASSED QC + APPROVED legal
// records, on top of the authorized-publication join in
// public.public_loop_catalog()). Missing fields project as null/[]
// rather than being invented, and unverified fields are withheld.

export type TitleCredit = { role: string; name: string };

const CANONICAL_ROLES: Record<string, string> = {
  director: "Director",
  producer: "Producer",
  cast: "Cast",
  actor: "Cast",
  actress: "Cast",
  writer: "Writer",
  screenplay: "Writer",
  music: "Music",
  composer: "Music",
  cinematographer: "Cinematographer",
  editor: "Editor",
};

function cleanText(value: unknown, max = 4000): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().slice(0, max);
  return text ? text : null;
}

/** Accept {role,name} and legacy {job,name}; trim, canonicalise, dedupe. */
export function normalizeCredits(input: unknown): TitleCredit[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: TitleCredit[] = [];
  for (const entry of input) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const rawRole = cleanText(record.role ?? record.job, 80);
    const name = cleanText(record.name, 200);
    if (!rawRole || !name) continue;
    const role = CANONICAL_ROLES[rawRole.toLowerCase()] ?? rawRole;
    const key = role.toLowerCase() + "|" + name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ role, name });
    if (out.length >= 200) break;
  }
  return out;
}

/** Accept ["Drama"] and legacy [{name:"Drama"}]; trim and dedupe. */
export function normalizeGenres(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of input) {
    const raw =
      typeof entry === "string"
        ? entry
        : (entry as Record<string, unknown> | null)?.name;
    const genre = cleanText(raw, 80);
    if (!genre || seen.has(genre.toLowerCase())) continue;
    seen.add(genre.toLowerCase());
    out.push(genre);
    if (out.length >= 20) break;
  }
  return out;
}

export function creditNames(credits: unknown, role: string): string[] {
  return normalizeCredits(credits)
    .filter((credit) => credit.role.toLowerCase() === role.toLowerCase())
    .map((credit) => credit.name);
}

export type PublicTitleMetadata = {
  description: string | null;
  original_title: string | null;
  director: string | null;
  producer: string | null;
  cast: string[];
  genres: string[];
  credits: TitleCredit[];
};

export type BridgeMetadataSource = {
  description?: unknown;
  synopsis?: unknown;
  longSynopsis?: unknown;
  originalTitle?: unknown;
  genres?: unknown;
  credits?: unknown;
  /** True only when QC/legal verification backs this metadata. */
  metadataVerified?: unknown;
};

/**
 * Project Bridge metadata for public consumers. Fail-closed: when
 * metadataVerified is not exactly true, every field is withheld
 * (null/[]) instead of exposing unverified copy or credits.
 */
export function projectVerifiedPublicMetadata(
  source: BridgeMetadataSource,
): PublicTitleMetadata {
  const empty: PublicTitleMetadata = {
    description: null,
    original_title: null,
    director: null,
    producer: null,
    cast: [],
    genres: [],
    credits: [],
  };
  if (source.metadataVerified !== true) return empty;
  const credits = normalizeCredits(source.credits);
  const directors = creditNames(credits, "Director");
  const producers = creditNames(credits, "Producer");
  return {
    description:
      cleanText(source.description) ??
      cleanText(source.longSynopsis) ??
      cleanText(source.synopsis),
    original_title: cleanText(source.originalTitle, 200),
    director: directors.length ? directors.join(", ") : null,
    producer: producers.length ? producers.join(", ") : null,
    cast: creditNames(credits, "Cast"),
    genres: normalizeGenres(source.genres),
    credits,
  };
}

export type MetadataFieldState = "verified" | "missing" | "unverified";

/** Admin preview state: present+verified, absent, or present-but-unverified. */
export function metadataFieldState(
  present: boolean,
  verified: boolean,
): MetadataFieldState {
  if (!present) return "missing";
  return verified ? "verified" : "unverified";
}

/**
 * Strict artwork provenance for public exposure / admin preview.
 * Requires OCI provider + bucket, a verified object key, a
 * verification timestamp and a SHA-256 checksum. A bare s3_key
 * (the unsafe PR #1567 shape) is Unverified and must not be signed
 * or exposed.
 */
export function hasVerifiedArtworkProvenance(
  asset:
    | {
        storage_provider?: string | null;
        storage_bucket?: string | null;
        verified_object_key?: string | null;
        storage_verified_at?: string | Date | null;
        checksum_sha256?: string | null;
        byte_size?: number | string | null;
      }
    | null
    | undefined,
): boolean {
  return Boolean(
    asset &&
      asset.storage_provider === "OCI" &&
      cleanText(asset.storage_bucket, 200) &&
      cleanText(asset.verified_object_key, 1000) &&
      asset.storage_verified_at &&
      Number.isFinite(new Date(asset.storage_verified_at).getTime()) &&
      /^[a-f0-9]{64}$/i.test(asset.checksum_sha256 ?? "") &&
      Number(asset.byte_size) > 0,
  );
}
