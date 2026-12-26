// Central customer-facing revenue catalogue. Final public prices are
// resolved from the server-controlled commercial rate engine; never hardcode
// internal costs or margins in this browser-imported module.

export type RevenueAudience = "creator" | "studio" | "buyer" | "investor";

export type RevenueProduct = {
  code: string;
  name: string;
  benefit: string;
  audiences: RevenueAudience[];
  enquiryType: "MEDIA_SERVICES" | "MEDIA_STORAGE" | "BUYER_ACCESS" | "FILM_LICENSING" | "OTHER";
  priceStatus: "server_rate" | "quote_on_enquiry" | "review_required" | "free_submission";
  /** True only for products that are explicitly free to submit. */
  freeSubmission?: boolean;
  /** Honest workflow stages shown before a quote is accepted. */
  stages?: string[];
  /** This offer never bypasses independent legal or QC gates. */
  independentReviewRequired?: boolean;
};

export const REVENUE_PRODUCTS: RevenueProduct[] = [
  { code: "finished_film_submission", name: "Finished Film submission", benefit: "Submit a finished film for independent review. Submission has no fee; QC, Legal, rights and publication decisions remain separate.", audiences: ["creator", "studio"], enquiryType: "FILM_LICENSING", priceStatus: "free_submission", freeSubmission: true, independentReviewRequired: true },
  { code: "priority_review", name: "Priority administrative handling", benefit: "A dated administrative status update. Payment never changes QC or Legal review priority, decision or outcome.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "quote_on_enquiry", independentReviewRequired: true },
  { code: "poster_artwork", name: "Poster & artwork help", benefit: "Vertical poster, horizontal artwork and thumbnail prepared for buyers and OTT platforms.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "quote_on_enquiry" },
  { code: "qc_report", name: "Technical QC report", benefit: "Master audio/video/subtitle check against delivery requirements, written report. A paid report does not guarantee QC approval.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "quote_on_enquiry", independentReviewRequired: true },
  { code: "subtitles", name: "Subtitles", benefit: "Subtitle creation/localisation per language, timed and checked.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "quote_on_enquiry" },
  { code: "dubbing", name: "Dubbing coordination", benefit: "Language dubbing scoped, coordinated and QC-checked for delivery.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "quote_on_enquiry" },
  { code: "mastering_streaming_copy", name: "Mastering & streaming copy", benefit: "Your master prepared into a streaming copy for OTT delivery — checked before release.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "quote_on_enquiry" },
  { code: "delivery_package", name: "Delivery package", benefit: "OTT/buyer delivery package prepared to destination specifications. Delivery remains gated by authorization.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "quote_on_enquiry", independentReviewRequired: true },
  { code: "storage_plan", name: "Cloud storage", benefit: "Master and asset cloud storage with separately verified Primary and Recovery copies. Plan sized to your library.", audiences: ["creator", "studio"], enquiryType: "MEDIA_STORAGE", priceStatus: "quote_on_enquiry" },
  { code: "dit_ingest", name: "DIT Agent — on-set ingest", benefit: "On-set camera-card ingest with manifest, checksum verification and separate Primary/Recovery verification.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "quote_on_enquiry" },
  { code: "post_production", name: "Post-production workflow", benefit: "Edit, DI/colour, sound, subtitles, QC and delivery run as one tracked pipeline — status visible after your quote is accepted.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "quote_on_enquiry", stages: ["Request", "Scoped quote", "Edit", "DI / Colour", "Sound", "Subtitles", "QC", "Delivery"] },
  { code: "featured_listing", name: "Featured listing", benefit: "Promotional placement only for titles that have passed the required ownership, rights and publication gates.", audiences: ["creator", "studio"], enquiryType: "FILM_LICENSING", priceStatus: "quote_on_enquiry", independentReviewRequired: true },
  { code: "buyer_access_plus", name: "Buyer access", benefit: "Private catalogue access, mapped titles and licensing enquiries after account and access review. No access fee is charged by this listing.", audiences: ["buyer"], enquiryType: "BUYER_ACCESS", priceStatus: "review_required" },
  { code: "investor_access", name: "Investor access", benefit: "Private investment opportunities mapped to your account after review. No access fee or investment return is promised by this listing.", audiences: ["investor"], enquiryType: "OTHER", priceStatus: "review_required" },
];

export function revenueProductsFor(audience: RevenueAudience): RevenueProduct[] {
  return REVENUE_PRODUCTS.filter((p) => p.audiences.includes(audience));
}

export function revenueProductByCode(code: string): RevenueProduct | undefined {
  return REVENUE_PRODUCTS.find((p) => p.code === code);
}
