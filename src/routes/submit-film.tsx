import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { createRightsReadySubmission } from "@/lib/bridge/submissions";
import { BrandMark } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { usePersistedTick } from "@/components/bridge/persisted-tick";
import { tickKey } from "@/lib/bridge/tick-persist";

export const Route = createFileRoute("/submit-film")({ component: SubmitFilm });

const LANGUAGES = ["Malayalam", "Tamil", "Telugu", "Kannada", "Hindi", "English"];
const CHANNELS = [
  { id: "channel:loop", label: "Crayons Loop — public" },
  { id: "channel:buyers", label: "Buyers — private" },
  { id: "channel:investors", label: "Investors — private" },
] as const;
const inputCls = "mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3";

/**
 * Simple submission (Abijith, 2026-12-19): the user only tells Bridge about
 * the film. Rights scope, territory, window, authority and screener are
 * backend/internal defaults — confirmed later in the agreement, never
 * typed by the user here.
 */
function SubmitFilm() {
  const { user, isPending } = useCurrentUserState();
  if (isPending) return <main className="grid min-h-screen place-items-center bg-bg p-6"><p className="text-sm text-muted">Loading…</p></main>;
  if (!user) return <RedirectToSignIn />;
  return <SubmitFilmForm key={user.id} userId={user.id} />;
}

function SubmitFilmForm({ userId }: { userId: string }) {
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [language, setLanguage] = useState("Malayalam");
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [runtime, setRuntime] = useState("");
  const [synopsis, setSynopsis] = useState("");
  const [channels, setChannels] = useState<string[]>(["channel:loop", "channel:buyers"]);
  const [confirmed, setConfirmed] = usePersistedTick(tickKey(userId, "submit-film", "owner-declaration"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggleChannel = (id: string) =>
    setChannels(channels.includes(id) ? channels.filter((c) => c !== id) : [...channels, id]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!channels.length) { setError("Choose at least one place for your film."); return; }
    setBusy(true);
    setError(null);
    const now = new Date();
    const end = new Date(now); end.setFullYear(end.getFullYear() + 3);
    try {
      const result = await createRightsReadySubmission({
        data: {
          name,
          synopsis,
          contentType: "FEATURE",
          originalLanguage: language,
          countryOfOrigin: "India",
          releaseYear: Number(year),
          runtimeMinutes: Number(runtime),
          // Internal defaults — real scope is confirmed in the agreement.
          rightsLanguages: [language],
          territories: ["Worldwide"],
          exploitation: ["OTT / Streaming", "TVOD"],
          windowStart: now.toISOString(),
          windowEnd: end.toISOString(),
          exclusivity: "NON_EXCLUSIVE",
          authorityType: "RIGHTS_OWNER",
          authorizationEvidenceType: "RIGHTS_AGREEMENT",
          authorizationConfirmed: confirmed as true,
          buyerChannels: ["Open to qualified buyers", ...channels],
          screenerMode: "PRIVATE_BRIDGE",
        },
      });
      void navigate({ to: "/title/$id", params: { id: result.titleId } });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit. Please retry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-bg p-4 sm:p-6">
      <form onSubmit={(e) => void onSubmit(e)} className="mx-auto max-w-2xl space-y-6 rounded-3xl border border-line bg-surface p-6 md:p-8">
        <BrandMark />
        <header>
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted">Submit a film</p>
          <h1 className="mt-1 font-display text-3xl">Submit your film</h1>
          <p className="mt-2 text-sm leading-6 text-muted">Three short steps. Bridge handles the rest and notifies you at each step.</p>
        </header>

        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted">Step 1</p>
          <h2 className="mt-0.5 font-display text-lg font-semibold">About your film</h2>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm sm:col-span-2">Film title<input required value={name} onChange={(e) => setName(e.target.value)} className={inputCls} /></label>
          <label className="text-sm">Language<select value={language} onChange={(e) => setLanguage(e.target.value)} className={inputCls}>{LANGUAGES.map((x) => <option key={x}>{x}</option>)}</select></label>
          <label className="text-sm">Year<input required type="number" min="1895" max="2100" value={year} onChange={(e) => setYear(e.target.value)} className={inputCls} /></label>
          <label className="text-sm">Runtime (minutes)<input required type="number" min="1" max="600" value={runtime} onChange={(e) => setRuntime(e.target.value)} className={inputCls} /></label>
          <label className="text-sm sm:col-span-2">Story in short<textarea required maxLength={4000} rows={4} value={synopsis} onChange={(e) => setSynopsis(e.target.value)} className="mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2" /></label>
        </div>

        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted">Step 2</p>
          <h2 className="mt-0.5 font-display text-lg font-semibold">Where should Bridge take your film?</h2>
          <div className="mt-2 flex flex-wrap gap-2">
            {CHANNELS.map((channel) => (
              <label key={channel.id} className="rounded-full border border-line px-3 py-2 text-sm">
                <input className="mr-2" type="checkbox" checked={channels.includes(channel.id)} onChange={() => toggleChannel(channel.id)} />
                {channel.label}
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted">Bridge reviews first. Nothing is shown anywhere without your agreement.</p>
        </div>

        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted">Step 3</p>
          <h2 className="mt-0.5 font-display text-lg font-semibold">Confirm and submit</h2>
        </div>
        <label className="flex items-start gap-3 rounded-xl border border-line p-3 text-sm">
          <input required type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-1" />
          <span><strong>I own this film</strong> (or the owner authorised me). I will give agreement / chain-of-title proof when Bridge asks.</span>
        </label>

        {error ? <p role="alert" className="text-sm text-accent">{error}</p> : null}
        <Button type="submit" disabled={busy || !confirmed} className="w-full rounded-full">{busy ? "Submitting…" : "Submit film"}</Button>
        <p className="text-center text-xs text-muted">Next: upload the film and posters. Bridge will notify you.</p>
      </form>
    </main>
  );
}
