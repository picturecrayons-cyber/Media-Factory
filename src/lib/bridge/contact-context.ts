// Public CTA context (combined Bridge+Loop audit, 2026-12-20): a visitor who
// clicks Request quote / Buyer access / Investor access / a film licensing
// enquiry lands on /contact with the enquiry already scoped — never a blank
// generic form. Pure + testable; unknown values fail closed to no prefill.
import { revenueProductByCode } from "./revenue-catalog.ts";

export type ContactCategory = "PRODUCER" | "STUDIO" | "BUYER" | "DISTRIBUTOR" | "OTHER";
export type ContactEnquiryType =
  | "FILM_SUBMISSION" | "BUYER_ACCESS" | "FILM_LICENSING" | "MEDIA_SERVICES"
  | "MEDIA_STORAGE" | "DISTRIBUTION_PARTNERSHIP" | "OTHER";

export type ContactContext = {
  category: ContactCategory;
  enquiryType: ContactEnquiryType;
  message: string;
  label: string;
};

const FLAGSHIP: Record<string, ContactContext> = {
  "cloud-storage": { category: "PRODUCER", enquiryType: "MEDIA_STORAGE", label: "Cloud storage", message: "Cloud storage quote request: please scope a storage plan for our masters/assets (library size, retention, transfer needs to confirm)." },
  "dit-agent": { category: "PRODUCER", enquiryType: "MEDIA_SERVICES", label: "DIT Agent", message: "DIT Agent quote request: on-set camera-card ingest with checksum-verified backup and DIT sign-off (shoot dates, cameras/cards per day to confirm)." },
  mastering: { category: "PRODUCER", enquiryType: "MEDIA_SERVICES", label: "Mastering & streaming copy", message: "Mastering & streaming copy quote request: please scope preparing our master into a smooth streaming copy for Loop/OTT (runtime, master format/size, delivery destinations to confirm)." },
  "post-production": { category: "PRODUCER", enquiryType: "MEDIA_SERVICES", label: "Post-production workflow", message: "Post-production workflow quote request: edit, DI/colour, sound, subtitles, QC and delivery pipeline (runtime, stages needed, delivery destinations to confirm)." },
  "equipment-rentals": { category: "STUDIO", enquiryType: "MEDIA_SERVICES", label: "Production Equipment Rentals", message: "Production equipment rental enquiry: please confirm camera, lens, lighting, grip or accessory requirements, dates, location and availability. No booking is confirmed until a written quotation is accepted." },
  "dit-on-set": { category: "PRODUCER", enquiryType: "MEDIA_SERVICES", label: "DIT & On-set Services", message: "DIT and on-set services enquiry: please scope DIT support, camera-card ingest, checksum verification and backup requirements (shoot dates, location, camera/card count and data volume to confirm)." },
  "qc-delivery": { category: "PRODUCER", enquiryType: "MEDIA_SERVICES", label: "QC & Delivery", message: "QC and delivery enquiry: please scope technical QC, artwork, mastering checks or authorised OTT delivery. Payment does not influence QC, Legal, rights or publication decisions." },
  "production-support": { category: "STUDIO", enquiryType: "MEDIA_SERVICES", label: "Production Management & Budgeting Support", message: "Production management and budgeting support enquiry: please discuss the project scope, schedule, locations, team and budgeting requirements. Any funding or investor introduction is a separate enquiry and no funding or returns are guaranteed." },
};

function clean(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = [...value].map((ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? " " : ch)).join("").replace(/\s+/g, " ").trim().slice(0, max);
  return text || undefined;
}

export function resolveContactContext(search: Record<string, unknown>): ContactContext | undefined {
  const service = clean(search.service, 40);
  if (service && FLAGSHIP[service]) return FLAGSHIP[service];

  const productCode = clean(search.product, 60);
  const product = productCode ? revenueProductByCode(productCode) : undefined;
  if (product) {
    const category: ContactCategory = product.audiences.includes("buyer")
      ? "BUYER"
      : product.audiences.includes("investor")
        ? "OTHER"
        : "PRODUCER";
    const message =
      product.priceStatus === "review_required"
        ? `${product.name} access request: ${product.benefit} Please review our account for access (company, platform/territories and focus to confirm).`
        : product.priceStatus === "free_submission"
          ? `${product.name}: ${product.benefit} Please share the submission requirements and next steps (title details to confirm).`
          : `${product.name} quote request: ${product.benefit} Please scope it and reply with price and next steps (project details to confirm).`;
    return { category, enquiryType: product.enquiryType, label: product.name, message };
  }

  const film = clean(search.film, 120);
  if (film) {
    return {
      category: "BUYER",
      enquiryType: "FILM_LICENSING",
      label: `Licensing — ${film}`,
      message: `Licensing enquiry for "${film}": please share available rights, territory, window and terms for our platform (territory and window to confirm).`,
    };
  }

  const audience = clean(search.audience, 20);
  if (audience === "buyer") {
    return { category: "BUYER", enquiryType: "BUYER_ACCESS", label: "Buyer access", message: "Buyer access request: we acquire films for our platform and would like reviewed access to the private Bridge catalogue (platform, territories and genres to confirm)." };
  }
  if (audience === "studio") {
    return { category: "STUDIO", enquiryType: "OTHER", label: "Studio workspace", message: "Studio workspace enquiry: we are a production studio and would like to bring our catalogue and delivery workflow to Crayons Bridge (studio details, catalogue size and current projects to confirm)." };
  }
  if (audience === "investor") {
    return { category: "OTHER", enquiryType: "OTHER", label: "Investor access", message: "Investor access request: we would like reviewed access to private film investment opportunities mapped by Bridge (investment focus and ticket size to confirm)." };
  }
  // Revenue partner channels (2026-12-27): referral, sponsor and territory
  // leads reuse the existing business-enquiry queue. No commission rate,
  // sponsor price or earnings are promised here — terms are confirmed in
  // writing before any referral or partnership is accepted.
  if (audience === "partner") {
    return { category: "OTHER", enquiryType: "DISTRIBUTION_PARTNERSHIP", label: "Referral partner", message: "Referral partner enquiry: I can introduce film owners, creators or buyers to Crayons Bridge (who I can introduce and my relationship to them to confirm). Please confirm referral terms in writing before I make any introduction. I understand a referral does not guarantee acceptance, licensing or earnings, and QC, Legal and rights review still apply." };
  }
  if (audience === "sponsor") {
    return { category: "OTHER", enquiryType: "OTHER", label: "Brand / sponsor partnership", message: "Brand / sponsor partnership enquiry: we are interested in sponsoring a Bridge / Loop release or programme (brand, category, budget range and timing to confirm). Please share scoped options and confirm terms in writing. I understand sponsorship does not buy QC, Legal, rights or publication approval." };
  }
  if (audience === "territory") {
    return { category: "DISTRIBUTOR", enquiryType: "DISTRIBUTION_PARTNERSHIP", label: "Festival / market / territory partner", message: "Festival, market and territory partner enquiry: we represent titles or buyers for licensing in our territories (territories, platforms, festival/market presence and current slate to confirm). Please confirm representation and licensing terms in writing before any title is offered." };
  }
  return undefined;
}
