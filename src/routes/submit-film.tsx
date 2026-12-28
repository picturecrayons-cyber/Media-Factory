import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { createRightsReadySubmission } from "@/lib/bridge/submissions";
import { SUBMISSION_NOT_APPROVAL_COPY } from "@/lib/bridge/submission-receipt";
import { isRestrictedStudioMember } from "@/lib/bridge/rbac";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/submit-film")({ component: SubmitFilmRoute });

function SubmitFilmRoute() {
  return (
    <RequireBridge allow="creator_studio">
      {(actor) => (
        <BridgeShell actor={actor} title="Submit Finished Film">
          <SubmitFilm actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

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
function SubmitFilm({ actor }: { actor: BridgeActor }) {
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [language, setLanguage] = useState("Malayalam");
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [runtime, setRuntime] = useState("");
  const [synopsis, setSynopsis] = useState("");
  const [channels, setChannels] = useState<string[]>(["channel:loop", "channel:buyers"]);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{ titleId: string; receiptReference: string; submittedAt: string } | null>(null);

  if (isRestrictedStudioMember(actor)) {
    return (
      <main className="mx-auto max-w-2xl rounded-3xl border border-line bg-surface p-6">
        <h1 className="font-display text-2xl">Submit Finished Film</h1>
        <p className="mt-2 text-sm text-muted">
          Your studio role ({actor.membershipRole}) is operational only. Ask your studio Owner or Admin to submit films.
        </p>
        <Link to="/studio" className="mt-4 inline-block text-sm font-semibold text-accent hover:underline">← Studio dashboard</Link>
      </main>
    );
  }
  if (receipt) {
    return (
      <main className="mx-auto max-w-2xl space-y-4 rounded-3xl border border-line bg-surface p-6 md:p-8" aria-live="polite">
        <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted">Submission receipt</p>
        <h1 className="font-display text-3xl">Film received</h1>
        <dl className="space-y-2 text-sm">
          <div><dt className="text-muted">Receipt reference</dt><dd className="font-semibold">{receipt.receiptReference}</dd></div>
          <div><dt className="text-muted">Film</dt><dd className="font-semibold">{name}</dd></div>
          <div><dt className="text-muted">Submitted</dt><dd>{new Date(receipt.submittedAt).toLocaleString()}</dd></div>
          <div><dt className="text-muted">Next step</dt><dd>Upload the film and posters, then complete agreement and documents in your title workspace. Bridge will notify you at each step.</dd></div>
        </dl>
        <p className="rounded-xl border border-line bg-elevated p-4 text-sm text-muted">{SUBMISSION_NOT_APPROVAL_COPY}</p>
        <Button type="button" className="w-full rounded-full"
          onClick={() => void navigate({ to: "/title/$id", params: { id: receipt.titleId } })}>
          Continue to upload →
        </Button>
      </main>
    );
  }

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
      setReceipt({ titleId: result.titleId, receiptReference: result.receiptReference, submittedAt: result.submittedAt });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit. Please retry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="p-0">
      <form onSubmit={(e) => void onSubmit(e)} className="mx-auto max-w-2xl space-y-6 rounded-3xl border border-line bg-surface p-6 md:p-8">
        <header>
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-muted">Submit Finished Film · Free submission</p>
          <h1 className="mt-1 font-display text-3xl">Submit Finished Film</h1>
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
          <p className="mt-2 text-xs text-muted">{SUBMISSION_NOT_APPROVAL_COPY}</p>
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
        <Button type="submit" disabled={busy || !confirmed} className="w-full rounded-full">{busy ? "Submitting…" : "Submit Finished Film"}</Button>
        <p className="text-center text-xs text-muted">Next: upload the film and posters. Bridge will notify you.</p>
      </form>
    </main>
  );
}
