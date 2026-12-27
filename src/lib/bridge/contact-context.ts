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
  production: { category: "STUDIO", enquiryType: "MEDIA_SERVICES", label: "Production & development", message: "Production enquiry: please discuss project development, production planning, coordination, on-set DIT, post-production and delivery. Project scope and dates to confirm." },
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
  if (audience === "investor") {
    return { category: "OTHER", enquiryType: "OTHER", label: "Investor access", message: "Investor access request: we would like reviewed access to private film investment opportunities mapped by Bridge (investment focus and ticket size to confirm)." };
  }
  return undefined;
}
