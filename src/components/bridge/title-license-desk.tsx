import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getTitleWorkflow } from "@/lib/bridge/workflow";
import {
  acceptBridgeDigitalLicense,
  submitLoopLicense,
  getOwnTitleLicenses,
  listOwnTitleNotifications,
  markOwnTitleNotificationRead,
} from "@/lib/bridge/title-licensing";
import type { BridgeActor } from "@/lib/bridge/session";

export function OwnerTitleLicenseDesk({ actor, titleId }: { actor: BridgeActor; titleId: string }) {
  const qc = useQueryClient();
  const [error, setError] = useState("");
  const [authorityConfirmed, setAuthorityConfirmed] = useState<Record<string, boolean>>({});
  const [agreementAccepted, setAgreementAccepted] = useState<Record<string, boolean>>({});
  const [territories, setTerritories] = useState("");
  const [languages, setLanguages] = useState("");
  const [windowStart, setWindowStart] = useState("");
  const [windowEnd, setWindowEnd] = useState("");
  const [rightsOwnerSharePct, setRightsOwnerSharePct] = useState("");
  const [distributorSharePct, setDistributorSharePct] = useState("");
  const [agreementDocumentId, setAgreementDocumentId] = useState("");
  const [ownershipDocumentId, setOwnershipDocumentId] = useState("");
  const enabled = !actor.internalRole && (actor.accountType === "studio" || actor.accountType === "independent_creator");
  const workflow = useQuery({
    queryKey: ["title-workflow", titleId],
    queryFn: () => getTitleWorkflow({ data: { titleId } }),
    enabled,
  });
  const licenses = useQuery({
    queryKey: ["bridge-owner-licenses", titleId, actor.userId],
    queryFn: () => getOwnTitleLicenses({ data: { titleId } }),
    enabled,
  });
  const verifiedDocuments = (workflow.data?.documents ?? []).filter((document) => document.status === "VERIFIED" && !document.revoked_at);
  const agreementDocuments = verifiedDocuments.filter((document) => ["FINISHED_FILM_AGREEMENT", "DISTRIBUTION_AGREEMENT"].includes(document.document_type));
  const ownershipDocuments = verifiedDocuments.filter((document) => document.document_type === "OWNERSHIP_CHAIN_OF_TITLE");
  const territoryList = territories.split(",").map((value) => value.trim()).filter(Boolean);
  const languageList = languages.split(",").map((value) => value.trim()).filter(Boolean);
  const validWindow = Boolean(windowStart && windowEnd) &&
    Number.isFinite(new Date(windowStart).getTime()) &&
    Number.isFinite(new Date(windowEnd).getTime()) &&
    new Date(windowEnd) > new Date(windowStart) &&
    new Date(windowStart) > new Date();
  const shareTotal = Math.round((Number(rightsOwnerSharePct) + Number(distributorSharePct)) * 100) / 100;
  const canPropose = !licenses.isPending && !licenses.isError &&
    !(licenses.data?.licenses.some((lic) => ["PENDING_OWNER_ACCEPTANCE", "OWNER_ACCEPTED", "APPROVED", "AUTHORIZED", "SUSPENDED"].includes(lic.status)));
  const propose = useMutation({
    mutationFn: () => submitLoopLicense({ data: {
      titleId,
      territories: territoryList,
      languages: languageList,
      windowStart: new Date(`${windowStart}T00:00:00.000Z`).toISOString(),
      windowEnd: new Date(`${windowEnd}T00:00:00.000Z`).toISOString(),
      exclusivity: "NON_EXCLUSIVE",
      agreementReference: agreementDocumentId,
      ownershipReference: ownershipDocumentId,
      rightsOwnerSharePct: Number(rightsOwnerSharePct),
      distributorSharePct: Number(distributorSharePct),
    }}),
    onSuccess: async () => {
      setError("");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["bridge-owner-licenses", titleId, actor.userId] }),
        qc.invalidateQueries({ queryKey: ["title-workflow", titleId] }),
      ]);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Licence proposal failed"),
  });
  const inbox = useQuery({
    queryKey: ["bridge-owner-notifications", actor.userId],
    queryFn: () => listOwnTitleNotifications(),
    enabled,
  });
  const accept = useMutation({
    mutationFn: (input: { licenseId: string; agreementVersion: string }) => acceptBridgeDigitalLicense({
      data: { ...input, authorityConfirmed: true, agreementAccepted: true },
    }),
    onSuccess: async () => {
      setError("");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["bridge-owner-licenses", titleId, actor.userId] }),
        qc.invalidateQueries({ queryKey: ["bridge-owner-notifications", actor.userId] }),
        qc.invalidateQueries({ queryKey: ["title-workflow", titleId] }),
      ]);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Acceptance failed"),
  });
  const markRead = useMutation({
    mutationFn: (notificationId: string) => markOwnTitleNotificationRead({ data: { notificationId } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["bridge-owner-notifications", actor.userId] }),
  });
  if (!enabled) return null;
  return (
    <section className="space-y-4 rounded-xl border border-line bg-surface p-4">
      <div>
        <h2 className="font-semibold">Licensing & notifications</h2>
        <p className="mt-1 text-sm text-muted">Bridge controls title licences and destination publication. An owner acceptance is separate from Bridge's independent rights approval and publication authorization.</p>
      </div>
      {error ? <p role="alert" className="text-sm text-red-500">{error}</p> : null}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Your licence proposals</h3>
        {licenses.isPending ? <p className="text-sm text-muted">Loading licence proposals…</p> : null}
        {licenses.isError ? <p role="alert" className="text-sm">Licence proposals are unavailable.</p> : null}
        {licenses.data?.licenses.map((lic) => (
          <article key={lic.id} className="space-y-2 rounded-lg border border-line p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold">{lic.title_name} · {lic.scope.replaceAll("_", " ")}</p>
              <span className="rounded-full border border-line px-2 py-1 text-xs">{lic.status}</span>
            </div>
            <p className="text-sm text-muted">Digital TVOD · {lic.exclusivity.toLowerCase().replaceAll("_", " ")} · {Number(lic.commercialTerms?.rightsOwnerSharePct ?? lic.revenue_share_percent)}% rights-holder share / {Number(lic.commercialTerms?.distributorSharePct ?? (100 - Number(lic.revenue_share_percent)))}% Loop</p>
            <p className="text-xs text-muted">Territory: {lic.territories.join(", ")} · Language: {lic.languages.join(", ")} · Media: {lic.media.join(", ")}</p>
            <p className="text-xs text-muted">Term: {lic.effective_at} to {lic.expires_at}</p>
            <p className="text-xs text-muted">Agreement version: {lic.agreement_version}</p>
            {lic.status === "PENDING_OWNER_ACCEPTANCE" ? (
              <div className="space-y-3 rounded-lg bg-elevated p-3">
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={Boolean(authorityConfirmed[lic.id])}
                    onChange={(event) => setAuthorityConfirmed((current) => ({ ...current, [lic.id]: event.target.checked }))}
                    className="mt-1"
                  />
                  <span>I confirm that I am the rights holder or have documented authority to bind the rights holder for this title.</span>
                </label>
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={Boolean(agreementAccepted[lic.id])}
                    onChange={(event) => setAgreementAccepted((current) => ({ ...current, [lic.id]: event.target.checked }))}
                    className="mt-1"
                  />
                  <span>I have reviewed and accept this exact title-specific agreement, including its rights, territory, language, media, term and revenue-share terms.</span>
                </label>
                <button
                  type="button"
                  disabled={accept.isPending || !authorityConfirmed[lic.id] || !agreementAccepted[lic.id]}
                  onClick={() => accept.mutate({ licenseId: lic.id, agreementVersion: lic.agreement_version })}
                  className="rounded-lg border border-line px-3 py-2 text-sm font-semibold disabled:opacity-50"
                >
                  {accept.isPending ? "Recording submission…" : "Submit to Bridge"}
                </button>
              </div>
            ) : null}
            {lic.owner_accepted_at ? <p className="text-xs text-muted">Accepted: {lic.owner_accepted_at}</p> : null}
          </article>
        ))}
        {!licenses.isPending && licenses.data?.licenses.length === 0 ? <p className="text-sm text-muted">No licence proposals for this title.</p> : null}
      </div>
      {canPropose ? (
        <div className="space-y-3 border-t border-line pt-3">
          <div>
            <h3 className="text-sm font-semibold">Prepare title-specific Digital Non-Exclusive TVOD terms</h3>
            <p className="mt-1 text-xs text-muted">Choose verified documents already linked to this title. This creates a proposal for owner review; it does not grant rights, approve the licence or publish the film.</p>
          </div>
          <label className="grid gap-1 text-sm">Territories (comma-separated, e.g. India or WORLDWIDE)
            <input value={territories} onChange={(event) => setTerritories(event.target.value)} className="rounded-lg border border-line bg-elevated p-2" />
          </label>
          <label className="grid gap-1 text-sm">Languages (comma-separated, e.g. Malayalam, Telugu)
            <input value={languages} onChange={(event) => setLanguages(event.target.value)} className="rounded-lg border border-line bg-elevated p-2" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1 text-sm">Rights-holder share (%)
              <input type="number" min="0.01" max="99.99" step="0.01" value={rightsOwnerSharePct} onChange={(event) => setRightsOwnerSharePct(event.target.value)} className="rounded-lg border border-line bg-elevated p-2" />
            </label>
            <label className="grid gap-1 text-sm">Crayons Loop share (%)
              <input type="number" min="0.01" max="99.99" step="0.01" value={distributorSharePct} onChange={(event) => setDistributorSharePct(event.target.value)} className="rounded-lg border border-line bg-elevated p-2" />
            </label>
          </div>
          <p className={shareTotal === 100 ? "text-xs text-muted" : "text-xs text-red-500"}>Revenue share total: {Number.isFinite(shareTotal) ? shareTotal.toFixed(2) : "Invalid"}% (must equal 100%).</p>
          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1 text-sm">Licence starts
              <input type="date" value={windowStart} onChange={(event) => setWindowStart(event.target.value)} className="rounded-lg border border-line bg-elevated p-2" />
            </label>
            <label className="grid gap-1 text-sm">Licence ends
              <input type="date" value={windowEnd} onChange={(event) => setWindowEnd(event.target.value)} className="rounded-lg border border-line bg-elevated p-2" />
            </label>
          </div>
          <label className="grid gap-1 text-sm">Executed distribution agreement (verified Creator Vault document)
            <select value={agreementDocumentId} onChange={(event) => setAgreementDocumentId(event.target.value)} className="rounded-lg border border-line bg-elevated p-2">
              <option value="">Select agreement document</option>
              {agreementDocuments.map((document) => <option key={document.document_id} value={document.document_id}>{document.file_name}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm">Ownership / chain-of-title document
            <select value={ownershipDocumentId} onChange={(event) => setOwnershipDocumentId(event.target.value)} className="rounded-lg border border-line bg-elevated p-2">
              <option value="">Select ownership document</option>
              {ownershipDocuments.map((document) => <option key={document.document_id} value={document.document_id}>{document.file_name}</option>)}
            </select>
          </label>
          <button
            type="button"
            disabled={propose.isPending || !territoryList.length || !languageList.length || !validWindow || shareTotal !== 100 || !agreementDocumentId || !ownershipDocumentId}
            onClick={() => propose.mutate()}
            className="rounded-lg border border-line px-3 py-2 text-sm font-semibold disabled:opacity-50"
          >
            {propose.isPending ? "Submitting proposal…" : "Save agreement details in Bridge"}
          </button>
          {workflow.isError ? <p className="text-xs text-muted">Title-linked evidence is unavailable; cannot create a proposal until verified documents load.</p> : null}
        </div>
      ) : null}
      <div className="space-y-2 border-t border-line pt-3">
        <h3 className="text-sm font-semibold">Title updates</h3>
        {inbox.isPending ? <p className="text-sm text-muted">Loading updates…</p> : null}
        {inbox.isError ? <p role="alert" className="text-sm">Notifications are temporarily unavailable.</p> : null}
        {inbox.data?.notifications.filter((item) => item.source_id === titleId).map((item) => (
          <article key={item.id} className="rounded-lg border border-line p-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-semibold">{item.title}</p>
                <p className="mt-1 text-sm text-muted">{item.message}</p>
              </div>
              {!item.read_at ? <button type="button" className="text-xs underline" onClick={() => markRead.mutate(item.id)}>Mark read</button> : null}
            </div>
          </article>
        ))}
        {!inbox.isPending && !(inbox.data?.notifications.some((item) => item.source_id === titleId)) ? <p className="text-sm text-muted">No updates yet.</p> : null}
      </div>
      <p className="text-xs text-muted">Owner acceptance never publishes a title. QC, evidence review, Bridge approval and destination readiness remain mandatory.</p>
    </section>
  );
}
