// Central customer-facing catalogue. All media services remain quote-on-enquiry
// until Finance approves cost-backed, versioned rates and applicable tax treatment.
// Governance decisions (Legal/QC/rights clearance) and access privileges are never sold.

export type RevenueAudience = "creator" | "studio" | "buyer" | "investor";

export type RevenueProduct = {
  code: string;
  name: string;
  benefit: string;
  audiences: RevenueAudience[];
  enquiryType: "MEDIA_SERVICES" | "MEDIA_STORAGE" | "BUYER_ACCESS" | "FILM_LICENSING" | "OTHER";
  serviceCodes: string[];
  unitLabel: string;
  priceStatus: "founder_to_confirm";
  stages?: string[];
};

const MEDIA_AUDIENCES: RevenueAudience[] = ["creator", "studio"];

const PRODUCT_DEFINITIONS: Omit<RevenueProduct, "priceStatus">[] = [
  { code: "dit_ingest", name: "DIT Agent & verified ingest", benefit: "On-set camera-card ingest, manifest, checksum verification and Primary + Recovery copy sign-off.", audiences: MEDIA_AUDIENCES, enquiryType: "MEDIA_SERVICES", serviceCodes: ["INGEST_UPLOAD", "INGEST_TRANSFER", "INGEST_ASSIST"], unitLabel: "per shoot day, title and GB" },
  { code: "metadata_preparation", name: "Metadata preparation", benefit: "Prepare and validate title metadata for approved delivery destinations.", audiences: MEDIA_AUDIENCES, enquiryType: "MEDIA_SERVICES", serviceCodes: ["PREP_METADATA", "LOC_METADATA", "PKG_METADATA"], unitLabel: "per title, language and destination" },
  { code: "poster_artwork", name: "Poster & artwork", benefit: "Prepare poster, backdrop, thumbnail and destination-specific artwork assets.", audiences: MEDIA_AUDIENCES, enquiryType: "MEDIA_SERVICES", serviceCodes: ["PREP_ARTWORK", "PREP_TRAILER", "PKG_ARTWORK", "LOC_ARTWORK"], unitLabel: "per asset, version and language" },
  { code: "storage_plan", name: "Cloud storage & archive", benefit: "Managed master storage, retention, controlled retrieval and verified recovery copies.", audiences: MEDIA_AUDIENCES, enquiryType: "MEDIA_STORAGE", serviceCodes: ["STORAGE_MASTER", "STORAGE_PROXY", "STORAGE_ARTWORK", "STORAGE_SUBTITLE", "STORAGE_ARCHIVE"], unitLabel: "per GB-month, copy and transfer" },
  { code: "mastering", name: "Video & audio mastering", benefit: "Prepare professional video, audio, subtitle and mezzanine masters.", audiences: MEDIA_AUDIENCES, enquiryType: "MEDIA_SERVICES", serviceCodes: ["MASTER_VIDEO", "MASTER_AUDIO", "MASTER_SUBTITLE", "MASTER_BROADCAST"], unitLabel: "per master and revision" },
  { code: "ott_imf_packaging", name: "OTT / IMF packaging", benefit: "Create destination-ready OTT, IMF and platform delivery packages.", audiences: MEDIA_AUDIENCES, enquiryType: "MEDIA_SERVICES", serviceCodes: ["MASTER_OTT", "MASTER_IMF", "PKG_OTT", "PKG_DELIVERY", "PKG_APP", "PKG_STORE"], unitLabel: "per destination and specification" },
  { code: "transcoding", name: "Transcoding & format conversion", benefit: "Convert approved media into required technical formats.", audiences: MEDIA_AUDIENCES, enquiryType: "MEDIA_SERVICES", serviceCodes: ["MASTER_TRANSCODE"], unitLabel: "per processing hour" },
  { code: "technical_qc", name: "Technical QC & re-QC", benefit: "Technical inspection and correction re-checks with documented findings.", audiences: MEDIA_AUDIENCES, enquiryType: "MEDIA_SERVICES", serviceCodes: ["QC_VIDEO", "QC_AUDIO", "QC_SUBTITLE", "QC_METADATA", "QC_TECHNICAL", "QC_PLATFORM", "QC_DELIVERY", "QC_RECHECK"], unitLabel: "per master, destination and re-check" },
  { code: "subtitles", name: "Subtitles & captions", benefit: "Subtitle translation, timing, caption preparation and localization quality checks.", audiences: MEDIA_AUDIENCES, enquiryType: "MEDIA_SERVICES", serviceCodes: ["PREP_SUBTITLE", "PREP_CAPTION", "LOC_SUBTITLE_TRANSLATION", "LOC_SUBTITLE_TIMING", "PKG_SUBTITLE"], unitLabel: "per finished minute and language" },
  { code: "dubbing", name: "Dubbing coordination", benefit: "Coordinate dubbing, dub mastering and localization QC.", audiences: MEDIA_AUDIENCES, enquiryType: "MEDIA_SERVICES", serviceCodes: ["LOC_DUBBING", "LOC_DUB_MASTER", "LOC_DUB_QC"], unitLabel: "per finished minute and language" },
  { code: "post_production", name: "Post-production", benefit: "Scoped editing, DI/colour, sound, subtitle, QC and delivery workflow.", audiences: MEDIA_AUDIENCES, enquiryType: "MEDIA_SERVICES", serviceCodes: ["PREP_AUDIO", "PREP_CONFORMANCE"], unitLabel: "per project and stage", stages: ["Request", "Scoped quote", "Edit", "DI / Colour", "Sound", "Subtitles", "QC", "Delivery"] },
  { code: "media_delivery", name: "Media delivery & transfer", benefit: "Secure, authorized handoff to approved buyer, OTT, broadcaster or store destinations.", audiences: MEDIA_AUDIENCES, enquiryType: "MEDIA_SERVICES", serviceCodes: ["DELIVERY_BUYER", "DELIVERY_OTT", "DELIVERY_MULTI", "DELIVERY_BROADCAST", "DELIVERY_APP", "DELIVERY_STORE", "DELIVERY_HANDLING", "DELIVERY_THEATRICAL", "DELIVERY_RESEND", "DELIVERY_CORRECTION", "DELIVERY_FAILED", "DELIVERY_MONITOR", "DELIVERY_SUPPORT"], unitLabel: "per destination, transfer and revision" },
  { code: "rights_document_admin", name: "Rights document administration", benefit: "Secure document intake, indexing and case administration only; no legal opinion, rights clearance or approval is sold.", audiences: MEDIA_AUDIENCES, enquiryType: "MEDIA_SERVICES", serviceCodes: ["RIGHTS_DOCS"], unitLabel: "per administration case" },
  { code: "production_data_bundle", name: "Production Data bundle", benefit: "DIT, verified ingest and Primary + Recovery storage scoped together.", audiences: MEDIA_AUDIENCES, enquiryType: "MEDIA_SERVICES", serviceCodes: ["INGEST_UPLOAD", "INGEST_TRANSFER", "INGEST_ASSIST", "STORAGE_MASTER", "STORAGE_PROXY"], unitLabel: "per shoot day, title and GB" },
  { code: "ott_ready_bundle", name: "OTT Ready bundle", benefit: "Mastering, technical QC, destination packaging and authorized delivery.", audiences: MEDIA_AUDIENCES, enquiryType: "MEDIA_SERVICES", serviceCodes: ["MASTER_VIDEO", "MASTER_AUDIO", "MASTER_OTT", "MASTER_TRANSCODE", "QC_TECHNICAL", "QC_PLATFORM", "PKG_OTT", "PKG_DELIVERY", "DELIVERY_OTT"], unitLabel: "per master and destination" },
  { code: "localization_bundle", name: "Film Localization bundle", benefit: "Subtitle and dubbing coordination with localization quality checks.", audiences: MEDIA_AUDIENCES, enquiryType: "MEDIA_SERVICES", serviceCodes: ["LOC_SUBTITLE_TRANSLATION", "LOC_SUBTITLE_TIMING", "LOC_DUBBING", "LOC_DUB_MASTER", "LOC_DUB_QC"], unitLabel: "per finished minute and language" },
  { code: "film_preparation_bundle", name: "Film Preparation bundle", benefit: "Metadata, artwork, audio/subtitle preparation and technical review.", audiences: MEDIA_AUDIENCES, enquiryType: "MEDIA_SERVICES", serviceCodes: ["PREP_METADATA", "PREP_ARTWORK", "PREP_AUDIO", "PREP_SUBTITLE", "QC_METADATA", "QC_TECHNICAL"], unitLabel: "per title, asset and language" },
  { code: "long_term_archive_bundle", name: "Long-term Archive bundle", benefit: "Master archive, recovery copy, retention and controlled retrieval.", audiences: MEDIA_AUDIENCES, enquiryType: "MEDIA_STORAGE", serviceCodes: ["STORAGE_MASTER", "STORAGE_PROXY", "STORAGE_ARTWORK", "STORAGE_SUBTITLE", "STORAGE_SUBTITLE"], unitLabel: "per GB-month, copy and retrieval" },
];

export const REVENUE_PRODUCTS: RevenueProduct[] = PRODUCT_DEFINITIONS.map((product) => ({
  ...product,
  priceStatus: "founder_to_confirm",
}));

export function revenueProductsFor(audience: RevenueAudience): RevenueProduct[] {
  return REVENUE_PRODUCTS.filter((product) => product.audiences.includes(audience));
}

export function revenueProductByCode(code: string): RevenueProduct | undefined {
  return REVENUE_PRODUCTS.find((product) => product.code === code);
}
