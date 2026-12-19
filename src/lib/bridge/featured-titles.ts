// Public homepage featured titles (marketing slider + licensing strip).
//
// TODO(super-admin): featured selection/order is code config for now. Move to a
// Super Admin control when a simple settings surface exists; do not build a CMS
// for three titles.
//
// Honesty rule: a title may only be marketed as legal/QC/rights cleared when
// its live state proves all three (VALID rights grant in window + legal case
// APPROVED + QC case PASSED). Until then the badge invites licensing
// enquiries without claiming clearance. Only public-safe fields live here —
// never owner contacts, agreement terms, or master/media links.

export type FeaturedTitleState = {
  rightsValid: boolean;
  legalApproved: boolean;
  qcPassed: boolean;
};

export type FeaturedTitle = {
  /** bridge_titles id, used only to read public-safe gate state server-side. */
  titleId: string;
  slug: string;
  title: string;
  language: string;
  year: number | null;
  runtimeMinutes: number | null;
  genre: string;
  synopsis: string;
  /** Public artwork under /public, or null when no public poster exists yet. */
  posterPath: string | null;
  backdropPath: string | null;
};

export const FEATURED_TITLES: FeaturedTitle[] = [
  {
    titleId: "cb8c141dc72d727a53a4f35d8851e100",
    slug: "jananam-1947-pranayam-thudarunnu",
    title: "Jananam 1947 Pranayam Thudarunnu",
    language: "Malayalam",
    year: 2024,
    runtimeMinutes: 115,
    genre: "Drama",
    synopsis:
      "A poignant Malayalam drama tracing love, aging, dignity, and companionship late in life.",
    posterPath: "/posters/jananam.jpg",
    backdropPath: "/backdrops/jananam.jpg",
  },
  {
    titleId: "f15e0a5385aaf8365f6ad730de747da0",
    slug: "pranayam-1947",
    title: "Pranayam 1947",
    language: "Telugu",
    year: null,
    runtimeMinutes: null,
    genre: "Drama",
    synopsis:
      "A Telugu feature presented for licensing discussions with OTT, broadcast and distribution buyers.",
    posterPath: "/posters/pranayam-1947.jpg",
    backdropPath: null,
  },
  {
    titleId: "858f0ec5a11bc9acd2e9c20266541a3a",
    slug: "malayalakkara-residency",
    title: "Malayalakkara Residency",
    language: "Malayalam",
    year: 2014,
    runtimeMinutes: 129,
    genre: "Comedy",
    synopsis:
      "A Malayalam comedy ensemble centred on a group of people who set out on an adventurous holiday.",
    // No public poster asset in the repo yet — designed placeholder renders
    // until the verified poster is published to /public/posters.
    posterPath: null,
    backdropPath: null,
  },
];

export const UNKNOWN_FEATURED_STATE: FeaturedTitleState = {
  rightsValid: false,
  legalApproved: false,
  qcPassed: false,
};

export type FeaturedBadge = {
  cleared: boolean;
  label: string;
  detail: string;
};

export function featuredTitleBadge(state: FeaturedTitleState): FeaturedBadge {
  if (state.rightsValid && state.legalApproved && state.qcPassed) {
    return {
      cleared: true,
      label: "Rights, legal & QC cleared",
      detail: "Cleared title — available for licensing discussions.",
    };
  }
  return {
    cleared: false,
    label: "Licensing enquiries open",
    detail:
      "Available for licensing discussions. Availability and terms are confirmed during enquiry.",
  };
}

export function featuredTitleMeta(title: FeaturedTitle): string {
  return [
    title.language,
    title.year ? String(title.year) : null,
    title.runtimeMinutes ? `${title.runtimeMinutes} min` : null,
    title.genre,
  ]
    .filter(Boolean)
    .join(" · ");
}
