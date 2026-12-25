import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { completeOnboarding } from "@/lib/bridge/profiles";
import { createTitle } from "@/lib/bridge/titles";
import { getBridgeSession } from "@/lib/bridge/session";
import { retryWorkspaceSession } from "@/lib/auth/workspace-session-retry";
import { supabase } from "@/lib/supabase";
import { ACCOUNT_TYPES } from "@/lib/bridge/types";
import { publicAccountTypeFrom } from "@/lib/auth/public-account-type";
import { BRIDGE_LOOP_LANES } from "@/lib/bridge/loop-lanes";
import { publicOnboardingError } from "@/lib/bridge/onboarding-errors";
import { BrandMark } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { reportBridgeClientFailure, reportBridgeWindowError } from "@/lib/diagnostics/client-failure";

export const Route = createFileRoute("/onboarding")({
  head: () => ({ meta: [{ name: "robots", content: "noindex, nofollow" }] }),
  component: Onboarding,
});

type PublicAccountType = "independent_creator" | "studio" | "buyer";

const ACCOUNT_LABELS: Record<PublicAccountType, string> = {
  independent_creator: "Independent Creator",
  studio: "Studio / Company",
  buyer: "Buyer / Acquisitions",
};

const LANGUAGES = ["Malayalam", "Tamil", "Telugu", "Kannada", "Hindi", "English", "Bengali", "Marathi", "Other"];
const TERRITORIES = ["India", "Worldwide", "South Asia", "GCC", "North America", "United Kingdom", "Europe", "Australia / New Zealand", "Other"];
const MEDIA = ["SVOD", "TVOD", "AVOD", "FAST", "Broadcast", "Theatrical", "Airline", "Educational", "Festival", "Crayons Loop"];
const DESTINATIONS = ["Crayons Loop", "External OTT", "Broadcast / TV", "TVOD / EST", "FAST", "Festival / Educational", "Buyer delivery"];

const SESSION_TIMEOUT_MS = 12_000;

async function getBridgeSessionWithTimeout() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      getBridgeSession(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Session check timed out. Please retry.")), SESSION_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function goHome(home: string | null | undefined, navigate: ReturnType<typeof useNavigate>) {
  void navigate({ to: (home || "/dashboard") as any, replace: true });
}

function CheckGroup({
  label,
  values,
  selected,
  onChange,
  required = false,
}: {
  label: string;
  values: string[];
  selected: string[];
  onChange: (value: string, checked: boolean) => void;
  required?: boolean;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium text-fg">
        {label}{required ? " *" : ""}
      </legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {values.map((value) => (
          <label key={value} className="flex min-h-10 items-center gap-2 rounded-xl border border-line bg-elevated px-3 text-xs text-fg">
            <input
              type="checkbox"
              checked={selected.includes(value)}
              onChange={(e) => onChange(value, e.target.checked)}
              className="accent-current"
            />
            <span>{value}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Onboarding() {
  const { user, isPending } = useCurrentUserState();
  const navigate = useNavigate();
  const sessionQ = useQuery({
    queryKey: ["bridge-session", user?.id],
    queryFn: getBridgeSessionWithTimeout,
    enabled: !isPending && Boolean(user),
    retry: 1,
    retryDelay: 500,
  });

  const [displayName, setDisplayName] = useState("");
  const [accountType, setAccountType] = useState<PublicAccountType>("independent_creator");
  const [organizationName, setOrganizationName] = useState("");

  const [titleName, setTitleName] = useState("");
  const [originalTitle, setOriginalTitle] = useState("");
  const [contentType, setContentType] = useState("Film");
  const [language, setLanguage] = useState("Malayalam");
  const [additionalLanguages, setAdditionalLanguages] = useState<string[]>([]);
  const [year, setYear] = useState("");
  const [runtimeMinutes, setRuntimeMinutes] = useState("");
  const [synopsis, setSynopsis] = useState("");
  const [countryOfOrigin, setCountryOfOrigin] = useState("India");
  const [releaseDate, setReleaseDate] = useState("");
  const [director, setDirector] = useState("");
  const [producer, setProducer] = useState("");

  const [territories, setTerritories] = useState<string[]>(["India"]);
  const [rightsLanguages, setRightsLanguages] = useState<string[]>(["Malayalam"]);
  const [media, setMedia] = useState<string[]>(["SVOD"]);
  const [windowStart, setWindowStart] = useState("");
  const [windowEnd, setWindowEnd] = useState("");
  const [exclusivity, setExclusivity] = useState<"EXCLUSIVE" | "NON_EXCLUSIVE">("NON_EXCLUSIVE");
  const [sublicensingAllowed, setSublicensingAllowed] = useState(false);
  const [promotionalRights, setPromotionalRights] = useState(true);
  const [rightsBasis, setRightsBasis] = useState<"OWNER" | "EXCLUSIVE_LICENSEE" | "AUTHORIZED_DISTRIBUTOR" | "PRODUCER_AUTHORITY">("OWNER");
  const [authorizationAttested, setAuthorizationAttested] = useState(false);
  const [authorizationEvidenceType, setAuthorizationEvidenceType] = useState<"" | "RIGHTS_AGREEMENT" | "CHAIN_OF_TITLE" | "AUTHORIZATION_LETTER" | "DISTRIBUTION_AGREEMENT" | "OTHER">("");

  const [destinations, setDestinations] = useState<string[]>(["Buyer delivery"]);

  const [submittedTitleId, setSubmittedTitleId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submitInFlight = useRef(false);
  const [retrying, setRetrying] = useState(false);
  const [diagnosticId, setDiagnosticId] = useState<string | null>(null);

  useEffect(() => {
    if (!sessionQ.isError) return;
    setDiagnosticId(reportBridgeClientFailure("onboarding.session-load", sessionQ.error));
  }, [sessionQ.isError, sessionQ.error]);

  useEffect(() => {
    const handleError = (event: ErrorEvent) => reportBridgeWindowError(event);
    window.addEventListener("error", handleError);
    return () => window.removeEventListener("error", handleError);
  }, []);

  // Preserve the role chosen during signup instead of silently defaulting
  // every new account to Creator when onboarding opens.
  const signupAccountTypeHint = user?.signupAccountTypeHint;
  const signupAccountType = publicAccountTypeFrom(signupAccountTypeHint);
  const unsupportedSignupRole = Boolean(signupAccountTypeHint && !signupAccountType);

  useEffect(() => {
    if (signupAccountType) setAccountType(signupAccountType);
  }, [signupAccountType]);

  useEffect(() => {
    if (!displayName.trim() && user?.displayName) setDisplayName(user.displayName);
  }, [displayName, user?.displayName]);

  const home = sessionQ.data?.profile ? sessionQ.data.home : null;

  useEffect(() => {
    if (home) goHome(home, navigate);
  }, [home, navigate]);

  if (isPending || (user && sessionQ.isPending) || home) {
    return <main className="grid min-h-screen place-items-center bg-bg p-6"><p className="text-sm text-muted">{home ? "Opening workspace…" : "Loading Bridge…"}</p></main>;
  }
  if (!user) return <RedirectToSignIn />;

  if (submittedTitleId) {
    return (
      <main className="grid min-h-screen place-items-center bg-bg p-6">
        <div className="w-full max-w-lg space-y-5 rounded-2xl border border-line bg-surface p-7">
          <BrandMark />
          <h1 className="font-display text-2xl font-semibold">Submission received</h1>
          <p className="text-sm leading-relaxed text-muted">
            Your title submission has been recorded as DRAFT. It is not approved, licensed, or visible to buyers. Licensing Ready is not granted by this form.
            Bridge must verify the master, screener, authorization evidence, legal clearance, QC and rights package before buyers can see it.
          </p>
          <div className="rounded-xl border border-line bg-elevated p-4 text-sm">
            <p className="font-semibold text-fg">Next required evidence</p>
            <ul className="mt-2 space-y-1.5 text-muted">
              <li>• Upload authorization / chain-of-title evidence</li>
              <li>• Upload a private Bridge screener</li>
              <li>• Upload the approved master and artwork</li>
              <li>• Complete QC and Legal review</li>
            </ul>
          </div>
          <Button className="w-full" onClick={() => void navigate({ to: "/title/$id", params: { id: submittedTitleId } })}>
            Open title workspace
          </Button>
        </div>
      </main>
    );
  }

  if (sessionQ.isError) {
    async function retrySession() {
      if (retrying) return;
      setRetrying(true);
      setError(null);
      try {
        await retryWorkspaceSession({
          checkUser: () => supabase.auth.getUser(),
          refetch: async () => { const result = await sessionQ.refetch(); if (result.error) throw result.error; },
          signIn: async () => { await supabase.auth.signOut({ scope: "local" }).catch(() => undefined); void navigate({ to: "/login", replace: true }); },
        });
      } catch {
        setError("Bridge could not load onboarding. Please try again shortly.");
      } finally {
        setRetrying(false);
      }
    }
    return (
      <main className="grid min-h-screen place-items-center bg-bg p-6">
        <div className="w-full max-w-sm space-y-4 rounded-2xl border border-line bg-surface p-6">
          <BrandMark />
          <h1 className="font-display text-2xl">Could not load Bridge</h1>
          <p className="text-sm leading-relaxed text-muted">Retry without clearing your session.</p>
          {error ? <p role="alert" className="text-sm text-accent">{error}</p> : null}
          {diagnosticId ? <p className="text-xs text-muted">Diagnostic reference: <code>{diagnosticId}</code>. For technical details, open browser DevTools → Console and find “Bridge client diagnostic”. No session reset was performed.</p> : null}
          <Button type="button" disabled={retrying} className="w-full" onClick={() => void retrySession()}>{retrying ? "Checking…" : "Retry"}</Button>
        </div>
      </main>
    );
  }

  function toggle(setter: (next: string[]) => void, current: string[], value: string, checked: boolean) {
    setter(checked ? [...current, value] : current.filter((item) => item !== value));
  }

  async function onCreateWorkspaceOnly() {
    if (unsupportedSignupRole) {
      setError("This account type needs an invitation or support review. Please contact Crayons Bridge before continuing.");
      return;
    }
    if (!displayName.trim()) {
      setError("Enter your name to create your Bridge workspace.");
      return;
    }
    if (accountType === "studio" && !organizationName.trim()) {
      setError("Enter your studio or company name to continue.");
      return;
    }
    if (submitInFlight.current) return;
    submitInFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      let inviteToken: string | undefined;
      try { inviteToken = localStorage.getItem("bridge-invite") ?? undefined; } catch { /* ignore */ }
      const onboarded = await completeOnboarding({
        data: {
          displayName: displayName.trim(),
          accountType,
          organizationName: accountType === "studio" ? organizationName.trim() : undefined,
          inviteToken,
        },
      });
      try { localStorage.removeItem("bridge-invite"); } catch { /* ignore */ }
      void navigate({ to: (onboarded.home || (accountType === "buyer" ? "/buyer" : "/creator")) as never, replace: true });
    } catch (err) {
      setError(publicOnboardingError(err));
    } finally {
      submitInFlight.current = false;
      setBusy(false);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (unsupportedSignupRole) {
      setError("This account type needs an invitation or support review. Please contact Crayons Bridge before continuing.");
      return;
    }
    if (submitInFlight.current) return;
    submitInFlight.current = true;
    setBusy(true);
    setError(null);

    try {
      let inviteToken: string | undefined;
      try { inviteToken = localStorage.getItem("bridge-invite") ?? undefined; } catch { /* ignore */ }

      const onboarded = await completeOnboarding({
        data: {
          displayName: displayName.trim(),
          accountType,
          organizationName: accountType === "studio" ? organizationName.trim() : undefined,
          inviteToken,
        },
      });
      const effectiveType = onboarded.profile?.accountType ?? accountType;
      if (inviteToken || effectiveType === "buyer" || effectiveType === "investor") {
        try { localStorage.removeItem("bridge-invite"); } catch { /* ignore */ }
        void navigate({ to: (onboarded.home || "/buyer") as never, replace: true });
        return;
      }

      if (!titleName.trim()) throw new Error("Title name is required");
      if (synopsis.trim().length < 20) throw new Error("Add a synopsis of at least 20 characters");
      if (!territories.length || !rightsLanguages.length || !media.length || !destinations.length) {
        throw new Error("Select at least one value in each rights package group");
      }
      if (!windowStart || !windowEnd) throw new Error("Rights window start and end are required");
      if (!authorizationAttested) throw new Error("Confirm that you have authority to license the submitted rights");
      if (!authorizationEvidenceType) throw new Error("Select the authorization evidence you will provide");
      if (new Date(windowEnd) <= new Date(windowStart)) throw new Error("Rights window end must be after start");

      const result = await createTitle({
        data: {
          name: titleName.trim(),
          originalTitle: originalTitle.trim() || undefined,
          contentType,
          language,
          additionalLanguages,
          year: year ? Number(year) : undefined,
          runtimeMinutes: runtimeMinutes ? Number(runtimeMinutes) : undefined,
          synopsis: synopsis.trim(),
          countryOfOrigin: countryOfOrigin.trim() || undefined,
          releaseDate: releaseDate || undefined,
          director: director.trim() || undefined,
          producer: producer.trim() || undefined,
          territories,
          rightsLanguages,
          media,
          windowStart: new Date(windowStart).toISOString(),
          windowEnd: new Date(windowEnd).toISOString(),
          exclusivity,
          sublicensingAllowed,
          promotionalRights,
          rightsBasis,
          authorizationAttested,
          authorizationEvidenceType,
          publicSubmission: true,
          screenerAccess: "SCREENER_PENDING",
          intendedDestinations: destinations,
        },
      });

      setSubmittedTitleId(result.title.id);
      try { localStorage.removeItem("bridge-invite"); } catch { /* ignore */ }
    } catch (err) {
      setError(publicOnboardingError(err));
    } finally {
      submitInFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-bg p-5 sm:p-8">
      <form onSubmit={(e) => void onSubmit(e)} className="mx-auto max-w-4xl space-y-6 rounded-2xl border border-line bg-surface p-6 sm:p-8">
        <div className="flex items-start justify-between gap-5">
          <div>
            <BrandMark />
            <h1 className="mt-5 font-display text-3xl font-semibold tracking-tight">Create your Crayons Bridge workspace</h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
              Set up your account first. Title submission is optional and can be completed later from your workspace.
            </p>
          </div>
          <span className="hidden rounded-full border border-line bg-elevated px-3 py-1 text-xs text-muted sm:inline-flex">StreamVista OPC Pvt Ltd.</span>
        </div>

        <section className="space-y-4 rounded-2xl border border-line p-5">
          <div>
            <h2 className="font-display text-xl font-semibold">1. Account</h2>
            <p className="mt-1 text-xs text-muted">Legal owner: StreamVista OPC Pvt Ltd. Product: Crayons Bridge.</p>
          </div>
          {unsupportedSignupRole ? (
            <div role="alert" className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-fg">
              This signup link contains a role that is not available through public onboarding. No role has been granted. <Link to="/contact" className="font-semibold underline">Contact Bridge</Link> to request the correct workspace.
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-sm font-medium">Your name *
              <input required value={displayName} onChange={(e) => setDisplayName(e.target.value)} autoComplete="name" className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5" />
            </label>
            <label className="text-sm font-medium">Account type *
              <select value={accountType} onChange={(e) => setAccountType(e.target.value as PublicAccountType)} className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5">
                {(Object.keys(ACCOUNT_LABELS) as PublicAccountType[]).map((type) => <option key={type} value={type}>{ACCOUNT_LABELS[type]}</option>)}
              </select>
            </label>
          </div>
          {accountType === "studio" ? (
            <label className="block text-sm font-medium">Studio / company name *
              <input required value={organizationName} onChange={(e) => setOrganizationName(e.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5" />
            </label>
          ) : null}
          <div className="flex flex-col gap-2 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted">You can add titles, rights details and delivery information after your workspace is created.</p>
            <Button type="button" disabled={busy || unsupportedSignupRole} onClick={() => void onCreateWorkspaceOnly()} className="h-11 shrink-0 rounded-full px-6 font-semibold">
              {busy ? "Creating workspace…" : accountType === "buyer" ? "Enter Bridge" : "Create workspace"}
            </Button>
          </div>
        </section>

        {accountType === "buyer" ? (
          <section className="rounded-2xl border border-line bg-elevated p-5">
            <h2 className="font-display text-xl font-semibold">Buyer access</h2>
            <p className="mt-2 text-sm text-muted">Buyer accounts discover and license titles. Rights-holder submissions are limited to Independent Creator and Studio / Company accounts.</p>
          </section>
        ) : (
          <>
            <section className="space-y-4 rounded-2xl border border-line p-5">
              <div><h2 className="font-display text-xl font-semibold">2. Title</h2><p className="mt-1 text-xs text-muted">Use structured fields; only the title synopsis remains free text.</p></div>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="text-sm font-medium">Title name *
                  <input required value={titleName} onChange={(e) => setTitleName(e.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5" />
                </label>
                <label className="text-sm font-medium">Original / local title
                  <input value={originalTitle} onChange={(e) => setOriginalTitle(e.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5" />
                </label>
                <label className="text-sm font-medium">Content type *
                  <select value={contentType} onChange={(e) => setContentType(e.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5">
                    {BRIDGE_LOOP_LANES.map((lane) => <option key={lane.id} value={lane.loopType}>{lane.label}</option>)}
                  </select>
                </label>
                <label className="text-sm font-medium">Original language *
                  <select value={language} onChange={(e) => setLanguage(e.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5">{LANGUAGES.map((item) => <option key={item}>{item}</option>)}</select>
                </label>
                <label className="text-sm font-medium">Release year
                  <input type="number" min="1895" max="2100" value={year} onChange={(e) => setYear(e.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5" />
                </label>
                <label className="text-sm font-medium">Runtime (minutes)
                  <input type="number" min="1" max="600" value={runtimeMinutes} onChange={(e) => setRuntimeMinutes(e.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5" />
                </label>
              </div>
              <CheckGroup label="Additional languages" values={LANGUAGES} selected={additionalLanguages} onChange={(v, c) => toggle(setAdditionalLanguages, additionalLanguages, v, c)} />
              <label className="block text-sm font-medium">Synopsis *
                <textarea required minLength={20} maxLength={4000} rows={5} value={synopsis} onChange={(e) => setSynopsis(e.target.value)} className="mt-1.5 w-full rounded-xl border border-line-strong bg-elevated px-3.5 py-3" />
              </label>
              <div className="grid gap-4 sm:grid-cols-3">
                <label className="text-sm font-medium">Country of origin
                  <input value={countryOfOrigin} onChange={(e) => setCountryOfOrigin(e.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5" />
                </label>
                <label className="text-sm font-medium">Release date
                  <input type="date" value={releaseDate} onChange={(e) => setReleaseDate(e.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5" />
                </label>
                <label className="text-sm font-medium">Director
                  <input value={director} onChange={(e) => setDirector(e.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5" />
                </label>
              </div>
              <label className="block text-sm font-medium">Producer
                <input value={producer} onChange={(e) => setProducer(e.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5" />
              </label>
            </section>

            <section className="space-y-4 rounded-2xl border border-line p-5">
              <div><h2 className="font-display text-xl font-semibold">3. Rights package</h2><p className="mt-1 text-xs text-muted">These controls define what a buyer may license. No open-ended rights description is accepted.</p></div>
              <CheckGroup label="Territories" values={TERRITORIES} selected={territories} onChange={(v, c) => toggle(setTerritories, territories, v, c)} required />
              <CheckGroup label="Rights languages" values={LANGUAGES} selected={rightsLanguages} onChange={(v, c) => toggle(setRightsLanguages, rightsLanguages, v, c)} required />
              <CheckGroup label="Exploitation / media" values={MEDIA} selected={media} onChange={(v, c) => toggle(setMedia, media, v, c)} required />
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="text-sm font-medium">Rights window starts *
                  <input required type="datetime-local" value={windowStart} onChange={(e) => setWindowStart(e.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5" />
                </label>
                <label className="text-sm font-medium">Rights window ends *
                  <input required type="datetime-local" value={windowEnd} onChange={(e) => setWindowEnd(e.target.value)} className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5" />
                </label>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <label className="text-sm font-medium">Exclusivity *
                  <select value={exclusivity} onChange={(e) => setExclusivity(e.target.value as "EXCLUSIVE" | "NON_EXCLUSIVE")} className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5"><option value="NON_EXCLUSIVE">Non-exclusive</option><option value="EXCLUSIVE">Exclusive</option></select>
                </label>
                <label className="text-sm font-medium">Sublicensing *
                  <select value={String(sublicensingAllowed)} onChange={(e) => setSublicensingAllowed(e.target.value === "true")} className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5"><option value="false">Not allowed</option><option value="true">Allowed</option></select>
                </label>
                <label className="text-sm font-medium">Promotional rights *
                  <select value={String(promotionalRights)} onChange={(e) => setPromotionalRights(e.target.value === "true")} className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5"><option value="true">Included</option><option value="false">Not included</option></select>
                </label>
              </div>
            </section>

            <section className="space-y-4 rounded-2xl border border-line p-5">
              <div><h2 className="font-display text-xl font-semibold">4. Authorization & access</h2><p className="mt-1 text-xs text-muted">Attestation starts the legal review. It does not replace documentary evidence.</p></div>
              <label className="text-sm font-medium">Rights basis *
                <select value={rightsBasis} onChange={(e) => setRightsBasis(e.target.value as typeof rightsBasis)} className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5">
                  <option value="OWNER">I am the rights owner</option>
                  <option value="EXCLUSIVE_LICENSEE">Exclusive licensee</option>
                  <option value="AUTHORIZED_DISTRIBUTOR">Authorized distributor</option>
                  <option value="PRODUCER_AUTHORITY">Producer authority</option>
                </select>
              </label>
              <label className="block text-sm font-medium">Authorization evidence to provide *
                <select required value={authorizationEvidenceType} onChange={(e) => setAuthorizationEvidenceType(e.target.value as typeof authorizationEvidenceType)} className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5">
                  <option value="">Choose evidence type</option>
                  <option value="RIGHTS_AGREEMENT">Rights agreement</option>
                  <option value="CHAIN_OF_TITLE">Chain-of-title documents</option>
                  <option value="AUTHORIZATION_LETTER">Authorization letter</option>
                  <option value="DISTRIBUTION_AGREEMENT">Distribution agreement</option>
                  <option value="OTHER">Other supporting evidence</option>
                </select>
                <span className="mt-1 block text-xs text-muted">This records the evidence type you intend to provide; it does not mark the document as uploaded or verified.</span>
              </label>
              <label className="flex items-start gap-3 rounded-xl border border-line bg-elevated p-4 text-sm">
                <input required type="checkbox" checked={authorizationAttested} onChange={(e) => setAuthorizationAttested(e.target.checked)} className="mt-0.5 accent-current" />
                <span>I confirm that I am authorized to submit and license the selected rights. I understand Bridge will require supporting authorization / chain-of-title evidence before Licensing Ready.</span>
              </label>
              <label className="text-sm font-medium">Screener upload
                <select value="SCREENER_PENDING" disabled className="mt-1.5 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3.5">
                  <option value="SCREENER_PENDING">Upload after submission in the private title workspace</option>
                </select>
                <span className="mt-1 block text-xs text-muted">No screener file is uploaded by this form. The submission remains pending until a private asset is uploaded and verified.</span>
              </label>
              <CheckGroup label="Intended delivery destinations" values={DESTINATIONS} selected={destinations} onChange={(v, c) => toggle(setDestinations, destinations, v, c)} required />
            </section>
          </>
        )}

        {error ? <div role="alert" className="rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-600 dark:text-red-400">{error}</div> : null}
        <div className="flex flex-col gap-3 border-t border-line pt-5 sm:flex-row sm:items-center sm:justify-between">
          {accountType !== "buyer" ? (() => {
          const missing: string[] = [];
          if (!displayName.trim()) missing.push("Your name");
          if (accountType === "studio" && !organizationName.trim()) missing.push("Studio / company name");
          if (!titleName.trim()) missing.push("Title name");
          if (synopsis.trim().length < 20) missing.push("Synopsis (at least 20 characters)");
          if (!territories.length) missing.push("Territories");
          if (!rightsLanguages.length) missing.push("Rights languages");
          if (!media.length) missing.push("Exploitation / media");
          if (!destinations.length) missing.push("Delivery destinations");
          if (!windowStart || !windowEnd) missing.push("Rights window dates");
          if (!authorizationEvidenceType) missing.push("Authorization evidence type");
          if (!authorizationAttested) missing.push("Authority confirmation");
          return (
            <div className="rounded-xl border border-line bg-elevated p-4 text-sm" aria-live="polite">
              <p className="font-semibold">{missing.length ? "Still needed before you submit" : "Ready to submit"}</p>
              {missing.length ? (
                <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">{missing.map((item) => <li key={item}>{item}</li>)}</ul>
              ) : (
                <p className="mt-1 text-muted">Everything required is filled in. After submission, Super Admin reviews it and you will be asked to accept the Loop terms before publishing.</p>
              )}
            </div>
          );
        })() : null}
        <p className="text-xs leading-relaxed text-muted">© 2026 StreamVista OPC Pvt Ltd. Crayons Bridge is the media supply chain, rights and licensing control plane.</p>
          {accountType !== "buyer" ? (
            <Button type="button" variant="outline" disabled={busy} onClick={() => void onCreateWorkspaceOnly()} className="h-11 rounded-full px-6 font-semibold">
              {busy ? "Creating…" : "Create workspace without submitting a title"}
            </Button>
          ) : null}
          <Button type="submit" disabled={busy} className="h-11 rounded-full px-6 font-semibold">{busy ? "Submitting…" : accountType === "buyer" ? "Enter Bridge" : "Submit title for review"}</Button>
        </div>
      </form>
    </main>
  );
}
