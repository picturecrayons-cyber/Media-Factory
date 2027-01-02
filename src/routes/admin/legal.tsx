import { useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import {
  approveBridgeDigitalLicense,
  attachTeluguRightsEvidence,
  getLegalDeskOverview,
  recordBridgeLegalEvidenceReview,
  requestLegalEvidenceDocumentDownload,
} from "@/lib/bridge/title-licensing";

export const Route = createFileRoute("/admin/legal")({
  component: Page,
  validateSearch: (search: Record<string, unknown>): { titleId?: string } => ({
    titleId: typeof search.titleId === "string" ? search.titleId : undefined,
  }),
});

type DocumentRow = {
  id: string; fileName: string; documentType: string; evidenceType: string;
  status: string; revokedAt: string | null; verifiedAt: string | null;
  ownerScopeValid: boolean; latestDecision: string | null;
  reviewedAt: string | null; reviewerUserId: string | null;
};
type GrantRow = {
  id: string; status: string; territories: string[]; languages: string[];
  windowStart: string | null; windowEnd: string | null; exclusivity: string;
  evidence: Array<{ type?: string; language?: string; documentId?: string }>;
};
type LegalTitle = {
  id: string; name: string; status: string; language: string;
  license_id: string | null; license_status: string | null;
  rights_grant_id: string | null; license_effective_at: string | null; license_expires_at: string | null;
  owner_accepted_at: string | null; legal_status: string | null;
  qc_status: string | null; qc_reviewed_at: string | null;
  documents: DocumentRow[]; grants: GrantRow[];
};

function Page() {
  return <RequireBridge allow="legal">{(actor) => (
    <BridgeShell actor={actor} title="Legal Clearance Desk">
      <LegalDesk isSuperAdmin={actor.internalRole === "super_admin"} actorRoleCanReview={actor.internalRole === "legal_reviewer"} />
    </BridgeShell>
  )}</RequireBridge>;
}

function LegalDesk({ isSuperAdmin, actorRoleCanReview }: { isSuperAdmin: boolean; actorRoleCanReview: boolean }) {
  const queryClient = useQueryClient();
  const search = Route.useSearch();
  const [selectedId, setSelectedId] = useState(search.titleId ?? "");
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [soloLegal, setSoloLegal] = useState(false);
  const [reviewReason, setReviewReason] = useState("");
  const [reviewConfirmed, setReviewConfirmed] = useState(false);
  const [teluguDocumentId, setTeluguDocumentId] = useState("");
  const [teluguReason, setTeluguReason] = useState("");
  const [teluguConfirmed, setTeluguConfirmed] = useState(false);
  const [error, setError] = useState("");
  const overview = useQuery({
    queryKey: ["bridge-legal-desk"],
    queryFn: () => getLegalDeskOverview({ data: {} }),
    retry: false,
  });
  const review = useMutation({
    mutationFn: (input: { titleId: string; documentId: string; decision: "ACCEPTED_AS_EVIDENCE" | "REQUEST_CHANGES"; reason: string }) =>
      recordBridgeLegalEvidenceReview({ data: { ...input, reviewedConfirmation: true } }),
    onSuccess: async () => {
      setError("");
      setReviewReason("");
      setReviewConfirmed(false);
      await queryClient.invalidateQueries({ queryKey: ["bridge-legal-desk"] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Evidence review failed."),
  });
  const attachTelugu = useMutation({
    mutationFn: (input: { grantId: string; documentId: string; reason: string }) =>
      attachTeluguRightsEvidence({ data: { ...input, confirmation: true } }),
    onSuccess: async () => {
      setError("");
      setTeluguReason("");
      setTeluguDocumentId("");
      setTeluguConfirmed(false);
      await queryClient.invalidateQueries({ queryKey: ["bridge-legal-desk"] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Telugu rights evidence could not be attached."),
  });
  const clearance = useMutation({
    mutationFn: (input: { licenseId: string; note: string; soloOperatorLegalMode: boolean }) =>
      approveBridgeDigitalLicense({ data: { ...input, legalConfirmation: true } }),
    onSuccess: async () => {
      setError("");
      setReason("");
      setConfirmed(false);
      setSoloLegal(false);
      await queryClient.invalidateQueries({ queryKey: ["bridge-legal-desk"] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Legal clearance failed."),
  });

  const titles = (overview.data?.titles ?? []) as LegalTitle[];
  const active = titles.find((item) => item.id === (selectedId || titles[0]?.id)) ?? null;
  const preflight = useMemo(() => {
    if (!active) return [];
    const docs = active.documents ?? [];
    const agreementDocs = docs.filter((d) => ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(d.evidenceType));
    const chainDocs = docs.filter((d) => d.evidenceType === "OWNERSHIP_CHAIN_OF_TITLE");
    const verifiedAgreement = agreementDocs.some((d) => d.status === "VERIFIED" && !d.revokedAt && d.ownerScopeValid);
    const verifiedChain = chainDocs.some((d) => d.status === "VERIFIED" && !d.revokedAt && d.ownerScopeValid);
    const acceptedAgreement = agreementDocs.some((d) => d.status === "VERIFIED" && !d.revokedAt && d.ownerScopeValid && d.latestDecision === "ACCEPTED_AS_EVIDENCE");
    const acceptedChain = chainDocs.some((d) => d.status === "VERIFIED" && !d.revokedAt && d.ownerScopeValid && d.latestDecision === "ACCEPTED_AS_EVIDENCE");
    const grant = (active.grants ?? []).find((g) => g.id === active.rights_grant_id);
    const teluguInScope = Boolean(grant && (grant.languages ?? []).some((language) =>
      ["telugu", "all", "all_languages", "*"].includes(language.trim().toLowerCase())
    ));
    const teluguEvidence = grant?.evidence?.find((entry) =>
      entry.type === "TELUGU_RIGHTS_CONFIRMATION" && entry.language?.trim().toLowerCase() === "telugu" && entry.documentId
    );
    const teluguDocument = teluguEvidence?.documentId
      ? docs.find((doc) => doc.id === teluguEvidence.documentId && doc.evidenceType === "OTHER" && doc.documentType === "OTHER")
      : undefined;
    const teluguEvidenceStatus = !teluguInScope ? "PASS"
      : !teluguEvidence || !teluguDocument ? "UNLINKED"
      : teluguDocument.status !== "VERIFIED" || teluguDocument.revokedAt || !teluguDocument.ownerScopeValid ? "UNVERIFIED"
      : soloLegal || teluguDocument.latestDecision === "ACCEPTED_AS_EVIDENCE" ? "PASS"
      : "BLOCKED";
    const now = Date.now();
    const licenceStartAt = active.license_effective_at ? new Date(active.license_effective_at).getTime() : NaN;
    const licenceEndAt = active.license_expires_at ? new Date(active.license_expires_at).getTime() : NaN;
    const licenceTermStatus = !Number.isFinite(licenceStartAt) || !Number.isFinite(licenceEndAt)
      ? "BLOCKED" : licenceEndAt <= now ? "EXPIRED" : licenceStartAt > now ? "BLOCKED" : "PASS";
    const startAt = grant?.windowStart ? new Date(grant.windowStart).getTime() : NaN;
    const endAt = grant?.windowEnd ? new Date(grant.windowEnd).getTime() : NaN;
    const grantWindowValid = Boolean(grant && Number.isFinite(startAt) && Number.isFinite(endAt) && startAt < endAt && endAt > now);
    const overlapping = Boolean(grant && (active.grants ?? []).some((other) => {
      if (other.id === grant.id || !["DRAFT", "VALID"].includes(other.status) || !["DRAFT", "VALID"].includes(grant.status)) return false;
      const grantStart = grant.windowStart ? new Date(grant.windowStart).getTime() : Number.NEGATIVE_INFINITY;
      const grantEnd = grant.windowEnd ? new Date(grant.windowEnd).getTime() : Number.POSITIVE_INFINITY;
      const otherStart = other.windowStart ? new Date(other.windowStart).getTime() : Number.NEGATIVE_INFINITY;
      const otherEnd = other.windowEnd ? new Date(other.windowEnd).getTime() : Number.POSITIVE_INFINITY;
      const timeOverlap = grantStart < otherEnd && grantEnd > otherStart;
      const territoryOverlap = (grant.territories ?? []).some((v) => (other.territories ?? []).includes(v) || ["WORLDWIDE", "*"].includes(v) || (other.territories ?? []).some((x) => ["WORLDWIDE", "*"].includes(x)));
      const languageOverlap = (grant.languages ?? []).some((v) => (other.languages ?? []).includes(v) || ["ALL", "ALL_LANGUAGES", "*"].includes(v) || (other.languages ?? []).some((x) => ["ALL", "ALL_LANGUAGES", "*"].includes(x)));
      return timeOverlap && territoryOverlap && languageOverlap;
    }));
    const evidenceOutcome = (candidates: DocumentRow[], verified: boolean): "PASS" | "UNLINKED" | "UNVERIFIED" | "BLOCKED" => {
      if (!candidates.length) return "UNLINKED";
      if (verified) return "PASS";
      if (candidates.some((d) => d.status === "VERIFIED" && !d.revokedAt && !d.ownerScopeValid)) return "BLOCKED";
      if (candidates.some((d) => d.revokedAt || d.status === "REVOKED")) return "BLOCKED";
      return "UNVERIFIED";
    };
    const windowOutcome = !grant ? "BLOCKED" : !Number.isFinite(endAt) || endAt <= now ? "EXPIRED" : grantWindowValid ? "PASS" : "BLOCKED";
    return [
      { label: "Owner acceptance", status: active.license_status === "OWNER_ACCEPTED" ? "PASS" : "BLOCKED", detail: active.license_status ?? "No accepted licence" },
      { label: "Owner-accepted licence term", status: licenceTermStatus, detail: licenceTermStatus === "PASS" ? "Licence is currently effective" : licenceTermStatus === "EXPIRED" ? "Owner-accepted licence has expired" : "Licence effective or expiry date is missing / not yet effective" },
      { label: "Executed agreement", status: evidenceOutcome(agreementDocs, verifiedAgreement), detail: verifiedAgreement ? "Verified, title-linked and owner-scoped" : "Missing, unverified, revoked, unlinked or outside title-owner scope" },
      { label: "Chain of title", status: evidenceOutcome(chainDocs, verifiedChain), detail: verifiedChain ? "Verified, title-linked and owner-scoped" : "Missing, unverified, revoked, unlinked or outside title-owner scope" },
      { label: "Linked draft rights grant", status: grant?.status === "DRAFT" ? "PASS" : "BLOCKED", detail: grant ? `${grant.id} · ${grant.status}` : "The selected licence has no linked rights grant" },
      { label: "Grant effective window", status: windowOutcome, detail: grantWindowValid ? "Current window is valid" : "Missing, invalid or expired" },
      { label: "Territory / language overlap", status: overlapping ? "CONFLICT" : "PASS", detail: overlapping ? "Potential overlapping grant detected" : "No overlap found in recorded grants" },
      { label: "Language / territory scope", status: grant && (grant.territories ?? []).length > 0 && (grant.languages ?? []).length > 0 ? "PASS" : "BLOCKED", detail: grant && (grant.territories ?? []).length > 0 && (grant.languages ?? []).length > 0 ? `Languages: ${grant.languages.join(", ")} · Territories: ${grant.territories.join(", ")}` : "Explicit language and territory scope is missing" },
      { label: "Legal evidence assessment", status: soloLegal || (acceptedAgreement && acceptedChain) ? "PASS" : "BLOCKED", detail: soloLegal ? "Solo-Operator Legal mode explicitly selected" : acceptedAgreement && acceptedChain ? "Both required documents accepted by Legal Reviewer" : "Latest accepted legal assessments are missing" },
      { label: "Telugu-specific rights evidence", status: teluguEvidenceStatus, detail: !teluguInScope ? "Not required for this grant scope" : teluguEvidenceStatus === "PASS" ? "Telugu confirmation is linked, verified and reviewed" : "Telugu clearance requires a separately linked, verified Telugu-specific rights confirmation" },
    ];
  }, [active, soloLegal]);
  const ready = preflight.length > 0 && preflight.every((item) => item.status === "PASS");
  const selectedGrant = active?.grants.find((g) => g.id === active.rights_grant_id) ?? null;
  const teluguScopeRequired = Boolean(selectedGrant && selectedGrant.languages.some((language) =>
    ["telugu", "all", "all_languages", "*"].includes(language.trim().toLowerCase())
  ));
  const eligibleTeluguDocuments = (active?.documents ?? []).filter((doc) =>
    doc.evidenceType === "OTHER" && doc.documentType === "OTHER" &&
    doc.status === "VERIFIED" && !doc.revokedAt && doc.ownerScopeValid
  );

  if (overview.isPending) return <p className="text-sm text-muted">Loading assigned legal records…</p>;
  if (overview.isError) return <p role="alert" className="text-sm text-accent">Legal records unavailable. No clearance decision is inferred.</p>;
  if (!titles.length) return <p className="rounded-xl border border-line p-4 text-sm text-muted">No titles are assigned to this Legal Reviewer, or no Bridge titles are available to Super Admin.</p>;

  return <div className="space-y-5">
    <section className="rounded-2xl border border-line bg-surface p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-accent">Bridge-only · evidence and rights review</p>
      <h2 className="mt-1 text-lg font-semibold">Legal Clearance Desk</h2>
      <p className="mt-2 text-sm text-muted">Owner acceptance, Legal clearance, rights-grant validity and Loop publication authorization are separate gates. This desk never publishes to Loop.</p>
      <label className="mt-4 block text-xs text-muted">Assigned title
        <select value={active?.id ?? ""} onChange={(e) => { setSelectedId(e.target.value); setError(""); setTeluguDocumentId(""); setTeluguReason(""); setTeluguConfirmed(false); setSoloLegal(false); setConfirmed(false); setReason(""); }} className="mt-1 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3 text-sm text-fg">
          {titles.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
    </section>
    {active ? <>
      <section className="rounded-2xl border border-line bg-surface p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><h3 className="text-lg font-semibold">{active.name}</h3><p className="text-xs text-muted">{active.id} · {active.language} · Title status: {active.status}</p>
            <p className="text-xs text-muted">QC state: {active.qc_status ?? "Not reviewed"}{active.qc_reviewed_at ? ` · Reviewed ${new Date(active.qc_reviewed_at).toLocaleDateString()}` : ""}</p>
            <p className="text-xs text-muted">Licence record: {active.license_id ?? "Not linked"}{active.owner_accepted_at ? ` · Owner accepted ${new Date(active.owner_accepted_at).toLocaleDateString()}` : ""}</p></div>
          <span className="rounded-full border border-line px-3 py-1 text-xs">Latest Legal Case: {active.legal_status ?? "Pending"}</span>
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold">One-click legal preflight</h4><button type="button" onClick={() => void overview.refetch()} disabled={overview.isFetching} className="rounded-lg border border-line px-3 py-2 text-xs font-semibold disabled:opacity-50">{overview.isFetching ? "Refreshing…" : "Refresh preflight"}</button></div>
        <ul className="mt-3 space-y-2">
          {preflight.map((item) => <li key={item.label} className="flex items-start gap-2 text-sm">
            <span aria-hidden="true" className={item.status === "PASS" ? "text-green-700" : item.status === "CONFLICT" || item.status === "EXPIRED" || item.status === "BLOCKED" ? "text-red-700" : "text-amber-700"}>{item.status}</span>
            <span><strong>{item.label}</strong><span className="block text-xs text-muted">{item.detail}</span></span>
          </li>)}
        </ul>
        <p className="mt-4 text-xs text-muted">Preflight is read-only. Final server authorization repeats evidence, owner, scope, expiry and overlap checks inside a transaction. A recorded language scope is not proof that the executed agreement grants those rights; the actual agreement must be inspected.</p>
      </section>
      <section className="rounded-2xl border border-line bg-surface p-4">
        <h4 className="text-sm font-semibold">Existing rights grants — scope remains separate</h4>
        <div className="mt-3 space-y-2">
          {(active.grants ?? []).map((grant) => <div key={grant.id} className="rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">{grant.status} {grant.id === active.rights_grant_id ? "· linked to owner-accepted licence" : "· separate grant"}</p>
              <span className="text-xs text-muted">{grant.exclusivity}</span>
            </div>
            <p className="mt-1 text-xs text-muted">Languages: {(grant.languages ?? []).join(", ") || "Not specified"}</p>
            <p className="text-xs text-muted">Territories: {(grant.territories ?? []).join(", ") || "Not specified"}</p>
            <p className="text-xs text-muted">Window: {grant.windowStart ?? "Open start"} → {grant.windowEnd ?? "Open end"}</p>
            {grant.evidence?.some((item) => item.type === "TELUGU_RIGHTS_CONFIRMATION") ? <p className="mt-1 text-xs text-muted">Telugu-specific evidence reference attached</p> : null}
          </div>)}
        </div>
      </section>
      <section className="rounded-2xl border border-line bg-surface p-4">
        <h4 className="text-sm font-semibold">Canonical evidence</h4>
        {active.documents.length ? <div className="mt-3 space-y-2">{active.documents.map((doc) => <div key={doc.id} className="rounded-xl border border-line p-3">
          <p className="text-sm font-medium">{doc.fileName}</p>
          <p className="text-xs text-muted">Source document ID: {doc.id}</p>
          <p className="mt-1 text-xs text-muted">{doc.evidenceType} · {doc.status}{doc.revokedAt ? " · REVOKED" : ""}</p>
          <p className="text-xs text-muted">Title-owner scope: {doc.ownerScopeValid ? "Matched" : "Mismatch — clearance blocked"}</p>
          <p className="text-xs text-muted">Latest legal assessment: {doc.latestDecision ?? "Not reviewed"}</p>
          {doc.status === "VERIFIED" && !doc.revokedAt && doc.ownerScopeValid ? <button type="button" onClick={async () => {
            const popup = window.open("about:blank", "_blank");
            if (popup) popup.opener = null;
            try {
              const signed = await requestLegalEvidenceDocumentDownload({ data: { titleId: active.id, documentId: doc.id } });
              if (popup) popup.location.href = signed.url;
              else window.location.assign(signed.url);
            } catch (e) {
              popup?.close();
              setError(e instanceof Error ? e.message : "Could not open the legal evidence document.");
            }
          }} className="mt-2 rounded-lg border border-line px-3 py-2 text-xs font-semibold">Open verified document</button> : null}
          {actorRoleCanReview && doc.status === "VERIFIED" && !doc.revokedAt && doc.ownerScopeValid ? <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" disabled={review.isPending || reviewReason.trim().length < 8 || !reviewConfirmed} onClick={() => review.mutate({ titleId: active.id, documentId: doc.id, decision: "ACCEPTED_AS_EVIDENCE", reason: reviewReason })} className="rounded-lg border border-line px-3 py-2 text-xs font-semibold disabled:opacity-50">Accept as evidence</button>
            <button type="button" disabled={review.isPending || reviewReason.trim().length < 8} onClick={() => review.mutate({ titleId: active.id, documentId: doc.id, decision: "REQUEST_CHANGES", reason: reviewReason })} className="rounded-lg border border-line px-3 py-2 text-xs font-semibold disabled:opacity-50">Request changes</button>
          </div> : null}
        </div>)}</div> : <p className="mt-2 text-sm text-muted">No title-linked creator documents found. Missing documents remain blockers.</p>}
        {actorRoleCanReview ? <>
          <label className="mt-3 block text-xs text-muted">Legal evidence review reason
            <textarea value={reviewReason} onChange={(e) => setReviewReason(e.target.value)} minLength={8} maxLength={2000} rows={3} className="mt-1 w-full rounded-xl border border-line-strong bg-elevated p-3 text-sm text-fg" placeholder="Record what was checked and why…" />
          </label>
          <label className="mt-3 flex items-start gap-2 text-xs"><input type="checkbox" checked={reviewConfirmed} onChange={(e) => setReviewConfirmed(e.target.checked)} />
            I opened and personally inspected this source document before recording my evidence decision.
          </label>
        </> : null}
      </section>
      {isSuperAdmin && teluguScopeRequired && selectedGrant?.status === "DRAFT" ? <section className="rounded-2xl border border-line bg-surface p-4">
        <h4 className="text-sm font-semibold">Telugu-specific rights evidence</h4>
        <p className="mt-1 text-xs text-muted">Telugu clearance needs a separate verified Telugu rights confirmation. This action only attaches evidence to the DRAFT grant; it does not mark the grant VALID or authorize Loop publication.</p>
        <label className="mt-3 block text-xs text-muted">Verified title-linked OTHER document
          <select value={teluguDocumentId} onChange={(e) => setTeluguDocumentId(e.target.value)} className="mt-1 h-11 w-full rounded-xl border border-line-strong bg-elevated px-3 text-sm text-fg">
            <option value="">Choose Telugu rights confirmation</option>
            {eligibleTeluguDocuments.map((doc) => <option key={doc.id} value={doc.id}>{doc.fileName}</option>)}
          </select>
        </label>
        <label className="mt-3 block text-xs text-muted">Evidence reason (minimum 8 characters)
          <textarea value={teluguReason} onChange={(e) => setTeluguReason(e.target.value)} minLength={8} maxLength={2000} rows={3} className="mt-1 w-full rounded-xl border border-line-strong bg-elevated p-3 text-sm text-fg" placeholder="Explain why this document establishes Telugu-language rights…" />
        </label>
        <label className="mt-3 flex items-start gap-2 text-xs"><input type="checkbox" checked={teluguConfirmed} onChange={(e) => setTeluguConfirmed(e.target.checked)} />
          I opened and personally verified that this document specifically covers Telugu rights for this title and grant.
        </label>
        <button type="button" disabled={!teluguDocumentId || !teluguConfirmed || teluguReason.trim().length < 8 || attachTelugu.isPending} onClick={() => attachTelugu.mutate({ grantId: selectedGrant.id, documentId: teluguDocumentId, reason: teluguReason })} className="mt-4 rounded-xl border border-line px-4 py-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40">{attachTelugu.isPending ? "Attaching evidence…" : "Attach Telugu rights evidence"}</button>
        {!eligibleTeluguDocuments.length ? <p className="mt-2 text-xs text-red-700">No verified, title-owner-scoped OTHER documents are available. Telugu clearance remains blocked.</p> : null}
      </section> : null}
      {isSuperAdmin ? <section className="rounded-2xl border border-line bg-surface p-4">
        <h4 className="text-sm font-semibold">Final Legal Clearance</h4>
        <p className="mt-1 text-xs text-muted">Super Admin acts as Legal Reviewer under the Solo-Operator Rule. The audit records the same real user as both acting Legal Reviewer and final Super Admin. No independent reviewer is fabricated.</p>
        <label className="mt-3 block text-xs text-muted">Clearance reason (minimum 8 characters)
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} minLength={8} maxLength={2000} rows={3} className="mt-1 w-full rounded-xl border border-line-strong bg-elevated p-3 text-sm text-fg" placeholder="State the legal basis and evidence reviewed…" />
        </label>
        <label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" checked={soloLegal} onChange={(e) => setSoloLegal(e.target.checked)} />
          I am explicitly acting as Legal Reviewer under the Solo-Operator Rule. The same user identity will be recorded for both roles.
        </label>
        <label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          I confirm that I personally reviewed the executed agreement, ownership chain, rights scope, effective dates and conflicts.
        </label>
        <button type="button" disabled={!ready || active.license_status !== "OWNER_ACCEPTED" || !active.license_id || !confirmed || reason.trim().length < 8 || clearance.isPending} onClick={() => active.license_id && clearance.mutate({ licenseId: active.license_id, note: reason, soloOperatorLegalMode: soloLegal })} className="mt-4 rounded-xl bg-accent px-4 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40">{clearance.isPending ? "Recording clearance…" : "Confirm and clear rights grant"}</button>
        {!ready ? <p className="mt-2 text-xs text-red-700">Clearance is disabled while any preflight check is blocked.</p> : null}
      </section> : null}
      {error ? <p role="alert" className="rounded-xl border border-red-300 p-3 text-sm text-red-700">{error}</p> : null}
      {clearance.isSuccess ? <p role="status" className="rounded-xl border border-line p-3 text-sm">Legal clearance recorded. Loop publication authorization remains a separate, unissued gate.</p> : null}
    </> : null}
  </div>;
}
