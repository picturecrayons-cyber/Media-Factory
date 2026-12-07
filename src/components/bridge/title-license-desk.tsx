import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  acceptBridgeDigitalLicense,
  listOwnTitleNotifications,
  markOwnTitleNotificationRead,
} from "@/lib/bridge/title-licensing";
import type { BridgeActor } from "@/lib/bridge/session";

export function OwnerTitleLicenseDesk({ actor, titleId }: { actor: BridgeActor; titleId: string }) {
  const qc = useQueryClient();
  const [error, setError] = useState("");
  const inbox = useQuery({
    queryKey: ["bridge-owner-notifications", actor.userId],
    queryFn: () => listOwnTitleNotifications(),
    enabled: !actor.internalRole && (actor.accountType === "studio" || actor.accountType === "independent_creator"),
  });
  const accept = useMutation({
    mutationFn: (licenseId: string) => acceptBridgeDigitalLicense({
      data: { licenseId, agreementVersion: "digital-nonexclusive-5y-zero-share-v1" },
    }),
    onSuccess: async () => {
      setError("");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["title-workflow", titleId] }),
        qc.invalidateQueries({ queryKey: ["bridge-owner-notifications", actor.userId] }),
      ]);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Acceptance failed"),
  });
  const markRead = useMutation({
    mutationFn: (notificationId: string) => markOwnTitleNotificationRead({ data: { notificationId } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["bridge-owner-notifications", actor.userId] }),
  });
  const licenses = inbox.isSuccess ? [] : [];
  if (actor.internalRole || actor.accountType === "buyer" || actor.accountType === "investor") return null;
  return (
    <section className="space-y-3 rounded-xl border border-line bg-surface p-4">
      <h2 className="font-semibold">Licensing & notifications</h2>
      <p className="text-sm text-muted">Bridge controls licences and destination publication. Your acceptance is recorded separately from Bridge legal approval and publishing authorization.</p>
      {error ? <p role="alert" className="text-sm text-red-500">{error}</p> : null}
      {inbox.isPending ? <p className="text-sm">Loading updates…</p> : null}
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
      <p className="text-xs text-muted">Licence acceptance is displayed in the title workflow once a licence proposal is created. No destination is published by this inbox.</p>
    </section>
  );
}
