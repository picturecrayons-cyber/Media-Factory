import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  acceptBridgeDigitalLicense,
  getOwnTitleLicenses,
  submitLoopLicense,
  listOwnTitleNotifications,
  markOwnTitleNotificationRead,
} from "@/lib/bridge/title-licensing";
import { hasPermission } from "@/lib/bridge/rbac";
import type { BridgeActor } from "@/lib/bridge/session";

export function OwnerTitleLicenseDesk({ actor, titleId }: { actor: BridgeActor; titleId: string }) {
  const qc = useQueryClient();
  const [error, setError] = useState("");
  const [confirmations, setConfirmations] = useState<Record<string, { authority: boolean; agreement: boolean }>>({});
  const enabled = !actor.internalRole && (actor.accountType === "studio" || actor.accountType === "independent_creator");
  const canCreateProposal = hasPermission(actor, "title.license");
  const [success, setSuccess] = useState("");
  const licenses = useQuery({
    queryKey: ["bridge-owner-licenses", titleId, actor.userId],
    queryFn: () => getOwnTitleLicenses({ data: { titleId } }),
    enabled,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
  const inbox = useQuery({
    queryKey: ["bridge-owner-notifications", actor.userId],
    queryFn: () => listOwnTitleNotifications(),
    enabled,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
  const createProposal = useMutation({
    mutationFn: () => submitLoopLicense({ data: { titleId } }),
    onSuccess: async () => {
      setError("");
      setSuccess("The schedule-backed proposal is ready. Any existing proposal for this exact schedule was reused. This does not approve rights or publish the title.");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["bridge-owner-licenses", titleId, actor.userId] }),
        qc.invalidateQueries({ queryKey: ["title-workflow", titleId] }),
      ]);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Proposal creation failed"),
  });
  const accept = useMutation({
    mutationFn: ({ licenseId, agreementVersion, authorityConfirmed, agreementAccepted }: { licenseId: string; agreementVersion: string; authorityConfirmed: boolean; agreementAccepted: boolean }) => acceptBridgeDigitalLicense({
      data: { licenseId, agreementVersion, authorityConfirmed: authorityConfirmed as true, agreementAccepted: agreementAccepted as true },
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
  if (!enabled && !canCreateProposal) return null;
  return (
    <section className="space-y-4 rounded-xl border border-line bg-surface p-4">
      <div>
        <h2 className="font-semibold">Licensing & notifications</h2>
        <p className="mt-1 text-sm text-muted">Bridge controls title licences and destination publication. An owner acceptance is separate from Bridge's independent rights approval and publication authorization.</p>
      </div>
      {error ? <p role="alert" className="text-sm text-red-500">{error}</p> : null}
      {success ? <p role="status" className="text-sm text-muted">{success}</p> : null}
      {canCreateProposal ? (
        <div className="space-y-2 rounded-lg border border-line p-3">
          <h3 className="text-sm font-semibold">Prepare standard Loop TVOD proposal</h3>
          <p className="text-xs text-muted">Uses only this title's active executed, owner-accepted and independently reviewed schedule: WORLDWIDE, original language, NON-EXCLUSIVE, 50:50 rights-holder / Loop, exactly five years. No terms are copied from another title.</p>
          <button
            type="button"
            disabled={createProposal.isPending}
            onClick={() => { setError(""); setSuccess(""); createProposal.mutate(); }}
            className="rounded-lg border border-line px-3 py-2 text-sm font-semibold disabled:opacity-50"
          >
            {createProposal.isPending ? "Preparing proposal…" : "Create proposal from executed schedule"}
          </button>
        </div>
      ) : null}
      {enabled ? (
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Your licence proposals</h3>
        {licenses.isPending ? <p className="text-sm text-muted">Loading licence proposals…</p> : null}
        {licenses.isError ? <p role="alert" className="text-sm">Licence proposals are unavailable.</p> : null}
        {licenses.data?.licenses.map((lic) => {
          const confirmation = confirmations[lic.id] ?? { authority: false, agreement: false };
          return (
          <article key={lic.id} className="space-y-2 rounded-lg border border-line p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold">{lic.scope.replaceAll("_", " ")}</p>
              <span className="rounded-full border border-line px-2 py-1 text-xs">{lic.status}</span>
            </div>
            <p className="text-sm text-muted">Digital TVOD · {lic.exclusivity.toLowerCase().replaceAll("_", " ")} · {Number(lic.rights_owner_share_percent ?? lic.revenue_share_percent)}% rights-holder share / {Number(lic.distributor_share_percent ?? (100 - Number(lic.revenue_share_percent)))}% Loop</p>
            <p className="text-xs text-muted">Agreement: {lic.schedule_reference || lic.agreement_version}</p>
            <p className="text-xs text-muted">Territory: {lic.territories.join(", ")} · Language: {lic.languages.join(", ")}</p>
            <p className="text-xs text-muted">Term: {lic.effective_at} to {lic.expires_at || "Perpetual — no scheduled expiry"} · {lic.term_years ? String(lic.term_years) + " years" : "Perpetual"}</p>
            {lic.status === "PENDING_OWNER_ACCEPTANCE" ? (
              <div className="space-y-2 border-t border-line pt-3">
                <label className="flex items-start gap-2 text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={confirmation.authority}
                    onChange={(event) => setConfirmations((current) => ({ ...current, [lic.id]: { ...confirmation, authority: event.target.checked } }))}
                  />
                  <span>I confirm that I am authorized to bind the rights owner for this title.</span>
                </label>
                <label className="flex items-start gap-2 text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={confirmation.agreement}
                    onChange={(event) => setConfirmations((current) => ({ ...current, [lic.id]: { ...confirmation, agreement: event.target.checked } }))}
                  />
                  <span>I have reviewed and accept this exact title-specific agreement, rights scope, term and commercial snapshot.</span>
                </label>
                <button
                  type="button"
                  disabled={accept.isPending || !confirmation.authority || !confirmation.agreement}
                  onClick={() => accept.mutate({ licenseId: lic.id, agreementVersion: lic.agreement_version, authorityConfirmed: true, agreementAccepted: true })}
                  className="rounded-lg border border-line px-3 py-2 text-sm font-semibold disabled:opacity-50"
                >
                  {accept.isPending ? "Recording acceptance…" : "Accept this title licence"}
                </button>
              </div>
            ) : null}
            {lic.owner_accepted_at ? <p className="text-xs text-muted">Accepted: {lic.owner_accepted_at}</p> : null}
          </article>
          );
        })}
        {!licenses.isPending && licenses.data?.licenses.length === 0 ? <p className="text-sm text-muted">No licence proposals for this title.</p> : null}
      </div>
      ) : null}
      {enabled ? (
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
      ) : null}
      <p className="text-xs text-muted">Owner acceptance never publishes a title. QC, evidence review, Bridge approval and destination readiness remain mandatory.</p>
    </section>
  );
}
