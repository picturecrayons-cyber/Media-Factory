import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { createRightsReadySubmission, getLatestFilmSubmissionDraft, saveFilmSubmissionDraft } from "@/lib/bridge/submissions";
import { BRIDGE_LOOP_LANES, type BridgeLoopLane } from "@/lib/bridge/loop-lanes";
import { BrandMark } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/submit-film")({ component: RightsReadySubmission });

const LANGUAGES = ["Malayalam", "Tamil", "Telugu", "Kannada", "Hindi", "English"];
const TERRITORIES = ["IN", "GCC", "US", "CA", "GB", "AU", "Worldwide"];
const EXPLOITATION = ["OTT / Streaming", "SVOD", "TVOD", "AVOD", "FAST", "Broadcast / TV", "Theatrical", "Educational", "Airline / Ancillary", "Festival / Screening"];
const BUYERS = ["OTT platform", "Broadcaster", "Distributor", "Aggregator", "International buyer", "Educational buyer", "Festival / screening", "Crayons Loop", "Open to qualified buyers"];
const STEPS = ["Film Details", "Rights & Ownership", "Documents", "Buyer & Screener", "Review & Submit"] as const;

type AuthorityType = "RIGHTS_OWNER" | "PRODUCER" | "AUTHORIZED_REPRESENTATIVE" | "DISTRIBUTOR_SALES_AGENT" | "LICENSEE_WITH_ONWARD_RIGHTS" | "OTHER";
type EvidenceType = "RIGHTS_AGREEMENT" | "CHAIN_OF_TITLE" | "AUTHORIZATION_LETTER" | "DISTRIBUTION_AGREEMENT" | "OTHER";
type SubmissionDraft = {
  name: string;
  synopsis: string;
  contentType: BridgeLoopLane;
  originalLanguage: string;
  rightsLanguages: string[];
  country: string;
  year: string;
  runtime: string;
  territories: string[];
  exploitation: string[];
  windowStart: string;
  windowEnd: string;
  exclusivity: "EXCLUSIVE" | "NON_EXCLUSIVE";
  authorityType: AuthorityType;
  evidenceType: EvidenceType;
  buyers: string[];
  screenerMode: "NONE" | "PRIVATE_BRIDGE" | "SECURE_EXTERNAL";
  screenerUrl: string;
  confirmed: boolean;
};

const EMPTY_DRAFT: SubmissionDraft = {
  name: "",
  synopsis: "",
  contentType: "Film",
  originalLanguage: "Malayalam",
  rightsLanguages: ["Malayalam"],
  country: "India",
  year: String(new Date().getFullYear()),
  runtime: "",
  territories: ["IN"],
  exploitation: ["OTT / Streaming"],
  windowStart: "",
  windowEnd: "",
  exclusivity: "NON_EXCLUSIVE",
  authorityType: "RIGHTS_OWNER",
  evidenceType: "RIGHTS_AGREEMENT",
  buyers: ["Open to qualified buyers"],
  screenerMode: "PRIVATE_BRIDGE",
  screenerUrl: "",
  confirmed: false,
};

function RightsReadySubmission() {
  const { user, isPending } = useCurrentUserState();
  const navigate = useNavigate();
  const [draft, setDraft] = useState<SubmissionDraft>(EMPTY_DRAFT);
  const [step, setStep] = useState(0);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [serverLoaded, setServerLoaded] = useState(false);
  const [hasEdited, setHasEdited] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editRevision = useRef(0);

  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    void getLatestFilmSubmissionDraft().then(({ draft: saved }) => {
      if (!active) return;
      if (saved) {
        setDraft({ ...EMPTY_DRAFT, ...(saved.payload as Partial<SubmissionDraft>) });
        setStep(Math.max(0, Math.min(STEPS.length - 1, saved.step)));
        setDraftId(saved.draftId);
      }
      setServerLoaded(true);
    }).catch((reason) => {
      if (!active) return;
      setError(reason instanceof Error ? reason.message : "Could not load your saved draft");
      setServerLoaded(true);
    });
    return () => { active = false; };
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id || !serverLoaded || (!hasEdited && !draftId)) return;
    const revision = editRevision.current;
    const timer = window.setTimeout(async () => {
      setSaveState("saving");
      try {
        const saved = await saveFilmSubmissionDraft({ data: { draftId: draftId ?? undefined, step, payload: draft } });
        if (!draftId) setDraftId(saved.draftId);
        if (editRevision.current === revision) {
          setHasEdited(false);
          setSaveState("saved");
        }
      } catch (reason) {
        setSaveState("error");
        setError(reason instanceof Error ? reason.message : "Could not save your draft");
      }
    }, 800);
    return () => window.clearTimeout(timer);
  }, [user?.id, serverLoaded, hasEdited, draftId, draft, step]);

  if (isPending || (user && !serverLoaded)) {
    return <main className="grid min-h-screen place-items-center bg-bg p-6"><p className="text-sm text-muted">Loading your submission…</p></main>;
  }
  if (!user) return <RedirectToSignIn />;

  const update = <K extends keyof SubmissionDraft>(key: K, value: SubmissionDraft[K]) => {
    editRevision.current += 1;
    setHasEdited(true);
    setDraft((current) => ({ ...current, [key]: value }));
  };
  const toggle = (key: "rightsLanguages" | "territories" | "exploitation" | "buyers", value: string) => {
    const values = draft[key];
    update(key, values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);
  };
  const rightsDatesValid = Boolean(
    draft.windowStart &&
    draft.windowEnd &&
    new Date(draft.windowEnd) > new Date(draft.windowStart)
  );
  const stepValid = [
    Boolean(draft.name.trim() && draft.synopsis.trim() && draft.originalLanguage && draft.country && Number(draft.year) >= 1895 && Number(draft.year) <= 2100 && Number(draft.runtime) >= 1 && Number(draft.runtime) <= 600),
    Boolean(draft.rightsLanguages.length && draft.territories.length && draft.exploitation.length && rightsDatesValid),
    Boolean(draft.authorityType && draft.evidenceType && draft.confirmed),
    Boolean(draft.buyers.length && (draft.screenerMode !== "SECURE_EXTERNAL" || draft.screenerUrl.trim())),
    Boolean(draft.name.trim() && draft.synopsis.trim() && draft.originalLanguage && draft.country && Number(draft.year) >= 1895 && Number(draft.year) <= 2100 && Number(draft.runtime) >= 1 && Number(draft.runtime) <= 600 && draft.rightsLanguages.length && draft.territories.length && draft.exploitation.length && rightsDatesValid && draft.confirmed && draft.buyers.length && (draft.screenerMode !== "SECURE_EXTERNAL" || draft.screenerUrl.trim())),
  ][step];

  async function next() {
    if (!stepValid) {
      setError("Complete the required information in this step before continuing.");
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const saved = await saveFilmSubmissionDraft({ data: { draftId: draftId ?? undefined, step, payload: draft } });
      setDraftId(saved.draftId);
      setHasEdited(false);
      setSaveState("saved");
      setStep((current) => Math.min(STEPS.length - 1, current + 1));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save your draft");
      setSaveState("error");
    } finally {
      setBusy(false);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!stepValid) {
      setError("Please complete the submission check before submitting.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const saved = await saveFilmSubmissionDraft({ data: { draftId: draftId ?? undefined, step: 4, payload: draft } });
      const result = await createRightsReadySubmission({
        data: {
          draftId: saved.draftId,
          name: draft.name.trim(),
          synopsis: draft.synopsis.trim(),
          contentType: draft.contentType === "Series" ? "SERIES" : draft.contentType === "Short" ? "SHORT" : draft.contentType === "Vertical drama" ? "OTHER" : "FEATURE",
          originalLanguage: draft.originalLanguage,
          countryOfOrigin: draft.country,
          releaseYear: Number(draft.year),
          runtimeMinutes: Number(draft.runtime),
          rightsLanguages: draft.rightsLanguages,
          territories: draft.territories,
          exploitation: draft.exploitation,
          windowStart: draft.windowStart,
          windowEnd: draft.windowEnd,
          exclusivity: draft.exclusivity,
          authorityType: draft.authorityType,
          authorizationEvidenceType: draft.evidenceType,
          authorizationConfirmed: true,
          buyerChannels: draft.buyers,
          screenerMode: draft.screenerMode,
          screenerUrl: draft.screenerUrl || undefined,
        },
      });
      setDraftId(null);
      void navigate({ to: "/title/$id", params: { id: result.titleId } });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit title");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-bg p-4 sm:p-6">
      <form onSubmit={(e) => void onSubmit(e)} className="mx-auto max-w-3xl space-y-6 rounded-3xl border border-line bg-surface p-5 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <BrandMark />
          <p className="text-xs text-muted" aria-live="polite">{saveState === "saving" ? "Saving to Bridge…" : saveState === "saved" ? "Saved to Bridge" : saveState === "error" ? "Save failed — retrying as you edit" : "Saved securely as you progress"}</p>
        </div>
        <header>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">New film submission</p>
          <h1 className="mt-2 font-display text-2xl font-semibold sm:text-3xl">Add a film</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">Your draft is saved to Bridge and can be resumed after signing in again.</p>
        </header>

        <nav aria-label="Submission progress" className="grid grid-cols-5 gap-1">
          {STEPS.map((label, index) => (
            <button key={label} type="button" onClick={() => index <= step && setStep(index)} className="min-w-0 text-left" aria-current={step === index ? "step" : undefined}>
              <span className={`block h-1.5 rounded-full ${index <= step ? "bg-accent" : "bg-elevated"}`} />
              <span className={`mt-2 hidden text-[10px] font-medium sm:block ${step === index ? "text-fg" : "text-muted"}`}>{label}</span>
              <span className={`mt-2 block text-[10px] font-medium sm:hidden ${step === index ? "text-fg" : "text-muted"}`}>{index + 1}/5</span>
            </button>
          ))}
        </nav>

        {step === 0 ? (
          <section className="space-y-4">
            <h2 className="font-display text-xl font-semibold">Film Details</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm sm:col-span-2">Film title<input required value={draft.name} onChange={(e) => update("name", e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
              <label className="text-sm">Film type<select value={draft.contentType} onChange={(e) => update("contentType", e.target.value as BridgeLoopLane)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3">{BRIDGE_LOOP_LANES.map((lane) => <option key={lane.id} value={lane.loopType}>{lane.label}</option>)}</select></label>
              <label className="text-sm">Original language<select value={draft.originalLanguage} onChange={(e) => update("originalLanguage", e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3">{LANGUAGES.map((language) => <option key={language}>{language}</option>)}</select></label>
              <label className="text-sm">Country<select value={draft.country} onChange={(e) => update("country", e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3"><option>India</option><option>United Arab Emirates</option><option>United States</option><option>United Kingdom</option><option>Other</option></select></label>
              <label className="text-sm">Release year<input required type="number" min="1895" max="2100" value={draft.year} onChange={(e) => update("year", e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
              <label className="text-sm">Runtime (minutes)<input required type="number" min="1" max="600" value={draft.runtime} onChange={(e) => update("runtime", e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
              <label className="text-sm sm:col-span-2">Synopsis<textarea required maxLength={4000} rows={4} value={draft.synopsis} onChange={(e) => update("synopsis", e.target.value)} className="mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2" /></label>
            </div>
          </section>
        ) : null}

        {step === 1 ? (
          <section className="space-y-4">
            <h2 className="font-display text-xl font-semibold">Rights & Ownership</h2>
            <div><p className="text-sm font-medium">Rights languages</p><div className="mt-2 flex flex-wrap gap-2">{LANGUAGES.map((item) => <label key={item} className="rounded-full border border-line px-3 py-2 text-sm"><input className="mr-2" type="checkbox" checked={draft.rightsLanguages.includes(item)} onChange={() => toggle("rightsLanguages", item)} />{item}</label>)}</div></div>
            <div><p className="text-sm font-medium">Territories</p><div className="mt-2 flex flex-wrap gap-2">{TERRITORIES.map((item) => <label key={item} className="rounded-full border border-line px-3 py-2 text-sm"><input className="mr-2" type="checkbox" checked={draft.territories.includes(item)} onChange={() => toggle("territories", item)} />{item}</label>)}</div></div>
            <div><p className="text-sm font-medium">Rights / distribution scope</p><div className="mt-2 flex flex-wrap gap-2">{EXPLOITATION.map((item) => <label key={item} className="rounded-full border border-line px-3 py-2 text-sm"><input className="mr-2" type="checkbox" checked={draft.exploitation.includes(item)} onChange={() => toggle("exploitation", item)} />{item}</label>)}</div></div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-sm">Rights start<input required type="date" value={draft.windowStart.slice(0, 10)} onChange={(e) => update("windowStart", e.target.value ? e.target.value + "T00:00:00.000Z" : "")} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
              <label className="text-sm">Rights end<input required type="date" value={draft.windowEnd.slice(0, 10)} onChange={(e) => update("windowEnd", e.target.value ? e.target.value + "T23:59:59.999Z" : "")} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
              <label className="text-sm">Exclusivity<select value={draft.exclusivity} onChange={(e) => update("exclusivity", e.target.value as SubmissionDraft["exclusivity"])} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3"><option value="NON_EXCLUSIVE">Non-exclusive</option><option value="EXCLUSIVE">Exclusive</option></select></label>
            </div>
            {!rightsDatesValid && (draft.windowStart || draft.windowEnd) ? <p className="text-xs text-accent">Choose a valid end date after the start date.</p> : null}
          </section>
        ) : null}

        {step === 2 ? (
          <section className="space-y-4">
            <h2 className="font-display text-xl font-semibold">Documents & Authorization</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">Your role<select value={draft.authorityType} onChange={(e) => update("authorityType", e.target.value as AuthorityType)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3"><option value="RIGHTS_OWNER">Rights owner</option><option value="PRODUCER">Producer / production company</option><option value="AUTHORIZED_REPRESENTATIVE">Authorized representative</option><option value="DISTRIBUTOR_SALES_AGENT">Distributor / sales agent</option><option value="LICENSEE_WITH_ONWARD_RIGHTS">Licensee with onward rights</option><option value="OTHER">Other</option></select></label>
              <label className="text-sm">Supporting document type<select value={draft.evidenceType} onChange={(e) => update("evidenceType", e.target.value as EvidenceType)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3"><option value="RIGHTS_AGREEMENT">Rights agreement</option><option value="CHAIN_OF_TITLE">Chain of title</option><option value="AUTHORIZATION_LETTER">Authorization letter</option><option value="DISTRIBUTION_AGREEMENT">Distribution agreement</option><option value="OTHER">Other</option></select></label>
            </div>
            <div className="rounded-xl border border-line bg-elevated p-4">
              <p className="text-sm font-medium">Upload supporting documents in the film workspace</p>
              <p className="mt-1 text-xs leading-relaxed text-muted">After creating this draft, open its Files section to upload agreements and ownership evidence securely. No document is uploaded or approved by this form.</p>
            </div>
            <label className="flex items-start gap-3 rounded-xl border border-line p-3 text-sm"><input required type="checkbox" checked={draft.confirmed} onChange={(e) => update("confirmed", e.target.checked)} className="mt-1" /><span>I confirm that I am authorized to submit this film and that the information I provide is accurate. Bridge reviewers will independently verify the supporting evidence.</span></label>
          </section>
        ) : null}

        {step === 3 ? (
          <section className="space-y-4">
            <h2 className="font-display text-xl font-semibold">Buyer & Screener</h2>
            <div><p className="text-sm font-medium">Intended buyer channels</p><div className="mt-2 flex flex-wrap gap-2">{BUYERS.map((item) => <label key={item} className="rounded-full border border-line px-3 py-2 text-sm"><input className="mr-2" type="checkbox" checked={draft.buyers.includes(item)} onChange={() => toggle("buyers", item)} />{item}</label>)}</div></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">Screener access<select value={draft.screenerMode} onChange={(e) => update("screenerMode", e.target.value as SubmissionDraft["screenerMode"])} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3"><option value="PRIVATE_BRIDGE">Private Bridge screener</option><option value="SECURE_EXTERNAL">Secure external screener</option><option value="NONE">No screener yet</option></select></label>
              {draft.screenerMode === "SECURE_EXTERNAL" ? <label className="text-sm">Secure screener URL<input required type="url" value={draft.screenerUrl} onChange={(e) => update("screenerUrl", e.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label> : null}
            </div>
            <p className="text-xs text-muted">Screener access does not grant master-file download permission.</p>
          </section>
        ) : null}

        {step === 4 ? (
          <section className="space-y-4">
            <h2 className="font-display text-xl font-semibold">Review & Submit</h2>
            <div className="divide-y divide-line rounded-xl border border-line">
              <ReviewRow label="Film" value={draft.name || "Missing"} />
              <ReviewRow label="Type / language" value={`${draft.contentType} · ${draft.originalLanguage}`} />
              <ReviewRow label="Year / runtime" value={`${draft.year || "—"} · ${draft.runtime ? `${draft.runtime} min` : "—"}`} />
              <ReviewRow label="Rights languages" value={draft.rightsLanguages.join(", ") || "Missing"} />
              <ReviewRow label="Territories" value={draft.territories.join(", ") || "Missing"} />
              <ReviewRow label="Scope" value={draft.exploitation.join(", ") || "Missing"} />
              <ReviewRow label="Rights period" value={rightsDatesValid ? `${draft.windowStart.slice(0, 10)} to ${draft.windowEnd.slice(0, 10)}` : "Missing or invalid"} />
              <ReviewRow label="Evidence" value={draft.evidenceType.replaceAll("_", " ")} />
              <ReviewRow label="Buyer channels" value={draft.buyers.join(", ") || "Missing"} />
              <ReviewRow label="Screener" value={draft.screenerMode.replaceAll("_", " ")} />
            </div>
            <div className="rounded-xl border border-line bg-elevated p-4">
              <p className="text-sm font-semibold">What happens next?</p>
              <p className="mt-1 text-sm leading-relaxed text-muted">Your film is created as a private Draft. Upload the supporting documents in its workspace. QC, Legal and Rights decisions remain with authorized Bridge reviewers. Submission does not publish the film or approve its rights.</p>
            </div>
            {!stepValid ? <p className="text-sm text-accent">Return to the earlier steps and complete all required information.</p> : null}
          </section>
        ) : null}

        {error ? <p role="alert" className="text-sm text-accent">{error}</p> : null}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <Button type="button" variant="outline" disabled={step === 0 || busy} onClick={() => { setError(null); setStep((current) => Math.max(0, current - 1)); }}>Back</Button>
          {step < STEPS.length - 1 ? (
            <Button type="button" disabled={!stepValid} onClick={next} className="rounded-full px-6">Continue</Button>
          ) : (
            <Button type="submit" disabled={busy || !stepValid} className="rounded-full px-6">{busy ? "Creating draft…" : "Create film draft"}</Button>
          )}
        </div>
        <p className="text-center text-xs text-muted">Your submission draft is saved in Bridge. Upload agreements and ownership evidence in the title workspace; no reviewer approval is implied.</p>
      </form>
    </main>
  );
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1 p-3 sm:grid-cols-[150px_1fr]">
      <span className="text-xs text-muted">{label}</span>
      <span className="break-words text-sm font-medium">{value}</span>
    </div>
  );
}
