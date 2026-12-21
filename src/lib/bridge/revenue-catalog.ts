// Central revenue catalogue (Abijith, 2026-12-19): every monetizable
// dashboard action in one config. Prices are NOT final and no price or
// internal pricing guidance ships in this browser-imported module. Until
// the founder sets a price, every item is quote-on-enquiry
// and no checkout is offered (no fake payment for unpriced items).

export type RevenueAudience = "creator" | "studio" | "buyer" | "investor";

export type RevenueProduct = {
  code: string;
  name: string;
  benefit: string;
  audiences: RevenueAudience[];
  enquiryType: "MEDIA_SERVICES" | "MEDIA_STORAGE" | "BUYER_ACCESS" | "FILM_LICENSING" | "OTHER";
  priceStatus: "founder_to_confirm";
  /** Honest workflow stages shown before a quote is accepted. */
  stages?: string[];
};

export const REVENUE_PRODUCTS: RevenueProduct[] = [
  { code: "priority_review", name: "Priority review", benefit: "Your film or story jumps the review queue with a dated Super Admin decision.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm" },
  { code: "poster_artwork", name: "Poster & artwork help", benefit: "Vertical poster, horizontal artwork and thumbnail prepared for Loop and buyers.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm" },
  { code: "qc_report", name: "Technical QC report", benefit: "Master audio/video/subtitle check against delivery requirements, written report.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm" },
  { code: "subtitles", name: "Subtitles", benefit: "Subtitle creation/localisation per language, timed and checked.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm" },
  { code: "dubbing", name: "Dubbing coordination", benefit: "Language dubbing scoped, coordinated and QC-checked for delivery.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm" },
  { code: "mastering_streaming_copy", name: "Mastering & streaming copy", benefit: "Your heavy master prepared into a smooth streaming copy for Loop and OTT delivery — checked before it goes live.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm" },
  { code: "delivery_package", name: "Delivery package", benefit: "OTT/buyer delivery package prepared to destination specifications.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm" },
  { code: "storage_plan", name: "Cloud storage", benefit: "Master and asset cloud storage with verified Primary + Recovery vault copies and transfer support. Plan sized to your library.", audiences: ["creator", "studio"], enquiryType: "MEDIA_STORAGE", priceStatus: "founder_to_confirm" },
  { code: "dit_ingest", name: "DIT Agent — on-set ingest", benefit: "On-set camera-card ingest: manifest, checksum-verified Primary + Recovery copies and DIT sign-off before cards are cleared.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm" },
  { code: "post_production", name: "Post-production workflow", benefit: "Edit, DI/colour, sound, subtitles, QC and delivery run as one tracked pipeline — status visible here after your quote is accepted.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm", stages: ["Request", "Scoped quote", "Edit", "DI / Colour", "Sound", "Subtitles", "QC", "Delivery"] },
  { code: "featured_listing", name: "Featured listing", benefit: "Your title featured to approved buyers/investors and on Bridge marketing surfaces.", audiences: ["creator", "studio"], enquiryType: "FILM_LICENSING", priceStatus: "founder_to_confirm" },
  { code: "buyer_access_plus", name: "Buyer access", benefit: "Private catalogue access, mapped titles and licensing enquiry priority.", audiences: ["buyer"], enquiryType: "BUYER_ACCESS", priceStatus: "founder_to_confirm" },
  { code: "investor_access", name: "Investor access", benefit: "Private investment opportunities mapped to your account with enquiry priority.", audiences: ["investor"], enquiryType: "OTHER", priceStatus: "founder_to_confirm" },
];

export function revenueProductsFor(audience: RevenueAudience): RevenueProduct[] {
  return REVENUE_PRODUCTS.filter((p) => p.audiences.includes(audience));
}

export function revenueProductByCode(code: string): RevenueProduct | undefined {
  return REVENUE_PRODUCTS.find((p) => p.code === code);
}
