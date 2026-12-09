import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  getFinishedFilmSubmissionStatus,
  saveTitleSubmissionDeclaration,
  submitFinishedFilmForReview,
} from "@/lib/bridge/submissions";

const AUTHORITY_OPTIONS = [
  ["RIGHTS_OWNER", "Rights owner"],
  ["PRODUCER", "Producer / production company"],
  ["AUTHORIZED_REPRESENTATIVE", "Authorized representative"],
  ["DISTRIBUTOR_SALES_AGENT", "Distributor / sales agent"],
  ["LICENSEE_WITH_ONWARD_RIGHTS", "Licensee with onward rights"],
  ["OTHER", "Other (explain in uploaded evidence)"],
] as const;
const EVIDENCE_OPTIONS = [
  ["RIGHTS_AGREEMENT", "Rights agreement"],
  ["CHAIN_OF_TITLE", "Chain of title"],
  ["AUTHORIZATION_LETTER", "Authorization letter"],
  ["DISTRIBUTION_AGREEMENT", "Distribution agreement"],
  ["OTHER", "Other supporting evidence"],
] as const;

export function FinishedFilmSubmissionCard({ titleId }: { titleId: string }) {
  const queryClient = useQueryClient();
  const queryKey = ["finished-film-submission", titleId] as const;
  const query = useQuery({
    queryKey,
    queryFn: () => getFinishedFilmSubmissionStatus({ data: { titleId } }),
    retry: 1,
  });
  const [authorityType, setAuthorityType] = useState<(typeof AUTHORITY_OPTIONS)[number][0]>("RIGHTS_OWNER");
  const [evidenceType, setEvidenceType] = useState<(typeof EVIDENCE_OPTIONS)[number][0]>("CHAIN_OF_TITLE");
  const [confirmed, setConfirmed] = useState(false);
  const [buyerChannel, setBuyerChannel] = useState("Open to qualified buyers");
  const [screenerMode, setScreenerMode] = useState<"NONE" | "PRIVATE_BRIDGE" | "SECURE_EXTERNAL">("NONE");
  const [screenerUrl, setScreenerUrl] = useState("");

  useEffect(() => {
    const current = query.data;
    if (!current || current.submissionStatus === "SUBMITTED") return;
    if (current.authorityType) setAuthorityType(current.authorityType as (typeof AUTHORITY_OPTIONS)[number][0]);
    if (current.authorizationEvidenceType) setEvidenceType(current.authorizationEvidenceType as (typeof EVIDENCE_OPTIONS)[number][0]);
    setConfirmed(Boolean(current.authorizationConfirmed));
  }, [query.data]);

  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const save = useMutation({
    mutationFn: () => saveTitleSubmissionDeclaration({
      data: {
        titleId,
        authorityType,
        authorizationEvidenceType: evidenceType,
        authorizationConfirmed: true,
        buyerChannels: buyerChannel.trim() ? [buyerChannel.trim()] : [],
        screenerMode,
        screenerUrl: screenerUrl.trim() || undefined,
      },
    }),
    onSuccess: async () => { await refresh(); },
  });
  const submit = useMutation({
    mutationFn: () => submitFinishedFilmForReview({ data: { titleId } }),
    onSuccess: async () => { await refresh(); },
  });
  const current = query.data;
  const alreadySubmitted = current?.submissionStatus === "SUBMITTED";

  return (
    <section className="space-y-4 rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <div>
        <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-accent">Owner-led Finished Film submission</p>
        <h2 className="mt-1 font-display text-xl font-semibold">Complete and submit the film package</h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted">
          This is the existing title record. Save the owner's authority declaration, upload the actual master and poster in Files, and upload every required ownership document in the private evidence checklist. Bridge issues a receipt only after it verifies all of these items.
        </p>
      </div>

      {query.isPending ? <p className="text-sm text-muted">Checking submission readiness…</p> : null}
      {query.isError ? (
        <p role="alert" className="rounded-lg border border-line p-3 text-sm">
          Submission status unavailable: {query.error.message}
        </p>
      ) : null}

      {alreadySubmitted ? (
        <div className="rounded-xl border border-line bg-elevated p-4">
          <p className="text-sm font-semibold">Finished Film package received</p>
          <p className="mt-1 text-sm text-muted">Bridge receipt: <strong>{current?.receiptReference ?? "Receipt reference unavailable"}</strong></p>
          <p className="mt-2 text-xs leading-relaxed text-muted">
            Receipt confirms intake only. It does not approve QC, Legal, Rights or publication. Crayons Loop remains blocked until Bridge separately authorizes this title.
          </p>
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">
              Your authority to submit
              <select value={authorityType} onChange={(event) => setAuthorityType(event.target.value as typeof authorityType)} className="h-10 rounded-lg border border-line bg-elevated px-3">
                {AUTHORITY_OPTIONS.map(([value,label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-sm">
              Ownership / authorization evidence type
              <select value={evidenceType} onChange={(event) => setEvidenceType(event.target.value as typeof evidenceType)} className="h-10 rounded-lg border border-line bg-elevated px-3">
                {EVIDENCE_OPTIONS.map(([value,label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-sm sm:col-span-2">
              Intended buyer / distribution channel
              <input value={buyerChannel} onChange={(event) => setBuyerChannel(event.target.value)} className="h-10 rounded-lg border border-line bg-elevated px-3" />
            </label>
            <label className="grid gap-1 text-sm">
              Screener availability
              <select value={screenerMode} onChange={(event) => setScreenerMode(event.target.value as typeof screenerMode)} className="h-10 rounded-lg border border-line bg-elevated px-3">
                <option value="NONE">Not available yet</option>
                <option value="PRIVATE_BRIDGE">Private Bridge screener</option>
                <option value="SECURE_EXTERNAL">Secure external screener</option>
              </select>
            </label>
            {screenerMode === "SECURE_EXTERNAL" ? (
              <label className="grid gap-1 text-sm">
                Secure screener URL
                <input type="url" value={screenerUrl} onChange={(event) => setScreenerUrl(event.target.value)} className="h-10 rounded-lg border border-line bg-elevated px-3" />
              </label>
            ) : null}
          </div>
          <label className="flex items-start gap-3 rounded-xl border border-line p-3 text-sm">
            <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-1" />
            <span>I confirm that this account is the rightful Studio or Creator owner, is authorized to submit this film, and that the declaration is accurate. Supporting proof will be independently reviewed.</span>
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={!confirmed || save.isPending || current?.titleStatus !== "DRAFT"} onClick={() => save.mutate()}>
              {save.isPending ? "Saving…" : "Save owner declaration"}
            </Button>
            <Button type="button" disabled={!current?.ready || submit.isPending || current?.submissionStatus !== "DRAFT"} onClick={() => submit.mutate()}>
              {submit.isPending ? "Submitting…" : "Submit completed package"}
            </Button>
          </div>
          {save.isError ? <p role="alert" className="text-sm text-red-600">{save.error.message}</p> : null}
          {submit.isError ? <p role="alert" className="text-sm text-red-600">{submit.error.message}</p> : null}
          {current ? (
            <div className="rounded-xl border border-line p-4">
              <p className="text-sm font-semibold">Pre-submission checks</p>
              <ul className="mt-2 space-y-2 text-sm">
                <li>{current.authorizationConfirmed ? "✓" : "○"} Owner authority declaration saved</li>
                <li>{current.verifiedMasterAndPoster ? "✓" : "○"} Actual film master and poster uploaded and verified</li>
                <li>{current.ownershipEvidenceRequired > 0 && current.ownershipEvidenceReceived === current.ownershipEvidenceRequired ? "✓" : "○"} Private ownership evidence received ({current.ownershipEvidenceReceived}/{current.ownershipEvidenceRequired})</li>
              </ul>
              {current.blockers.length ? (
                <div className="mt-3 space-y-1 text-xs leading-relaxed text-muted">
                  {current.blockers.map((blocker: string) => <p key={blocker}>• {blocker}</p>)}
                </div>
              ) : (
                <p className="mt-3 text-xs text-muted">All pre-submission requirements are met. Submit to generate the genuine Bridge receipt.</p>
              )}
            </div>
          ) : null}
          <p className="text-xs leading-relaxed text-muted">
            Saving a declaration does not create a receipt. All media and legal documents are uploaded into private, title-scoped OCI storage. Super Admin cannot create a receipt on the owner's behalf.
          </p>
        </>
      )}
    </section>
  );
}
