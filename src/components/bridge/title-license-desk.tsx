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
      data: { licenseId, agreementVersion: licenses.data?.licenses.find((lic) => lic.id === licenseId)?.agreement_version ?? "" },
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
  if (!enabled) {
    if (!actor.internalRole) return null;
    return (
      <section className="space-y-2 rounded-xl border border-line bg-surface p-4">
        <h2 className="font-semibold">Owner consent</h2>
        <p className="text-sm text-muted">The registered title owner must accept the exact licence from their own Creator or Studio account. Internal staff and Super Admin cannot accept on the owner's behalf.</p>
        <p className="text-xs text-muted">Check the current owner-acceptance record in Title operations → Business. If acceptance is pending, ask the owner to sign in and use their title workspace.</p>
      </section>
    );
  }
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
            <p className="text-sm text-muted">Digital TVOD · {lic.exclusivity.toLowerCase().replaceAll("_", " ")} · {Number(lic.revenue_share_percent)}% rights-holder share / {100 - Number(lic.revenue_share_percent)}% Loop</p>
            <p className="text-xs text-muted">Territory: {lic.territories.join(", ")} · Language: {lic.languages.join(", ")}</p>
            <p className="text-xs text-muted">Term: {lic.effective_at} to {lic.expires_at}</p>
            {lic.status === "PENDING_OWNER_ACCEPTANCE" ? (
              <button
                type="button"
                disabled={accept.isPending}
                onClick={() => accept.mutate(lic.id)}
                className="rounded-lg border border-line px-3 py-2 text-sm font-semibold disabled:opacity-50"
              >
                {accept.isPending ? "Recording acceptance…" : "Accept this title licence"}
              </button>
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
      <p className="text-xs text-muted">Owner acceptance never publishes a title. QC, evidence review, Bridge approval and destination readiness remain mandatory.</p>
    </section>
  );
}
