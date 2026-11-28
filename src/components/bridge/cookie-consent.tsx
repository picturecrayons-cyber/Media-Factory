import { useEffect, useState } from "react";
import { Analytics } from "@vercel/analytics/react";

type Consent = { essential: true; analytics: boolean; savedAt: string };
const STORAGE_KEY = "crayons-bridge-cookie-consent-v1";

function readConsent(): Consent | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<Consent>;
    if (value.essential !== true || typeof value.analytics !== "boolean") return null;
    return { essential: true, analytics: value.analytics, savedAt: String(value.savedAt || "") };
  } catch {
    return null;
  }
}

export function CookieConsent() {
  const [consent, setConsent] = useState<Consent | null>(null);
  const [ready, setReady] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  const [analyticsChoice, setAnalyticsChoice] = useState(false);

  useEffect(() => {
    const saved = readConsent();
    setConsent(saved);
    setAnalyticsChoice(saved?.analytics ?? false);
    setReady(true);
  }, []);

  function save(analytics: boolean) {
    const next: Consent = { essential: true, analytics, savedAt: new Date().toISOString() };
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // The preference applies for this page view even if browser storage is unavailable.
    }
    setConsent(next);
    setAnalyticsChoice(analytics);
    setCustomizing(false);
  }

  return (
    <>
      {ready && consent?.analytics ? <Analytics /> : null}
      <div className="fixed bottom-3 right-3 z-[90]">
        <button
          type="button"
          onClick={() => setCustomizing(true)}
          className="rounded-full border border-line bg-surface px-3 py-2 text-xs font-medium text-muted shadow-lg hover:text-fg"
          aria-label="Open cookie preferences"
        >
          Cookie preferences
        </button>
      </div>

      {ready && !consent ? (
        <section role="dialog" aria-label="Cookie consent" aria-modal="false" className="fixed inset-x-3 bottom-16 z-[100] mx-auto max-w-3xl rounded-2xl border border-line bg-surface p-5 shadow-2xl sm:p-6">
          <h2 className="text-base font-semibold">We value your privacy</h2>
          <p className="mt-2 text-sm leading-6 text-muted">
            Essential storage keeps sign-in and security features working. Optional analytics helps us understand site usage. You can change this choice at any time from Cookie preferences.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={() => setCustomizing(true)} className="rounded-full border border-line px-4 py-2 text-sm font-medium">Customize</button>
            <button type="button" onClick={() => save(false)} className="rounded-full border border-line px-4 py-2 text-sm font-medium">Reject optional</button>
            <button type="button" onClick={() => save(true)} className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-[#041018]">Accept all</button>
          </div>
          <p className="mt-3 text-xs text-muted">Read our <a className="underline underline-offset-4" href="/privacy">Privacy Policy</a> and <a className="underline underline-offset-4" href="/terms">Terms</a>.</p>
        </section>
      ) : null}

      {customizing ? (
        <div className="fixed inset-0 z-[110] grid place-items-center bg-black/65 p-4">
          <section role="dialog" aria-modal="true" aria-labelledby="cookie-preferences-title" className="w-full max-w-lg rounded-2xl border border-line bg-surface p-6 shadow-2xl">
            <h2 id="cookie-preferences-title" className="text-lg font-semibold">Cookie preferences</h2>
            <p className="mt-2 text-sm leading-6 text-muted">Choose which optional technologies Bridge may use. Essential storage is always active because it is required for security and sign-in.</p>
            <div className="mt-5 space-y-4">
              <div className="flex items-start justify-between gap-4 border-b border-line pb-4">
                <div><p className="text-sm font-semibold">Essential</p><p className="mt-1 text-xs text-muted">Authentication, security and session continuity.</p></div>
                <span className="text-xs font-semibold text-muted">Always on</span>
              </div>
              <label className="flex items-start justify-between gap-4">
                <span><span className="block text-sm font-semibold">Analytics</span><span className="mt-1 block text-xs text-muted">Aggregated site usage measurement through Vercel Analytics.</span></span>
                <input type="checkbox" checked={analyticsChoice} onChange={(event) => setAnalyticsChoice(event.target.checked)} className="mt-1 h-4 w-4 accent-cyan-500" />
              </label>
              <div className="flex items-start justify-between gap-4 border-t border-line pt-4">
                <div><p className="text-sm font-semibold">Advertising / marketing</p><p className="mt-1 text-xs text-muted">No advertising tracking cookies are currently enabled in Bridge.</p></div>
                <span className="text-xs text-muted">Not in use</span>
              </div>
            </div>
            <div className="mt-6 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setCustomizing(false)} className="rounded-full border border-line px-4 py-2 text-sm">Cancel</button>
              <button type="button" onClick={() => save(analyticsChoice)} className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-[#041018]">Save preferences</button>
            </div>
          </section>
        </div>
      ) : null}
    </>
  );
}
