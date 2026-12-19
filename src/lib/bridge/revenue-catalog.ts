// Central revenue catalogue (Abijith, 2026-12-19): every monetizable
// dashboard action in one config. Prices are NOT final — suggested ranges
// are internal founder-to-confirm guidance and are never rendered to
// customers. Until the founder sets a price, every item is quote-on-enquiry
// and no checkout is offered (no fake payment for unpriced items).

export type RevenueAudience = "creator" | "studio" | "buyer" | "investor";

export type RevenueProduct = {
  code: string;
  name: string;
  benefit: string;
  audiences: RevenueAudience[];
  enquiryType: "MEDIA_SERVICES" | "MEDIA_STORAGE" | "BUYER_ACCESS" | "FILM_LICENSING" | "OTHER";
  // Internal only. Founder confirms the real price before any checkout.
  suggestedRangeInr: string;
  priceStatus: "founder_to_confirm";
};

export const REVENUE_PRODUCTS: RevenueProduct[] = [
  { code: "priority_review", name: "Priority review", benefit: "Your film or story jumps the review queue with a dated Super Admin decision.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", suggestedRangeInr: "499-999 per submission", priceStatus: "founder_to_confirm" },
  { code: "poster_artwork", name: "Poster & artwork help", benefit: "Vertical poster, horizontal artwork and thumbnail prepared for Loop and buyers.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", suggestedRangeInr: "2,999-7,999 per title", priceStatus: "founder_to_confirm" },
  { code: "qc_report", name: "Technical QC report", benefit: "Master audio/video/subtitle check against delivery requirements, written report.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", suggestedRangeInr: "1,999-4,999 per title", priceStatus: "founder_to_confirm" },
  { code: "subtitles", name: "Subtitles", benefit: "Subtitle creation/localisation per language, timed and checked.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", suggestedRangeInr: "150-400 per finished minute per language", priceStatus: "founder_to_confirm" },
  { code: "dubbing", name: "Dubbing coordination", benefit: "Language dubbing scoped, coordinated and QC-checked for delivery.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", suggestedRangeInr: "quote per language", priceStatus: "founder_to_confirm" },
  { code: "delivery_package", name: "Delivery package", benefit: "OTT/buyer delivery package prepared to destination specifications.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", suggestedRangeInr: "4,999-14,999 per destination", priceStatus: "founder_to_confirm" },
  { code: "storage_plan", name: "Media storage", benefit: "Master and asset storage with verified copies and transfer support.", audiences: ["creator", "studio"], enquiryType: "MEDIA_STORAGE", suggestedRangeInr: "499-1,999 per month by size", priceStatus: "founder_to_confirm" },
  { code: "dit_ingest", name: "DIT ingest & verification", benefit: "Camera-card manifests, verified copies and DIT sign-off for productions.", audiences: ["studio"], enquiryType: "MEDIA_SERVICES", suggestedRangeInr: "2,999-9,999 per production day", priceStatus: "founder_to_confirm" },
  { code: "featured_listing", name: "Featured listing", benefit: "Your title featured to approved buyers/investors and on Bridge marketing surfaces.", audiences: ["creator", "studio"], enquiryType: "FILM_LICENSING", suggestedRangeInr: "999-2,999 per month per title", priceStatus: "founder_to_confirm" },
  { code: "buyer_access_plus", name: "Buyer access", benefit: "Private catalogue access, mapped titles and licensing enquiry priority.", audiences: ["buyer"], enquiryType: "BUYER_ACCESS", suggestedRangeInr: "free approved access; paid tier founder to decide", priceStatus: "founder_to_confirm" },
  { code: "investor_access", name: "Investor access", benefit: "Private investment opportunities mapped to your account with enquiry priority.", audiences: ["investor"], enquiryType: "OTHER", suggestedRangeInr: "free approved access; paid tier founder to decide", priceStatus: "founder_to_confirm" },
];

export function revenueProductsFor(audience: RevenueAudience): RevenueProduct[] {
  return REVENUE_PRODUCTS.filter((p) => p.audiences.includes(audience));
}

export function revenueProductByCode(code: string): RevenueProduct | undefined {
  return REVENUE_PRODUCTS.find((p) => p.code === code);
}
