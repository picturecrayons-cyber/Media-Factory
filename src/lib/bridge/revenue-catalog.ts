// Central customer-facing catalogue. Customer rates remain quote-on-enquiry
// until Finance has approved evidenced delivery costs, minimum prices and tax treatment.
// Internal legal/QC decisions are never sold or accelerated by payment.

export type RevenueAudience = "creator" | "studio" | "buyer" | "investor";

export type RevenueProduct = {
  code: string;
  name: string;
  benefit: string;
  audiences: RevenueAudience[];
  enquiryType: "MEDIA_SERVICES" | "MEDIA_STORAGE" | "BUYER_ACCESS" | "FILM_LICENSING" | "OTHER";
  priceStatus: "founder_to_confirm";
  /** Unit used when Finance scopes a quote; not a price or promise of availability. */
  quoteUnit: string;
  /** Honest workflow stages shown before a quote is accepted. */
  stages?: string[];
};

export const REVENUE_PRODUCTS: RevenueProduct[] = [
  { code: "upload_ingest", name: "Upload & ingest", benefit: "Controlled per-title ingest, file validation and checksum reporting.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm", quoteUnit: "per title / GB" },
  { code: "metadata_preparation", name: "Metadata preparation", benefit: "Prepare and validate title metadata for approved destinations.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm", quoteUnit: "per title" },
  { code: "poster_artwork", name: "Poster & artwork", benefit: "Prepare poster, backdrop, thumbnails and destination-specific artwork.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm", quoteUnit: "per asset / version" },
  { code: "cloud_storage", name: "Cloud storage", benefit: "Store approved masters and assets with defined retention.", audiences: ["creator", "studio"], enquiryType: "MEDIA_STORAGE", priceStatus: "founder_to_confirm", quoteUnit: "GB-month" },
  { code: "primary_recovery_backup", name: "Primary + Recovery backup", benefit: "Maintain separately verified Primary and Recovery copies with retention evidence.", audiences: ["creator", "studio"], enquiryType: "MEDIA_STORAGE", priceStatus: "founder_to_confirm", quoteUnit: "GB-month / copy" },
  { code: "dit_agent", name: "DIT Agent", benefit: "On-set ingest, manifest, checksum-verified copies and DIT sign-off.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm", quoteUnit: "per shoot day + approved equipment / travel" },
  { code: "video_audio_mastering", name: "Video & audio mastering", benefit: "Prepare delivery-ready video and audio masters to the agreed specification.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm", quoteUnit: "per master" },
  { code: "ott_imf_packaging", name: "OTT / IMF packaging", benefit: "Assemble destination-specific OTT, IMF or mezzanine delivery packages.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm", quoteUnit: "per destination / specification" },
  { code: "transcoding", name: "Transcoding", benefit: "Convert media to an agreed delivery format and technical specification.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm", quoteUnit: "per processing hour" },
  { code: "technical_qc", name: "Technical QC report", benefit: "Independent technical inspection of the supplied master and delivery package.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm", quoteUnit: "per master / destination" },
  { code: "technical_re_qc", name: "Technical re-QC", benefit: "Recheck corrected technical media against the original QC findings.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm", quoteUnit: "per corrected master / destination" },
  { code: "subtitles", name: "Subtitle creation & localization", benefit: "Create, translate, time and technically check subtitles.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm", quoteUnit: "per finished minute / language" },
  { code: "dubbing", name: "Dubbing coordination", benefit: "Scope and coordinate dubbing, mastering and localization QC.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm", quoteUnit: "per finished minute / language" },
  { code: "post_production", name: "Post-production", benefit: "Coordinate approved post-production stages under a scoped project.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm", quoteUnit: "per project / stage", stages: ["Request", "Scoped quote", "Edit", "DI / Colour", "Sound", "Localization", "QC", "Delivery"] },
  { code: "media_delivery", name: "Media delivery", benefit: "Deliver an authorized package to the agreed buyer or destination.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm", quoteUnit: "per destination / transfer" },
  { code: "rights_document_admin", name: "Rights document administration", benefit: "Administrative intake, indexing and status tracking of rights documents. Does not include or influence legal approval.", audiences: ["creator", "studio"], enquiryType: "OTHER", priceStatus: "founder_to_confirm", quoteUnit: "per case" },
  { code: "title_licensing", name: "Worldwide title licensing enquiry", benefit: "Title-specific licensing discussion subject to verified rights and an executed agreement. No universal commission or automatic clearance.", audiences: ["creator", "studio"], enquiryType: "FILM_LICENSING", priceStatus: "founder_to_confirm", quoteUnit: "per executed title agreement" },
  { code: "buyer_deal_room_support", name: "Buyer Deal Room support", benefit: "Defined B2B deal-room preparation and transaction support for an approved buyer and mapped title; no fee merely for account access.", audiences: ["buyer"], enquiryType: "BUYER_ACCESS", priceStatus: "founder_to_confirm", quoteUnit: "per scoped deal / service" },
  { code: "bundle_production_data", name: "Production Data bundle", benefit: "DIT + verified ingest + Primary / Recovery storage, scoped together.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm", quoteUnit: "per production / data volume" },
  { code: "bundle_ott_ready", name: "OTT Ready bundle", benefit: "Mastering + technical QC + destination packaging + authorized delivery.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm", quoteUnit: "per master / destination" },
  { code: "bundle_localization", name: "Film Localization bundle", benefit: "Subtitle and dubbing coordination with localization QC.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm", quoteUnit: "per finished minute / language" },
  { code: "bundle_film_preparation", name: "Film Preparation bundle", benefit: "Metadata + artwork + audio / subtitle preparation + technical review.", audiences: ["creator", "studio"], enquiryType: "MEDIA_SERVICES", priceStatus: "founder_to_confirm", quoteUnit: "per title / scoped assets" },
  { code: "bundle_long_term_archive", name: "Long-term Archive bundle", benefit: "Master storage + Recovery copy + agreed retention + controlled retrieval.", audiences: ["creator", "studio"], enquiryType: "MEDIA_STORAGE", priceStatus: "founder_to_confirm", quoteUnit: "GB-month / retention term" },
];

export function revenueProductsFor(audience: RevenueAudience): RevenueProduct[] {
  return REVENUE_PRODUCTS.filter((p) => p.audiences.includes(audience));
}

export function revenueProductByCode(code: string): RevenueProduct | undefined {
  return REVENUE_PRODUCTS.find((p) => p.code === code);
}
