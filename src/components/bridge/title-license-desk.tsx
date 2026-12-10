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
  const isOwnerAccountType = actor.accountType === "studio" || actor.accountType === "independent_creator";
  const hasConflictingStaffRole = Boolean(actor.internalRole);
  const enabled = isOwnerAccountType && !hasConflictingStaffRole;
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
      data: { licenseId, agreementVersion: "jananam-digital-nonexclusive-tvod-80-20-v1" },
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
  if (!isOwnerAccountType) return null;
  return (
    <section className="space-y-4 rounded-xl border border-line bg-surface p-4">
      <div>
        <h2 className="font-semibold">Licensing & notifications</h2>
        <p className="mt-1 text-sm text-muted">Bridge controls title licences and destination publication. An owner acceptance is separate from Bridge's independent rights approval and publication authorization.</p>
      </div>
      {error ? <p role="alert" className="text-sm text-red-500">{error}</p> : null}
      {hasConflictingStaffRole ? (
        <div role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
          <p className="text-sm font-semibold">Owner action is unavailable on this staff login.</p>
          <p className="mt-1 text-sm text-muted">
            This account also has the internal role “{actor.internalRole}”. Keep owner acceptance separate from reviewer duties. Use the verified rights-owner Studio/Creator login to review and accept the licence; an internal reviewer must not accept it on the owner’s behalf.
          </p>
        </div>
      ) : null}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Your licence proposals</h3>
        {enabled && licenses.isFetching ? <p className="text-sm text-muted">Loading licence proposals…</p> : null}
        {enabled && licenses.isError ? (
          <div role="alert" className="rounded-lg border border-amber-500/30 p-3">
            <p className="text-sm font-semibold">Licence proposals could not be loaded.</p>
            <p className="mt-1 text-sm text-muted">
              Only the verified account recorded as this title’s rights owner can view or accept its proposal. Check the title-owner account and organization mapping before retrying.
            </p>
          </div>
        ) : null}
        {licenses.data?.licenses.map((lic) => (
          <article key={lic.id} className="space-y-2 rounded-lg border border-line p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold">{lic.scope.replaceAll("_", " ")}</p>
              <span className="rounded-full border border-line px-2 py-1 text-xs">{lic.status}</span>
            </div>
            <p className="text-sm text-muted">Digital TVOD · {lic.exclusivity.toLowerCase().replaceAll("_", " ")} · {Number(lic.revenue_share_percent)}% rights-holder share / 20% Loop</p>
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
        {enabled && !licenses.isFetching && !licenses.isError && licenses.data?.licenses.length === 0 ? (
          <div className="rounded-lg border border-line bg-elevated/30 p-3">
            <p className="text-sm font-semibold">No licence proposal has been created for this title.</p>
            <p className="mt-1 text-sm text-muted">
              That is why it is not yet in Crayons Loop. The title appears only after the rights owner accepts a proposal, Bridge completes its independent rights approval, and a separate Loop publication authorization is issued.
            </p>
          </div>
        ) : null}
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
