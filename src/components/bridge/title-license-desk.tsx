import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  acceptBridgeDigitalLicense,
  getOwnTitleLicenses,
  listOwnTitleNotifications,
  markOwnTitleNotificationRead,
} from "@/lib/bridge/title-licensing";
import { getOwnLoopPublishReadiness, requestLoopPublication } from "@/lib/bridge/loop-publication";
import type { BridgeActor } from "@/lib/bridge/session";

export function OwnerTitleLicenseDesk({ actor, titleId }: { actor: BridgeActor; titleId: string }) {
  const qc = useQueryClient();
  const [error, setError] = useState("");
  const [authorityConfirmed, setAuthorityConfirmed] = useState<Record<string, boolean>>({});
  const [agreementAccepted, setAgreementAccepted] = useState<Record<string, boolean>>({});
  const enabled = actor.accountType === "studio" || actor.accountType === "independent_creator";
  const licenses = useQuery({
    queryKey: ["bridge-owner-licenses", titleId, actor.userId],
    queryFn: () => getOwnTitleLicenses({ data: { titleId } }),
    enabled,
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
  const readiness = useQuery({
    queryKey: ["bridge-owner-loop-readiness", titleId, actor.userId],
    queryFn: () => getOwnLoopPublishReadiness({ data: { titleId } }),
    enabled,
  });
  const requestPublish = useMutation({
    mutationFn: () => requestLoopPublication({ data: { titleId } }),
    onSuccess: async () => {
      setError("");
      await qc.invalidateQueries({ queryKey: ["bridge-owner-loop-readiness", titleId, actor.userId] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Publish request failed"),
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
              <p className="text-sm font-semibold">{lic.scope.replaceAll("_", " ")}</p>
              <span className="rounded-full border border-line px-2 py-1 text-xs">{lic.status}</span>
            </div>
            <p className="text-sm text-muted">
              Digital TVOD · {lic.exclusivity.toLowerCase().replaceAll("_", " ")} ·{" "}
              {Number(lic.commercialTerms?.rightsOwnerSharePct ?? lic.revenue_share_percent)}% rights-holder share /{" "}
              {Number(lic.commercialTerms?.distributorSharePct ?? (100 - Number(lic.revenue_share_percent)))}% Crayons Loop share
            </p>
            <p className="text-xs text-muted">Territory: {lic.territories.join(", ")} · Language: {lic.languages.join(", ")}</p>
            <p className="text-xs text-muted">Term: {lic.effective_at} to {lic.expires_at}</p>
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
                  {accept.isPending ? "Recording acceptance…" : "Submit owner acceptance"}
                </button>
              </div>
            ) : null}
            {lic.owner_accepted_at ? <p className="text-xs text-muted">Accepted: {lic.owner_accepted_at}</p> : null}
          </article>
        ))}
        {!licenses.isPending && licenses.data?.licenses.length === 0 ? <p className="text-sm text-muted">No licence proposals for this title.</p> : null}
      </div>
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
      <div className="space-y-3 border-t border-line pt-3">
        <h3 className="text-sm font-semibold">Publish to Loop</h3>
        {readiness.isPending ? <p className="text-sm text-muted">Loading publish readiness…</p> : null}
        {readiness.isError ? <p role="alert" className="text-sm">Publish readiness is unavailable.</p> : null}
        {readiness.data ? (
          <>
            <ul className="space-y-1 text-sm">
              {readiness.data.checklist.map((item) => (
                <li key={item.key} className="flex items-start gap-2">
                  <span aria-hidden="true">{item.done ? "✓" : "○"}</span>
                  <span className={item.done ? "text-muted" : ""}>
                    {item.label}
                    {!item.done ? <span className="text-xs text-muted"> — {item.actor === "owner" ? "your action" : "Bridge action"}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
            {readiness.data.published ? (
              <p className="text-sm font-semibold text-emerald-500">Published on Loop. <a className="underline" href={"https://crayonsloop.in/title/" + readiness.data.slug} target="_blank" rel="noreferrer">View on Loop</a></p>
            ) : readiness.data.requestStatus === "PENDING" ? (
              <p className="text-sm font-semibold">Publish requested — waiting for Bridge Super Admin approval. You will be notified here.</p>
            ) : (
              <>
                {readiness.data.requestStatus === "REJECTED" && readiness.data.rejectionReason ? (
                  <p role="alert" className="text-sm">Bridge asked for changes: {readiness.data.rejectionReason}</p>
                ) : null}
                <button
                  type="button"
                  disabled={requestPublish.isPending}
                  onClick={() => requestPublish.mutate()}
                  className="rounded-lg border border-line px-3 py-2 text-sm font-semibold disabled:opacity-50"
                >
                  {requestPublish.isPending ? "Sending request…" : "Request publish to Loop"}
                </button>
                <p className="text-xs text-muted">
                  {readiness.data.allReady
                    ? "All gates look ready. Bridge Super Admin gives the final publish approval."
                    : "You can request now; Bridge will publish only after every gate above passes. Requesting never bypasses rights, QC or legal review."}
                </p>
              </>
            )}
          </>
        ) : null}
      </div>
      <p className="text-xs text-muted">Owner acceptance never publishes a title. QC, evidence review, Bridge approval and destination readiness remain mandatory.</p>
    </section>
  );
}
