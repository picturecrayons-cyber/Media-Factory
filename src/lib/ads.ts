// Google Ads / GA4 / Meta Pixel — env-gated, consent-first.
// No IDs in code: set VITE_GOOGLE_ADS_ID (AW-…), VITE_GA4_ID (G-…),
// VITE_META_PIXEL_ID, and conversion labels VITE_GOOGLE_ADS_LABEL_<EVENT>.
// Scripts load ONLY after the visitor accepts the consent banner.
type AdsWindow = Window & { dataLayer?: unknown[]; gtag?: (...a: unknown[]) => void; fbq?: (...a: unknown[]) => void };
const env = (import.meta as unknown as { env: Record<string, string | undefined> }).env;
export const ADS = {
  googleAdsId: env.VITE_GOOGLE_ADS_ID || "",
  ga4Id: env.VITE_GA4_ID || "",
  metaPixelId: env.VITE_META_PIXEL_ID || "",
};
export const adsConfigured = () => Boolean(ADS.googleAdsId || ADS.ga4Id || ADS.metaPixelId);
const KEY = "crayons-ads-consent";
export const adsConsent = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
export const setAdsConsent = (v: "granted" | "denied") => { try { localStorage.setItem(KEY, v); } catch { /* private mode */ } if (v === "granted") initAds(); };
let started = false;
function script(src: string) { const s = document.createElement("script"); s.async = true; s.src = src; document.head.appendChild(s); }
export function initAds() {
  if (started || typeof window === "undefined" || adsConsent() !== "granted" || !adsConfigured()) return;
  started = true;
  const w = window as AdsWindow;
  const googleId = ADS.googleAdsId || ADS.ga4Id;
  if (googleId) {
    w.dataLayer = w.dataLayer || [];
    w.gtag = function () { w.dataLayer!.push(arguments); } as NonNullable<AdsWindow["gtag"]>;
    w.gtag("consent", "default", { ad_storage: "granted", analytics_storage: "granted", ad_user_data: "granted", ad_personalization: "granted" });
    w.gtag("js", new Date());
    if (ADS.googleAdsId) w.gtag("config", ADS.googleAdsId);
    if (ADS.ga4Id) w.gtag("config", ADS.ga4Id);
    script(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(googleId)}`);
  }
  if (ADS.metaPixelId) {
    type Fbq = ((...a: unknown[]) => void) & { queue: unknown[]; callMethod?: (...a: unknown[]) => void; loaded?: boolean; version?: string };
    const fbq = ((...a: unknown[]) => { if (fbq.callMethod) fbq.callMethod(...a); else fbq.queue.push(a); }) as Fbq;
    fbq.queue = []; fbq.loaded = true; fbq.version = "2.0"; w.fbq = fbq;
    script("https://connect.facebook.net/en_US/fbevents.js");
    w.fbq("init", ADS.metaPixelId);
    w.fbq("track", "PageView");
  }
  // Initial PageView comes from gtag config + fbq track above; trackPageView is SPA-only.
}
export function trackPageView() {
  if (adsConsent() !== "granted") return;
  const w = window as AdsWindow;
  w.gtag?.("event", "page_view", { page_path: location.pathname + location.search });
  if (started) w.fbq?.("track", "PageView");
}
const META_EVENT: Record<string, string> = { generate_lead: "Lead", sign_up: "CompleteRegistration", purchase: "Purchase", begin_checkout: "InitiateCheckout", view_item: "ViewContent", contact: "Contact" };
/** Fire a conversion. No-op until consent granted + IDs configured. */
export function trackConversion(event: string, params: Record<string, unknown> = {}) {
  if (typeof window === "undefined" || adsConsent() !== "granted") return;
  const w = window as AdsWindow;
  w.gtag?.("event", event, params);
  const label = env[`VITE_GOOGLE_ADS_LABEL_${event.toUpperCase()}`];
  if (ADS.googleAdsId && label) w.gtag?.("event", "conversion", { send_to: `${ADS.googleAdsId}/${label}`, value: params.value, currency: params.currency || "INR", transaction_id: params.transaction_id });
  const meta = META_EVENT[event];
  if (meta) w.fbq?.("track", meta, { value: params.value, currency: params.currency || "INR", content_name: params.content_name });
}
