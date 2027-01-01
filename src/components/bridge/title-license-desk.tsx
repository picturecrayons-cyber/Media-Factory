import { useState } from "react";
import { requestTitleEvidenceUpload, confirmTitleEvidenceUpload } from "@/lib/bridge/title-evidence";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  acceptBridgeDigitalLicense,
  getOwnTitleLicenses,
  listOwnTitleNotifications,
  markOwnTitleNotificationRead,
} from "@/lib/bridge/title-licensing";
import { getOwnLoopPublishReadiness, requestLoopPublication } from "@/lib/bridge/loop-publication";
import type { BridgeActor } from "@/lib/bridge/session";
import { getOwnerAgreementNextStep } from "@/lib/bridge/owner-notification-reconciliation";
import { getRoleNotifications } from "@/lib/bridge/notifications";

function ChainOfTitleUpload({ titleId, onComplete }: { titleId: string; onComplete: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState("");
  const upload = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error("Choose a PDF or image first");
      if (!["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(file.type)) {
        throw new Error("Use a PDF, JPG, PNG or WebP document");
      }
      if (file.size <= 0 || file.size > 10 * 1024 * 1024) throw new Error("Maximum document size is 10 MB");
      const signed = await requestTitleEvidenceUpload({ data: {
        titleId, filename: file.name,
        contentType: file.type as "application/pdf" | "image/jpeg" | "image/png" | "image/webp",
        byteSize: file.size,
      } });
      const response = await fetch(signed.url, { method: "PUT", headers: { "Content-Type": file.type }, body: file });
      if (!response.ok) throw new Error(`Private upload failed (${response.status})`);
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      const sha256 = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
      return confirmTitleEvidenceUpload({ data: { titleId, documentId: signed.documentId, sha256, byteSize: file.size } });
    },
    onSuccess: () => {
      setMessage("Document received in Bridge's private vault. Independent Legal review is pending; this upload does not approve rights or publish the title.");
      setFile(null);
      onComplete();
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "Upload failed. Retry."),
  });
  return (
    <div className="space-y-2 rounded-lg border border-line bg-elevated p-3">
      <p className="text-sm font-semibold">Upload chain-of-title document</p>
      <p className="text-xs text-muted">PDF, JPG, PNG or WebP · maximum 10 MB. Uploaded to Bridge's private OCI vault, checksum-verified and sealed for independent Legal review.</p>
      <input type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
        aria-label="Choose chain-of-title document"
        onChange={(event) => { setFile(event.currentTarget.files?.[0] ?? null); setMessage(""); }}
        className="block w-full text-sm" />
      <button type="button" disabled={!file || upload.isPending} onClick={() => upload.mutate()}
        className="rounded-lg border border-line px-3 py-2 text-sm font-semibold disabled:opacity-50">
        {upload.isPending ? "Uploading and verifying…" : "Upload privately"}
      </button>
      {message ? <p role={upload.isError ? "alert" : "status"} className="text-xs text-muted">{message}</p> : null}
    </div>
  );
}

export function OwnerTitleLicenseDesk({ actor, titleId, ownerUserId, section = "all" }: {
  actor: BridgeActor;
  titleId: string;
  ownerUserId?: string;
  /** "business" = licence proposals + updates; "distribution" = publish checklist. */
  section?: "all" | "business" | "distribution";
}) {
  const qc = useQueryClient();
  const [error, setError] = useState("");
  const founderOwner = actor.internalRole === "super_admin" && actor.accountType === "independent_creator" && ownerUserId === actor.userId;
  const enabled = (!actor.internalRole || founderOwner) && (actor.accountType === "studio" || actor.accountType === "independent_creator");
  const licenses = useQuery({
    queryKey: ["bridge-owner-licenses", titleId, actor.userId],
    queryFn: () => getOwnTitleLicenses({ data: { titleId } }),
    enabled: enabled && section !== "distribution",
    staleTime: 30_000,
  });
  const inbox = useQuery({
    queryKey: ["bridge-owner-notifications", actor.userId],
    queryFn: async () => {
      if (!actor.internalRole) return getRoleNotifications();
      const result = await listOwnTitleNotifications();
      return {
        notifications: result.notifications.map((item) => ({
          ...item,
          read_at: item.read_at ? new Date(item.read_at).toISOString() : null,
          created_at: new Date(item.created_at).toISOString(),
          markable: true,
          actionNeeded: false,
          ctaLabel: "Open",
        })),
      };
    },
    enabled: enabled && section !== "distribution",
    staleTime: 30_000,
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
        qc.invalidateQueries({ queryKey: ["bridge-role-notifications", actor.userId] }),
        qc.invalidateQueries({ queryKey: ["title-workflow", titleId] }),
        qc.invalidateQueries({ queryKey: ["title-gate-summary", titleId] }),
      ]);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Acceptance failed"),
  });
  const readiness = useQuery({
    queryKey: ["bridge-owner-loop-readiness", titleId, actor.userId],
    queryFn: () => getOwnLoopPublishReadiness({ data: { titleId } }),
    enabled: enabled && section !== "business",
    staleTime: 30_000,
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
  // Business is one step only: an empty/accepted licence desk is clutter
  // next to the agreement. Show it only while a proposal actually waits
  // for the owner's acceptance.
  const pendingProposal = licenses.data?.licenses.some(
    (lic) => lic.status === "PENDING_OWNER_ACCEPTANCE",
  );
  if (section === "business" && !licenses.isPending && !licenses.isError && !pendingProposal) return null;
  return (
    <section className="space-y-4 rounded-xl border border-line bg-surface p-4">
      <div>
        <h2 className="font-semibold">Licence proposals & updates</h2>
        <p className="mt-1 text-sm text-muted">When Bridge sends a licence proposal, it will appear here for your review.</p>
      </div>
      {error ? <p role="alert" className="text-sm text-red-500">{error}</p> : null}
      {section !== "distribution" ? (
      <>
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Your licence proposals</h3>
        {licenses.isPending ? <p className="text-sm text-muted">Loading licence proposals…</p> : null}
        {licenses.isError ? <p role="alert" className="text-sm">Licence proposals could not be loaded. <button type="button" className="underline" onClick={() => void licenses.refetch()}>Retry</button></p> : null}
        {licenses.data?.licenses.map((lic) => (
          <article key={lic.id} className="space-y-2 rounded-lg border border-line p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold">Loop licence</p>
              <span className="rounded-full border border-line px-2 py-1 text-xs">{lic.status === "SUSPENDED" ? "Paused" : lic.status === "EXPIRED" ? "Expired" : lic.status === "REVOKED" ? "Withdrawn" : lic.status === "REJECTED" ? "Not approved" : getOwnerAgreementNextStep(lic.status, lic.chain_of_title_owner_action_required).workspaceLabel}</span>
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
            {lic.status === "OWNER_ACCEPTED" ? (
              <>
                <p className="text-sm text-muted">{getOwnerAgreementNextStep(lic.status, lic.chain_of_title_owner_action_required).message}</p>
                <p className="text-xs text-muted">Next: {getOwnerAgreementNextStep(lic.status, lic.chain_of_title_owner_action_required).nextActorLabel}</p>
                {lic.chain_of_title_owner_action_required ? <ChainOfTitleUpload titleId={titleId} onComplete={() => {
                  void qc.invalidateQueries({ queryKey: ["bridge-owner-licenses", titleId, actor.userId] });
                  void qc.invalidateQueries({ queryKey: ["bridge-owner-loop-readiness", titleId, actor.userId] });
                  void qc.invalidateQueries({ queryKey: ["title-workflow", titleId] });
                }} /> : null}
              </>
            ) : null}
            {lic.status === "PENDING_OWNER_ACCEPTANCE" ? <p className="text-sm text-muted">{getOwnerAgreementNextStep(lic.status, lic.chain_of_title_owner_action_required).message}</p> : null}
            {lic.owner_accepted_at ? <p className="text-xs text-muted">Accepted: {lic.owner_accepted_at}</p> : null}
          </article>
        ))}
        {!licenses.isPending && licenses.data?.licenses.length === 0 ? (
          <p className="text-sm text-muted">
            No licence proposal yet — waiting on Bridge. Bridge will send the Loop licence
            proposal here and notify you when it arrives. There is nothing for you to accept yet.
          </p>
        ) : null}
      </div>
      {section === "business" ? null : (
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
              {!item.read_at && !("markable" in item && item.markable === false) ? <button type="button" className="text-xs underline" onClick={() => markRead.mutate(item.id)}>Mark read</button> : null}
            </div>
          </article>
        ))}
        {!inbox.isPending && !(inbox.data?.notifications.some((item) => item.source_id === titleId)) ? <p className="text-sm text-muted">No updates yet.</p> : null}
      </div>
      )}
      </>
      ) : null}
      {section !== "business" ? (
      <div className="space-y-3 border-t border-line pt-3">
        <h3 className="text-sm font-semibold">Publish to Loop</h3>
        {readiness.isPending ? <p className="text-sm text-muted">Loading publish readiness…</p> : null}
        {readiness.isError ? <p role="alert" className="text-sm">Publish readiness could not be loaded. <button type="button" className="underline" onClick={() => void readiness.refetch()}>Retry</button></p> : null}
        {readiness.data ? (
          <>
            <ul className="space-y-1 text-sm">
              {readiness.data.checklist.map((item) => (
                <li key={item.key} className="flex items-start gap-2">
                  <span aria-hidden="true" className={item.done ? "bridge-verified-tick" : undefined}>{item.done ? "✓" : "○"}</span>
                  <span className={item.done ? "text-muted" : ""}>
                    {item.label}
                    {!item.done ? <span className="text-xs text-muted"> — {item.actor === "owner" ? "your action" : "waiting on Bridge"}</span> : null}
                    {!item.done && item.nextAction ? <span className="block text-xs text-muted">{item.nextAction}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
            {readiness.data.published ? (
              <p className="text-sm font-semibold text-brand-blue">✓ Published on Loop. <a className="underline" href={"https://crayonsloop.in/title/" + readiness.data.slug} target="_blank" rel="noreferrer">View on Loop</a></p>
            ) : readiness.data.requestStatus === "PENDING" ? (
              <p className="text-sm font-semibold">Publish requested — Bridge will notify you here when it is ready.</p>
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
                    ? "Everything looks ready. Bridge will confirm the launch with you."
                    : "You can request now. Bridge will notify you when your film is ready to go live."}
                </p>
              </>
            )}
          </>
        ) : null}
      </div>
      ) : null}
      <p className="text-xs text-muted">Bridge will notify you when your film is ready for the next step.</p>
    </section>
  );
}
