// Central customer-facing revenue catalogue. Public prices are resolved
// from the server-controlled commercial rate engine. Never place costs,
// margins, vendor rates or tax assumptions in this browser-imported module.

export type RevenueAudience = "creator" | "studio" | "buyer" | "investor";

export type RevenueProduct = {
  code: string;
  name: string;
  benefit: string;
  audiences: RevenueAudience[];
  enquiryType: "MEDIA_SERVICES" | "MEDIA_STORAGE" | "BUYER_ACCESS" | "FILM_LICENSING" | "OTHER";
  priceStatus: "server_rate" | "quote_on_enquiry" | "review_required" | "free_submission";
  /** Service codes are canonical rows in bridge_service_catalog / bridge_service_rates. */
  serviceCodes?: string[];
  /** True only for products that are explicitly free to submit. */
  freeSubmission?: boolean;
  /** Honest workflow stages shown before a quote is accepted. */
  stages?: string[];
  /** This offer never bypasses independent legal, QC, rights or publication gates. */
  independentReviewRequired?: boolean;
};

export const REVENUE_PRODUCTS: RevenueProduct[] = [
  {
    code: "finished_film_submission",
    name: "Finished Film submission",
    benefit: "Submit a finished film for independent review. Submission has no fee; QC, Legal, rights and publication decisions remain separate.",
    audiences: ["creator", "studio"],
    enquiryType: "FILM_LICENSING",
    priceStatus: "free_submission",
    freeSubmission: true,
    independentReviewRequired: true,
  },
  {
    code: "priority_review",
    name: "Priority administrative handling",
    benefit: "A dated administrative status update only. Payment never changes QC or Legal review priority, decision or outcome.",
    audiences: ["creator", "studio"],
    enquiryType: "MEDIA_SERVICES",
    priceStatus: "quote_on_enquiry",
    serviceCodes: ["PRIORITY_ADMIN_UPDATE"],
    independentReviewRequired: true,
  },
  {
    code: "upload_ingest",
    name: "Upload, ingest & checksum verification",
    benefit: "Media ingest, manifest preparation and checksum verification. Charged by the measured unit shown in the quote.",
    audiences: ["creator", "studio"],
    enquiryType: "MEDIA_SERVICES",
    priceStatus: "quote_on_enquiry",
    serviceCodes: ["INGEST_UPLOAD", "INGEST_TRANSFER"],
  },
  {
    code: "metadata_preparation",
    name: "Metadata preparation",
    benefit: "Title metadata preparation and normalization for the approved catalogue and delivery workflow.",
    audiences: ["creator", "studio"],
    enquiryType: "MEDIA_SERVICES",
    priceStatus: "quote_on_enquiry",
    serviceCodes: ["PREP_METADATA"],
  },
  {
    code: "poster_artwork",
    name: "Poster & artwork help",
    benefit: "Vertical poster, horizontal artwork and thumbnail prepared for Loop and authorized buyers.",
    audiences: ["creator", "studio"],
    enquiryType: "MEDIA_SERVICES",
    priceStatus: "quote_on_enquiry",
    serviceCodes: ["PREP_ARTWORK"],
  },
  {
    code: "qc_report",
    name: "Technical QC report",
    benefit: "Master audio/video/subtitle check against delivery requirements, with a written report. A paid report does not guarantee QC approval.",
    audiences: ["creator", "studio"],
    enquiryType: "MEDIA_SERVICES",
    priceStatus: "quote_on_enquiry",
    serviceCodes: ["QC_TECHNICAL", "QC_RECHECK"],
    independentReviewRequired: true,
  },
  {
    code: "subtitles",
    name: "Subtitle translation & timing",
    benefit: "Subtitle creation, translation and timing, priced by finished minute and language.",
    audiences: ["creator", "studio"],
    enquiryType: "MEDIA_SERVICES",
    priceStatus: "quote_on_enquiry",
    serviceCodes: ["LOC_SUBTITLE_TRANSLATION"],
  },
  {
    code: "localization_qc",
    name: "Subtitle & localization QC",
    benefit: "Language, timing and localization quality checks. This does not replace title QC or Legal approval.",
    audiences: ["creator", "studio"],
    enquiryType: "MEDIA_SERVICES",
    priceStatus: "quote_on_enquiry",
    serviceCodes: ["QC_SUBTITLE", "LOC_DUB_QC"],
    independentReviewRequired: true,
  },
  {
    code: "dubbing",
    name: "Dubbing coordination",
    benefit: "Language dubbing scoped, coordinated and QC-checked for delivery. Cast, recording and language costs are confirmed in the quote.",
    audiences: ["creator", "studio"],
    enquiryType: "MEDIA_SERVICES",
    priceStatus: "quote_on_enquiry",
    serviceCodes: ["LOC_DUBBING"],
  },
  {
    code: "mastering_streaming_copy",
    name: "Video & audio mastering",
    benefit: "Video master, audio master and destination-ready transcoding, quoted as separate deliverables.",
    audiences: ["creator", "studio"],
    enquiryType: "MEDIA_SERVICES",
    priceStatus: "quote_on_enquiry",
    serviceCodes: ["MASTER_VIDEO", "MASTER_AUDIO", "MASTER_TRANSCODE"],
  },
  {
    code: "transcoding",
    name: "Transcoding",
    benefit: "Media transcoding by processing hour or agreed workload, separate from mastering and packaging.",
    audiences: ["creator", "studio"],
    enquiryType: "MEDIA_SERVICES",
    priceStatus: "quote_on_enquiry",
    serviceCodes: ["MASTER_TRANSCODE"],
  },
  {
    code: "delivery_package",
    name: "OTT, app & store packaging",
    benefit: "Destination-specific OTT, app and store packaging. The selected destination and technical specification determine the quote.",
    audiences: ["creator", "studio"],
    enquiryType: "MEDIA_SERVICES",
    priceStatus: "quote_on_enquiry",
    serviceCodes: ["PKG_OTT", "PKG_APP", "PKG_STORE"],
    independentReviewRequired: true,
  },
  {
    code: "imf_packaging",
    name: "OTT / IMF packaging",
    benefit: "IMF-specific mastering and packaging for the named destination and its acceptance specification.",
    audiences: ["creator", "studio"],
    enquiryType: "MEDIA_SERVICES",
    priceStatus: "quote_on_enquiry",
    serviceCodes: ["MASTER_IMF", "PKG_OTT"],
  },
  {
    code: "media_delivery",
    name: "Media delivery & transfer",
    benefit: "Authorized buyer, OTT, app, broadcaster, theatrical or store delivery. Transfer charges are itemized separately.",
    audiences: ["creator", "studio"],
    enquiryType: "MEDIA_SERVICES",
    priceStatus: "quote_on_enquiry",
    serviceCodes: ["DELIVERY_OTT", "DELIVERY_APP", "DELIVERY_BUYER", "DELIVERY_BROADCAST", "DELIVERY_THEATRICAL", "DELIVERY_STORE", "STORAGE_SUBTITLE"],
    independentReviewRequired: true,
  },
  {
    code: "storage_plan",
    name: "Primary & Recovery cloud storage",
    benefit: "Primary Vault and separately verified Recovery Vault copies, billed by GB-month and retention. Transfer and retrieval are separate line items.",
    audiences: ["creator", "studio"],
    enquiryType: "MEDIA_STORAGE",
    priceStatus: "quote_on_enquiry",
    serviceCodes: ["STORAGE_MASTER", "STORAGE_PROXY", "STORAGE_RETRIEVAL", "STORAGE_SUBTITLE"],
  },
  {
    code: "dit_ingest",
    name: "DIT Agent — on-set ingest",
    benefit: "On-set camera-card ingest with manifest, checksum verification and separate Primary/Recovery verification. Crew and equipment are scoped per shoot day.",
    audiences: ["creator", "studio"],
    enquiryType: "MEDIA_SERVICES",
    priceStatus: "quote_on_enquiry",
    serviceCodes: ["DIT_INGEST_DAY", "INGEST_UPLOAD", "STORAGE_MASTER", "STORAGE_PROXY"],
  },
  {
    code: "post_production",
    name: "Post-production workflow",
    benefit: "Edit, DI/colour, sound, subtitles, QC and delivery run as one tracked pipeline — milestone quotation before work starts.",
    audiences: ["creator", "studio"],
    enquiryType: "MEDIA_SERVICES",
    priceStatus: "quote_on_enquiry",
    serviceCodes: ["POST_PRODUCTION_PROJECT"],
    stages: ["Request", "Scoped quote", "Edit", "DI / Colour", "Sound", "Subtitles", "QC", "Delivery"],
  },
  {
    code: "rights_document_admin",
    name: "Rights document administration",
    benefit: "Document collection, indexing and case coordination only. This is not legal advice, rights verification or legal/QC approval.",
    audiences: ["creator", "studio"],
    enquiryType: "MEDIA_SERVICES",
    priceStatus: "quote_on_enquiry",
    serviceCodes: ["RIGHTS_DOC_ADMIN"],
    independentReviewRequired: true,
  },
  {
    code: "featured_listing",
    name: "Featured listing",
    benefit: "Promotional placement only for titles that have passed ownership, rights and publication gates. Payment never grants clearance or publication.",
    audiences: ["creator", "studio"],
    enquiryType: "FILM_LICENSING",
    priceStatus: "quote_on_enquiry",
    serviceCodes: ["FEATURED_LISTING"],
    independentReviewRequired: true,
  },
  {
    code: "title_licensing",
    name: "Title licensing agreement",
    benefit: "Territory, language, media, window, exclusivity and fee are negotiated per title and recorded in the executed agreement. No universal commission is hard-coded.",
    audiences: ["creator", "studio", "buyer"],
    enquiryType: "FILM_LICENSING",
    priceStatus: "quote_on_enquiry",
    independentReviewRequired: true,
  },
  {
    code: "buyer_access_plus",
    name: "Buyer access",
    benefit: "Private catalogue access, mapped titles and licensing enquiries after account and access review. No arbitrary access fee is charged.",
    audiences: ["buyer"],
    enquiryType: "BUYER_ACCESS",
    priceStatus: "review_required",
  },
  {
    code: "investor_access",
    name: "Investor access",
    benefit: "Private investment opportunities mapped to your account after review. No access fee or investment return is promised by this listing.",
    audiences: ["investor"],
    enquiryType: "OTHER",
    priceStatus: "review_required",
  },
];

export function revenueProductsFor(audience: RevenueAudience): RevenueProduct[] {
  return REVENUE_PRODUCTS.filter((p) => p.audiences.includes(audience));
}

export function revenueProductByCode(code: string): RevenueProduct | undefined {
  return REVENUE_PRODUCTS.find((p) => p.code === code);
}
