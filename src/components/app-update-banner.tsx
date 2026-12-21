import { useEffect, useState } from "react";
import { extractEntryAsset, isUpdateAvailable } from "@/lib/app-update";

// "New version available" banner for long-open tabs.
//
// A tab opened before a production deploy keeps running the old bundle
// through client-side navigation, so shipped features never appear until a
// manual hard refresh (notifications panel, #1289, 2026-12-19). Poll the
// current page's HTML (cache: no-store; production HTML is already served
// must-revalidate) and compare its hashed entry chunk with the one this
// tab booted with. On mismatch, prompt — never force-reload, so unsaved
// form input is not lost.
const CHECK_INTERVAL_MS = 60_000;

function bootedEntryAsset(): string | null {
  const script = document.querySelector<HTMLScriptElement>(
    'script[type="module"][src*="/assets/index-"]',
  );
  const src = script?.getAttribute("src") ?? "";
  return extractEntryAsset(src);
}

export function AppUpdateBanner() {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!import.meta.env.PROD) return;
    const booted = bootedEntryAsset();
    if (!booted) return;
    let cancelled = false;

    async function check() {
      try {
        const response = await fetch(window.location.pathname, {
          cache: "no-store",
          headers: { accept: "text/html" },
        });
        if (!response.ok) return;
        const latest = extractEntryAsset(await response.text());
        if (!cancelled && isUpdateAvailable(booted, latest)) {
          setUpdateAvailable(true);
        }
      } catch {
        // Offline or transient failure: stay silent, retry on next check.
      }
    }

    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    // bfcache restores can resurrect a pre-deploy page snapshot.
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) void check();
    };

    const timer = window.setInterval(() => void check(), CHECK_INTERVAL_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    window.addEventListener("pageshow", onPageShow);
    void check();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  if (!updateAvailable || dismissed) return null;

  return (
    <div
      role="status"
      className="fixed inset-x-0 bottom-0 z-[60] flex flex-wrap items-center justify-center gap-x-4 gap-y-2 border-t border-line bg-surface px-4 py-3 text-sm shadow-lg"
    >
      <span>A new version of Crayons Bridge is available.</span>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="min-h-11 rounded-full bg-accent px-4 py-2 font-semibold text-accent-fg transition hover:opacity-90"
      >
        Refresh to update
      </button>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        className="min-h-11 px-2 font-semibold text-muted transition hover:text-fg"
      >
        Later
      </button>
    </div>
  );
}
