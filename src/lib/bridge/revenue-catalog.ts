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
  { code: "priority_review", name: "Priority admin update", benefit: "A dated status update from the Bridge team. Payment never changes QC or Legal review priority, decision or outcome.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "quote_on_enquiry", independentReviewRequired: true },
  { code: "poster_artwork", name: "Poster & artwork help", benefit: "Vertical poster, horizontal artwork and thumbnail prepared for buyers and OTT platforms.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "quote_on_enquiry" },
  { code: "qc_report", name: "Technical QC report", benefit: "Master audio/video/subtitle check against delivery requirements, written report. A paid report does not guarantee QC approval.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "quote_on_enquiry", independentReviewRequired: true },
  { code: "subtitles", name: "Subtitles", benefit: "Subtitles created per language, timed and checked.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "quote_on_enquiry" },
  { code: "dubbing", name: "Dubbing coordination", benefit: "Language dubbing arranged and quality-checked for delivery.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "quote_on_enquiry" },
  { code: "mastering_streaming_copy", name: "Mastering & streaming copy", benefit: "Your master prepared into a streaming copy for OTT delivery — checked before release.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "quote_on_enquiry" },
  { code: "delivery_package", name: "Delivery package", benefit: "Delivery package prepared for the buyer or platform you choose. Delivery happens only after authorisation.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "quote_on_enquiry", independentReviewRequired: true },
  { code: "storage_plan", name: "Cloud storage", benefit: "Safe cloud storage for your masters and assets, with a second recovery copy kept separately. Plan sized to your library.", audiences: ["creator", "studio"], enquiryType: "MEDIA_STORAGE", priceStatus: "quote_on_enquiry" },
  { code: "dit_ingest", name: "DIT Agent — on-set ingest", benefit: "On-set camera-card ingest: every card listed, copies verified, and a second recovery copy kept separately.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "quote_on_enquiry" },
  { code: "post_production", name: "Post-production workflow", benefit: "Edit, DI/colour, sound, subtitles, QC and delivery run as one tracked pipeline — status visible after your quote is accepted.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "quote_on_enquiry", stages: ["Request", "Scoped quote", "Edit", "DI / Colour", "Sound", "Subtitles", "QC", "Delivery"] },
  { code: "featured_listing", name: "Featured listing", benefit: "Promotional placement only for titles that have passed the required ownership, rights and publication gates.", audiences: ["creator", "studio"], enquiryType: "FILM_LICENSING", priceStatus: "quote_on_enquiry", independentReviewRequired: true },
  { code: "buyer_access_plus", name: "Buyer access", benefit: "Private catalogue access and licensing enquiries after review. No access fee.", audiences: ["buyer"], enquiryType: "BUYER_ACCESS", priceStatus: "review_required" },
  { code: "investor_access", name: "Investor access", benefit: "Private investment opportunities shared with your account after review. No access fee, and no return is promised.", audiences: ["investor"], enquiryType: "OTHER", priceStatus: "review_required" },
];

export function revenueProductsFor(audience: RevenueAudience): RevenueProduct[] {
  return REVENUE_PRODUCTS.filter((p) => p.audiences.includes(audience));
}

/**
 * Customer quote catalogue only. Film submission is a separate free workflow;
 * priority status updates are not a purchasable service; featured placement is
 * promotional and only available to titles that have independently cleared
 * rights and publication gates.
 */
export function customerServiceProductsFor(audience: RevenueAudience): RevenueProduct[] {
  const excluded = new Set(["finished_film_submission", "priority_review", "featured_listing"]);
  return revenueProductsFor(audience).filter((product) => !excluded.has(product.code));
}

export function revenueProductByCode(code: string): RevenueProduct | undefined {
  return REVENUE_PRODUCTS.find((p) => p.code === code);
}
// The five customer-facing products. Every revenue service above maps to
// exactly one of these; Story / Concept is sold as its own fixed-fee
// product and is not part of the quote-on-enquiry service list.
export type CustomerProduct = {
  code: "story_concept" | "finished_film" | "media_services" | "buyers" | "investors";
  name: string;
  priceNote: string;
  benefit: string;
  serviceCodes: string[];
};

export const CUSTOMER_PRODUCTS: CustomerProduct[] = [
  { code: "story_concept", name: "Story / Concept", priceNote: "₹999 / submission", benefit: "Fixed price. One payment, one submission credit, mapped privately to buyers after review.", serviceCodes: [] },
  { code: "finished_film", name: "Finished Film", priceNote: "Free submission", benefit: "No submission fee. Independent QC, Legal and rights review, then worldwide licensing.", serviceCodes: ["finished_film_submission"] },
  { code: "media_services", name: "Media Services", priceNote: "Quote on enquiry", benefit: "Poster, QC, subtitles, dubbing, mastering, delivery, storage, DIT and post-production — scoped and quoted before you pay.", serviceCodes: ["priority_review", "featured_listing", "poster_artwork", "qc_report", "subtitles", "dubbing", "mastering_streaming_copy", "delivery_package", "storage_plan", "dit_ingest", "post_production"] },
  { code: "buyers", name: "Buyers", priceNote: "No access fee · reviewed", benefit: "Private catalogue access and licensing enquiries after account review.", serviceCodes: ["buyer_access_plus"] },
  { code: "investors", name: "Investors", priceNote: "No access fee · reviewed", benefit: "Private opportunities mapped to your account after review. No return is promised.", serviceCodes: ["investor_access"] },
];

export function customerProductForService(serviceCode: string): CustomerProduct | undefined {
  return CUSTOMER_PRODUCTS.find((p) => p.serviceCodes.includes(serviceCode));
}
