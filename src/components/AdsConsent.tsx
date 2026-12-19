import { useEffect, useState } from "react";
import { adsConfigured, adsConsent, initAds, setAdsConsent, trackConversion, trackPageView } from "../lib/ads";
/** Consent banner (only when ad IDs are configured) + SPA pageviews +
 *  click conversions via data-ads-event="generate_lead" attributes. */
export default function AdsConsent() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!adsConfigured()) return;
    if (adsConsent() === "granted") initAds();
    else if (!adsConsent()) setShow(true);
    let last = location.pathname;
    const t = setInterval(() => { if (location.pathname !== last) { last = location.pathname; trackPageView(); } }, 800);
    const click = (e: MouseEvent) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>("[data-ads-event]");
      if (el?.dataset.adsEvent) trackConversion(el.dataset.adsEvent, { content_name: el.dataset.adsName || document.title });
    };
    document.addEventListener("click", click);
    return () => { clearInterval(t); document.removeEventListener("click", click); };
  }, []);
  if (!show) return null;
  const choose = (v: "granted" | "denied") => { setAdsConsent(v); setShow(false); };
  return (
    <div role="dialog" aria-label="Cookie consent" style={{ position: "fixed", left: 16, right: 16, bottom: 16, zIndex: 9999, maxWidth: 520, margin: "0 auto", background: "#111118", color: "#fff", border: "1px solid rgba(255,255,255,.18)", borderRadius: 16, padding: 16, fontSize: 14, boxShadow: "0 18px 50px rgba(0,0,0,.45)" }}>
      <p style={{ margin: "0 0 12px", lineHeight: 1.5 }}>We use cookies to measure ads and improve Crayons. Accept to help us reach the right audience — or decline and continue as normal.</p>
      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={() => choose("granted")} style={{ flex: 1, border: 0, borderRadius: 999, padding: "10px 16px", fontWeight: 700, cursor: "pointer", background: "#00a9e0", color: "#fff" }}>Accept</button>
        <button onClick={() => choose("denied")} style={{ flex: 1, borderRadius: 999, padding: "10px 16px", fontWeight: 600, cursor: "pointer", background: "transparent", color: "#fff", border: "1px solid rgba(255,255,255,.35)" }}>Decline</button>
      </div>
    </div>
  );
}
