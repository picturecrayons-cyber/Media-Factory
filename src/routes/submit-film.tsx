import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { createRightsReadySubmission } from "@/lib/bridge/submissions";
import { BRIDGE_LOOP_LANES, type BridgeLoopLane } from "@/lib/bridge/loop-lanes";
import { BrandMark } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/submit-film")({ component: RightsReadySubmission });

const LANGUAGES = ["Malayalam", "Tamil", "Telugu", "Kannada", "Hindi", "English"];
const TERRITORIES = ["IN", "GCC", "US", "CA", "GB", "AU", "Worldwide"];
const EXPLOITATION = ["OTT / Streaming", "SVOD", "TVOD", "AVOD", "FAST", "Broadcast / TV", "Theatrical", "Educational", "Airline / Ancillary", "Festival / Screening"];
const BUYERS = ["OTT platform", "Broadcaster", "Distributor", "Aggregator", "International buyer", "Educational buyer", "Festival / screening", "Crayons Loop", "Open to qualified buyers"];
const STEPS = ["Title details", "Rights scope", "Authorization", "Buyer access", "Review"];
const DEFAULT_PROPOSED_LICENSE_TERM_YEARS = 5;

function RightsReadySubmission() {
  const { user, isPending } = useCurrentUserState();
  const [step, setStep] = useState(1);
  const [name, setName] = useState("");
  const [synopsis, setSynopsis] = useState("");
  const [contentType, setContentType] = useState<BridgeLoopLane>("Film");
  const [originalLanguage, setOriginalLanguage] = useState("Malayalam");
  const [country, setCountry] = useState("India");
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [runtime, setRuntime] = useState("");
  const [rightsLanguages, setRightsLanguages] = useState<string[]>(["Malayalam"]);
  const [territories, setTerritories] = useState<string[]>(["IN"]);
  const [exploitation, setExploitation] = useState<string[]>(["OTT / Streaming"]);
  const [windowStart, setWindowStart] = useState("");
  const [windowEnd, setWindowEnd] = useState("");
  const [proposedLicenseTermYears] = useState(DEFAULT_PROPOSED_LICENSE_TERM_YEARS);
  const [exclusivity, setExclusivity] = useState<"EXCLUSIVE" | "NON_EXCLUSIVE">("NON_EXCLUSIVE");
  const [authorityType, setAuthorityType] = useState("RIGHTS_OWNER");
  const [evidenceType, setEvidenceType] = useState("RIGHTS_AGREEMENT");
  const [buyers, setBuyers] = useState<string[]>(["Open to qualified buyers"]);
  const [screenerMode, setScreenerMode] = useState<"NONE" | "PRIVATE_BRIDGE" | "SECURE_EXTERNAL">("PRIVATE_BRIDGE");
  const [screenerUrl, setScreenerUrl] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedTitleId, setSubmittedTitleId] = useState<string | null>(null);

  if (isPending) return <main className="grid min-h-screen place-items-center bg-bg p-6"><p className="text-sm text-muted">Loading your secure session…</p></main>;
  if (!user) return <RedirectToSignIn />;

  const toggle = (value: string, values: string[], setValues: (next: string[]) => void) => {
    setValues(values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);
  };

  const hasAnyRightsDate = Boolean(windowStart || windowEnd);
  const validRightsWindow = !hasAnyRightsDate || Boolean(windowStart && windowEnd && windowEnd.slice(0, 10) > windowStart.slice(0, 10));
  const validScreener = screenerMode !== "SECURE_EXTERNAL" || /^https?:\/\//i.test(screenerUrl);
  const stepValid = [
    Boolean(name.trim() && synopsis.trim() && originalLanguage && country && Number(year) >= 1895 && Number(year) <= 2100 && Number(runtime) >= 1 && Number(runtime) <= 600),
    rightsLanguages.length > 0 && territories.length > 0 && exploitation.length > 0 && validRightsWindow,
    Boolean(authorityType && evidenceType && confirmed),
    buyers.length > 0 && validScreener,
    true,
  ][step - 1];

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step !== 5 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await createRightsReadySubmission({
        data: {
          name: name.trim(),
          synopsis: synopsis.trim(),
          contentType: contentType === "Series" ? "SERIES" : contentType === "Short" ? "SHORT" : contentType === "Vertical drama" ? "OTHER" : "FEATURE",
          originalLanguage,
          countryOfOrigin: country,
          releaseYear: Number(year),
          runtimeMinutes: Number(runtime),
          rightsLanguages,
          territories,
          exploitation,
          windowStart: windowStart || null,
          windowEnd: windowEnd || null,
          proposedLicenseTermYears,
          exclusivity,
          authorityType: authorityType as "RIGHTS_OWNER",
          authorizationEvidenceType: evidenceType as "RIGHTS_AGREEMENT",
          authorizationConfirmed: true,
          buyerChannels: buyers,
          screenerMode,
          screenerUrl: screenerUrl || undefined,
        },
      });
      setSubmittedTitleId(result.titleId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the title draft. Your entered details are still on this page.");
    } finally {
      setBusy(false);
    }
  }

  if (submittedTitleId) {
    return (
      <main className="min-h-screen bg-bg p-4 sm:p-6">
        <section className="mx-auto mt-8 max-w-2xl space-y-5 rounded-3xl border border-line bg-surface p-6 sm:p-8">
          <BrandMark />
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Submission created</p>
          <h1 className="font-display text-3xl font-semibold">Your title draft is ready</h1>
          <p className="text-sm leading-relaxed text-muted">
            “{name}” has been saved as a Bridge draft. This confirms record creation only; it is not QC approval,
            Rights or Legal approval, a license, buyer availability or publication on Crayons Loop.
          </p>
          <div className="rounded-xl border border-line bg-elevated p-4">
            <p className="text-sm font-semibold">What to do next</p>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-muted">
              <li>Open the title workspace.</li>
              <li>Complete the requested metadata and upload the required assets and signed evidence.</li>
              <li>Track QC and Rights review feedback in Bridge.</li>
            </ol>
          </div>
          <Link
            to="/title/$id"
            params={{ id: submittedTitleId }}
            className="inline-flex min-h-11 w-full items-center justify-center rounded-full bg-accent px-5 text-sm font-semibold text-accent-fg hover:bg-accent-strong"
          >
            Open title workspace →
          </Link>
          <Link to="/creator" className="block text-center text-sm font-medium text-muted underline underline-offset-4">
            Return to Creator workspace
          </Link>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-bg p-4 sm:p-6">
      <form onSubmit={(event) => void onSubmit(event)} className="mx-auto max-w-3xl space-y-6 rounded-3xl border border-line bg-surface p-5 sm:p-8">
        <BrandMark />
        <header>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">Crayons Bridge · Finished film</p>
          <h1 className="mt-2 font-display text-3xl font-semibold">Submit a finished film</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Complete five guided steps. Your information is checked before Bridge creates one draft title record.
            You can go back and change your answers before submitting.
          </p>
        </header>

        <section aria-label="Submission progress" className="rounded-xl border border-line bg-elevated p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold">Step {step} of 5 · {STEPS[step - 1]}</p>
            <p className="text-xs text-muted">{Math.round((step / STEPS.length) * 100)}% complete</p>
          </div>
          <div className="mt-3 grid grid-cols-5 gap-1.5">
            {STEPS.map((label, index) => (
              <button
                key={label}
                type="button"
                onClick={() => { if (index + 1 < step) setStep(index + 1); }}
                disabled={index + 1 >= step || busy}
                aria-label={`Step ${index + 1}: ${label}`}
                aria-current={step === index + 1 ? "step" : undefined}
                className="min-w-0 text-left disabled:cursor-default"
              >
                <span className={`block h-2 rounded-full ${step >= index + 1 ? "bg-accent" : "bg-line"}`} />
                <span className={`mt-2 hidden truncate text-[10px] sm:block ${step === index + 1 ? "font-semibold text-fg" : "text-muted"}`}>
                  {index + 1}. {label}
                </span>
              </button>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted">
            {step === 1 ? "First, identify the film and its basic details." :
              step === 2 ? "Next, specify the rights scope you are authorized to offer." :
              step === 3 ? "Tell Bridge your authority and confirm the declaration." :
              step === 4 ? "Choose the buyer categories and screener access." :
              "Review the information below. Only submit when everything is correct."}
          </p>
        </section>

        {step === 1 ? (
          <section className="space-y-4">
            <div><h2 className="font-display text-xl">01 · Title details</h2><p className="mt-1 text-sm text-muted">Tell us what the completed work is.</p></div>
            <label className="block text-sm">Title<input required maxLength={160} value={name} onChange={(event) => setName(event.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">Content type<select required value={contentType} onChange={(event) => setContentType(event.target.value as BridgeLoopLane)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3">{BRIDGE_LOOP_LANES.map((lane) => <option key={lane.id} value={lane.loopType}>{lane.label}</option>)}</select></label>
              <label className="block text-sm">Original language<select required value={originalLanguage} onChange={(event) => setOriginalLanguage(event.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3">{LANGUAGES.map((language) => <option key={language}>{language}</option>)}</select></label>
              <label className="block text-sm">Country of origin<select value={country} onChange={(event) => setCountry(event.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3"><option>India</option><option>United Arab Emirates</option><option>United States</option><option>United Kingdom</option><option>Other</option></select></label>
              <label className="block text-sm">Release year<input required type="number" min="1895" max="2100" value={year} onChange={(event) => setYear(event.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
              <label className="block text-sm sm:col-span-2">Runtime (minutes)<input required type="number" min="1" max="600" value={runtime} onChange={(event) => setRuntime(event.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
            </div>
            <label className="block text-sm">Synopsis<textarea required maxLength={4000} rows={4} value={synopsis} onChange={(event) => setSynopsis(event.target.value)} className="mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2" /></label>
          </section>
        ) : null}

        {step === 2 ? (
          <section className="space-y-4">
            <div><h2 className="font-display text-xl">02 · Rights scope</h2><p className="mt-1 text-sm text-muted">Select the languages, territories and uses covered by your rights.</p></div>
            <div><p className="text-sm font-medium">Rights languages</p><div className="mt-2 flex flex-wrap gap-2">{LANGUAGES.map((language) => <label key={language} className="rounded-full border border-line px-3 py-2 text-sm"><input className="mr-2" type="checkbox" checked={rightsLanguages.includes(language)} onChange={() => toggle(language, rightsLanguages, setRightsLanguages)} />{language}</label>)}</div></div>
            <div><p className="text-sm font-medium">Territories</p><div className="mt-2 flex flex-wrap gap-2">{TERRITORIES.map((territory) => <label key={territory} className="rounded-full border border-line px-3 py-2 text-sm"><input className="mr-2" type="checkbox" checked={territories.includes(territory)} onChange={() => toggle(territory, territories, setTerritories)} />{territory}</label>)}</div></div>
            <div><p className="text-sm font-medium">Exploitation rights</p><div className="mt-2 flex flex-wrap gap-2">{EXPLOITATION.map((right) => <label key={right} className="rounded-full border border-line px-3 py-2 text-sm"><input className="mr-2" type="checkbox" checked={exploitation.includes(right)} onChange={() => toggle(right, exploitation, setExploitation)} />{right}</label>)}</div></div>
            <div className="rounded-xl border border-line bg-elevated p-3 text-sm">
              <p className="font-semibold">Bridge proposed license term: {proposedLicenseTermYears} years minimum</p>
              <p className="mt-1 text-xs text-muted">This proposal is separate from your existing ownership or rights period. Final license dates and terms require Bridge review and agreement.</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-sm">Your existing rights start (optional)<input type="date" value={windowStart.slice(0, 10)} onChange={(event) => setWindowStart(event.target.value ? event.target.value + "T00:00:00.000Z" : "")} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
              <label className="text-sm">Your existing rights end (optional)<input type="date" min={windowStart.slice(0, 10) || undefined} value={windowEnd.slice(0, 10)} onChange={(event) => setWindowEnd(event.target.value ? event.target.value + "T23:59:59.999Z" : "")} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label>
              <label className="text-sm">Exclusivity<select value={exclusivity} onChange={(event) => setExclusivity(event.target.value as typeof exclusivity)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3"><option value="NON_EXCLUSIVE">Non-exclusive</option><option value="EXCLUSIVE">Exclusive</option></select></label>
            </div>
            {!validRightsWindow ? <p role="alert" className="text-xs text-accent">Enter both existing rights dates, and make sure the end date is after the start date.</p> : null}
          </section>
        ) : null}

        {step === 3 ? (
          <section className="space-y-4">
            <div><h2 className="font-display text-xl">03 · Authorization</h2><p className="mt-1 text-sm text-muted">Tell Bridge what authority you have to submit these rights.</p></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">Your authority<select value={authorityType} onChange={(event) => setAuthorityType(event.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3"><option value="RIGHTS_OWNER">Rights owner</option><option value="PRODUCER">Producer / production company</option><option value="AUTHORIZED_REPRESENTATIVE">Authorized representative</option><option value="DISTRIBUTOR_SALES_AGENT">Distributor / sales agent</option><option value="LICENSEE_WITH_ONWARD_RIGHTS">Licensee with onward rights</option><option value="OTHER">Other</option></select></label>
              <label className="text-sm">Supporting evidence type<select value={evidenceType} onChange={(event) => setEvidenceType(event.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3"><option value="RIGHTS_AGREEMENT">Rights agreement</option><option value="CHAIN_OF_TITLE">Chain of title</option><option value="AUTHORIZATION_LETTER">Authorization letter</option><option value="DISTRIBUTION_AGREEMENT">Distribution agreement</option><option value="OTHER">Other</option></select></label>
            </div>
            <label className="flex items-start gap-3 rounded-xl border border-line p-3 text-sm"><input required type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-1" /><span>I confirm that I am authorized to submit this title and that the rights scope entered is accurate.</span></label>
            <p className="rounded-lg bg-elevated p-3 text-xs leading-relaxed text-muted">
              This declaration does not approve ownership or Rights. Upload the signed evidence in the private Title Workspace so the authorized Bridge team can verify it.
            </p>
          </section>
        ) : null}

        {step === 4 ? (
          <section className="space-y-4">
            <div><h2 className="font-display text-xl">04 · Buyer access</h2><p className="mt-1 text-sm text-muted">Select who may be considered after all Bridge approvals.</p></div>
            <div><p className="text-sm font-medium">Buyer channels</p><div className="mt-2 flex flex-wrap gap-2">{BUYERS.map((buyer) => <label key={buyer} className="rounded-full border border-line px-3 py-2 text-sm"><input className="mr-2" type="checkbox" checked={buyers.includes(buyer)} onChange={() => toggle(buyer, buyers, setBuyers)} />{buyer}</label>)}</div></div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">Screener access<select value={screenerMode} onChange={(event) => setScreenerMode(event.target.value as typeof screenerMode)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3"><option value="PRIVATE_BRIDGE">Private Bridge screener</option><option value="SECURE_EXTERNAL">Secure external screener</option><option value="NONE">No screener yet</option></select></label>
              {screenerMode === "SECURE_EXTERNAL" ? <label className="text-sm">Secure screener URL<input required type="url" value={screenerUrl} onChange={(event) => setScreenerUrl(event.target.value)} className="mt-1 h-11 w-full rounded-lg border border-line-strong bg-elevated px-3" /></label> : null}
            </div>
            {!validScreener ? <p role="alert" className="text-xs text-accent">Enter a valid http or https screener URL.</p> : null}
            <p className="text-xs text-muted">Screener access never grants master-download permission. Buyer access remains controlled by Bridge approvals.</p>
          </section>
        ) : null}

        {step === 5 ? (
          <section className="space-y-4">
            <div><h2 className="font-display text-xl">05 · Review & submit</h2><p className="mt-1 text-sm text-muted">Check the details before creating the title draft.</p></div>
            <dl className="grid gap-3 rounded-xl border border-line p-4 text-sm sm:grid-cols-2">
              <div><dt className="text-xs text-muted">Title</dt><dd className="font-medium">{name}</dd></div>
              <div><dt className="text-xs text-muted">Content type</dt><dd className="font-medium">{BRIDGE_LOOP_LANES.find((lane) => lane.loopType === contentType)?.label ?? contentType}</dd></div>
              <div><dt className="text-xs text-muted">Original language</dt><dd className="font-medium">{originalLanguage}</dd></div>
              <div><dt className="text-xs text-muted">Country / release year</dt><dd className="font-medium">{country} · {year}</dd></div>
              <div><dt className="text-xs text-muted">Runtime</dt><dd className="font-medium">{runtime} minutes</dd></div>
              <div><dt className="text-xs text-muted">Exclusivity</dt><dd className="font-medium">{exclusivity === "NON_EXCLUSIVE" ? "Non-exclusive" : "Exclusive"}</dd></div>
              <div className="sm:col-span-2"><dt className="text-xs text-muted">Synopsis</dt><dd className="whitespace-pre-wrap">{synopsis}</dd></div>
              <div className="sm:col-span-2"><dt className="text-xs text-muted">Rights scope</dt><dd>{rightsLanguages.join(", ")} · {territories.join(", ")} · {exploitation.join(", ")}</dd></div>
              <div className="sm:col-span-2"><dt className="text-xs text-muted">Existing rights period</dt><dd>{windowStart && windowEnd ? `${windowStart.slice(0, 10)} to ${windowEnd.slice(0, 10)}` : "Not supplied — to be verified during Rights review"}</dd></div>\n              <div className="sm:col-span-2"><dt className="text-xs text-muted">Bridge proposed license term</dt><dd>{proposedLicenseTermYears} years minimum; subject to agreement and Super Admin approval</dd></div>
              <div className="sm:col-span-2"><dt className="text-xs text-muted">Authority / evidence</dt><dd>{authorityType.replaceAll("_", " ")} · {evidenceType.replaceAll("_", " ")}</dd></div>
              <div className="sm:col-span-2"><dt className="text-xs text-muted">Buyer channels</dt><dd>{buyers.join(", ")}</dd></div>
              <div className="sm:col-span-2"><dt className="text-xs text-muted">Screener</dt><dd>{screenerMode === "PRIVATE_BRIDGE" ? "Private Bridge" : screenerMode === "SECURE_EXTERNAL" ? screenerUrl : "Not provided"}</dd></div>
            </dl>
            <div className="rounded-xl bg-elevated p-4 text-sm">
              <p className="font-semibold">After you submit</p>
              <p className="mt-1 text-muted">Bridge creates one DRAFT title record. You will then open its workspace to add required media assets and signed documents. QC, Rights, Legal, licensing and Loop publication remain separate approval steps.</p>
            </div>
          </section>
        ) : null}

        {error ? <p role="alert" className="rounded-lg border border-line p-3 text-sm text-accent">{error}</p> : null}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <Button type="button" variant="outline" disabled={step === 1 || busy} onClick={() => setStep((current) => Math.max(1, current - 1))}>Back</Button>
          {step < 5 ? (
            <Button type="button" disabled={!stepValid || busy} onClick={() => { setError(null); setStep((current) => Math.min(5, current + 1)); }}>
              Continue to {STEPS[step]}
            </Button>
          ) : (
            <Button type="submit" disabled={busy || !confirmed || !stepValid} className="rounded-full px-6">
              {busy ? "Creating draft…" : "Create title draft"}
            </Button>
          )}
        </div>
        <p className="text-center text-xs text-muted">Crayons Bridge · StreamVista OPC Pvt Ltd</p>
      </form>
    </main>
  );
}
