import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  acceptBridgeDigitalLicense,
  getOwnTitleLicenses,
  listOwnTitleNotifications,
  markOwnTitleNotificationRead,
} from "@/lib/bridge/title-licensing";
import type { BridgeActor } from "@/lib/bridge/session";

export function OwnerTitleLicenseDesk({ actor, titleId }: { actor: BridgeActor; titleId: string }) {
  const qc = useQueryClient();
  const [error, setError] = useState("");
  const [acceptTermsByLicense, setAcceptTermsByLicense] = useState<Record<string, boolean>>({});
  const enabled = !actor.internalRole && (actor.accountType === "studio" || actor.accountType === "independent_creator");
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
    mutationFn: (licenseId: string) => acceptBridgeDigitalLicense({
      data: {
        licenseId,
        agreementVersion: licenses.data?.licenses.find((item) => item.id === licenseId)?.agreement_version ?? "",
        acceptTerms: true,
      },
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
              <p className="text-sm font-semibold">{lic.scope.replaceAll("_", " ")}</p>
              <span className="rounded-full border border-line px-2 py-1 text-xs">{lic.status}</span>
            </div>
            <p className="text-sm text-muted">Bridge distribution · {lic.exclusivity.toLowerCase().replaceAll("_", " ")}</p>
            <div className="rounded-lg border border-line bg-elevated p-3 text-sm">
              <p>Bridge licence: <strong>5 years</strong> · Loop platform availability: <strong>Ongoing until revoked</strong></p>
              <p className="mt-1">Rights Owner: <strong>{lic.commercialTerms?.effectiveSharePct?.rightsOwner ?? "Pending"}% of Net Receipts</strong></p>
              <p>Bridge pool: <strong>{lic.commercialTerms?.bridgePoolSharePct ?? "Pending"}% of Net Receipts</strong></p>
              <p className="pl-3">Crayons Bridge: <strong>{lic.commercialTerms?.bridgeShareOfBridgePoolPct ?? "Pending"}% of Bridge pool ({lic.commercialTerms?.effectiveSharePct?.bridge ?? "Pending"}% total)</strong></p>
              <p className="pl-3">Crayons Loop: <strong>{lic.commercialTerms?.loopShareOfBridgePoolPct ?? "Pending"}% of Bridge pool ({lic.commercialTerms?.effectiveSharePct?.loop ?? "Pending"}% total)</strong></p>
            </div>
            <p className="text-xs text-muted">Third-party buyers receive separate, destination-specific five-year sublicences only within the scope approved by the rights owner and Bridge Legal. The Loop platform term does not make a buyer's licence perpetual.</p>
            <p className="text-xs text-muted">Territory: {lic.territories.join(", ")} · Language: {lic.languages.join(", ")}</p>
            <p className="text-xs text-muted">Term: {lic.effective_at} to {lic.expires_at}</p>
            {lic.status === "PENDING_OWNER_ACCEPTANCE" ? (
              <div className="space-y-2">
                <label className="flex items-start gap-2 text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={Boolean(acceptTermsByLicense[lic.id])}
                    onChange={(event) => setAcceptTermsByLicense((current) => ({ ...current, [lic.id]: event.target.checked }))}
                    className="mt-0.5"
                  />
                  <span>I accept this versioned electronic licence proposal on behalf of the rights owner / studio. I confirm I am authorized to accept it. I understand this electronic acceptance is recorded with my verified account and timestamp, and does not replace the executed agreement document or independent Bridge Legal approval.</span>
                </label>
                <button
                  type="button"
                  disabled={accept.isPending || !acceptTermsByLicense[lic.id]}
                  onClick={() => accept.mutate(lic.id)}
                  className="rounded-lg border border-line px-3 py-2 text-sm font-semibold disabled:opacity-50"
                >
                  {accept.isPending ? "Recording acceptance…" : "Accept this title licence"}
                </button>
              </div>
            ) : null}
            {lic.owner_accepted_at ? (
              <div className="space-y-1">
                <p className="text-xs text-muted">Accepted: {lic.owner_accepted_at}</p>
                <p className="text-xs text-muted">Acceptance method: {lic.owner_acceptance_method ?? "Not recorded"} · Terms version: {lic.agreement_version}</p>
                <p className="text-xs text-muted">Terms hash: {lic.owner_acceptance_terms_hash ? `${lic.owner_acceptance_terms_hash.slice(0, 12)}…` : "Not recorded"}</p>
              </div>
            ) : null}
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
      <p className="text-xs text-muted">Owner acceptance never publishes a title. QC, evidence review, Bridge approval and destination readiness remain mandatory.</p>
    </section>
  );
}
