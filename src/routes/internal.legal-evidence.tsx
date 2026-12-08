import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { Button } from "@/components/ui/button";
import { getBearerToken } from "@/lib/auth/client";
import { listAdminProfiles } from "@/lib/bridge/profiles";
import { listTitles } from "@/lib/bridge/titles";
import {
  assignLegalReviewerToTitle,
  listLegalReviewerAssignments,
  listMyLegalEvidence,
  recordLegalEvidenceReview,
  revokeLegalReviewerAssignment,
} from "@/lib/bridge/legal-evidence";
import { hasPermission } from "@/lib/bridge/rbac";
import type { BridgeActor } from "@/lib/bridge/session";

export const Route = createFileRoute("/internal/legal-evidence")({ component: LegalEvidenceDesk });

function LegalEvidenceDesk() {
  return (
    <RequireBridge allow="internal">
      {(actor) => (
        <BridgeShell actor={actor} title="Legal Evidence Desk">
          <LegalEvidenceBody actor={actor} />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function LegalEvidenceBody({ actor }: { actor: BridgeActor }) {
  const qc = useQueryClient();
  const isReviewer = actor.internalRole === "legal_reviewer";
  const isSuperAdmin = actor.internalRole === "super_admin" && hasPermission(actor, "title.approve");
  const evidenceQ = useQuery({
    queryKey: ["my-legal-evidence"],
    queryFn: () => listMyLegalEvidence(),
    enabled: isReviewer,
  });
  const assignmentsQ = useQuery({
    queryKey: ["active-legal-assignments"],
    queryFn: () => listLegalReviewerAssignments(),
    enabled: isSuperAdmin,
  });
  const profilesQ = useQuery({
    queryKey: ["admin-profiles-legal-review"],
    queryFn: () => listAdminProfiles(),
    enabled: isSuperAdmin,
  });
  const titlesQ = useQuery({
    queryKey: ["legal-assignment-titles"],
    queryFn: () => listTitles(),
    enabled: isSuperAdmin,
  });
  const [titleId, setTitleId] = useState("");
  const [reviewerUserId, setReviewerUserId] = useState("");
  const [assignmentReason, setAssignmentReason] = useState("");
  const [revokeReasons, setRevokeReasons] = useState<Record<string, string>>({});
  const [decisions, setDecisions] = useState<Record<string, "ACCEPTED_AS_EVIDENCE" | "REQUEST_CHANGES" | "REJECTED_AS_EVIDENCE">>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});

  const assign = useMutation({
    mutationFn: assignLegalReviewerToTitle,
    onSuccess: () => {
      setAssignmentReason("");
      qc.invalidateQueries({ queryKey: ["admin-profiles-legal-review"] });
      qc.invalidateQueries({ queryKey: ["active-legal-assignments"] });
      qc.invalidateQueries({ queryKey: ["my-legal-evidence"] });
    },
  });
  const review = useMutation({
    mutationFn: recordLegalEvidenceReview,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["my-legal-evidence"] }),
  });
  const revoke = useMutation({
    mutationFn: revokeLegalReviewerAssignment,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["active-legal-assignments"] }),
  });

  if (!isReviewer && !isSuperAdmin) {
    return <p role="alert" className="rounded-xl border border-line p-4 text-sm">Forbidden. Legal evidence is restricted to an assigned Legal Reviewer and a conflict-free Super Admin.</p>;
  }

  const reviewerProfiles = (profilesQ.data?.profiles ?? []).filter((p: any) => p.internalRole === "legal_reviewer" && p.emailVerified);
  const titleRows = titlesQ.data?.titles ?? [];

  async function openEvidence(documentId: string, targetTitleId: string) {
    const preview = window.open("about:blank", "_blank");
    if (!preview) throw new Error("Allow pop-ups to open the private PDF preview");
    preview.opener = null;
    try {
      const token = await getBearerToken();
      if (!token) throw new Error("Authenticated session required");
      const url = new URL("/api/internal/legal-evidence", window.location.origin);
      url.searchParams.set("titleId", targetTitleId);
      url.searchParams.set("documentId", documentId);
      const response = await fetch(url.toString(), {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        credentials: "same-origin",
        redirect: "follow",
      });
      if (!response.ok) throw new Error(response.status === 404 ? "Evidence is unavailable or not assigned to this reviewer" : "Evidence preview failed");
      const type = response.headers.get("content-type")?.split(";")[0].toLowerCase();
      if (type !== "application/pdf") throw new Error("The evidence response was not a PDF");
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      preview.location.replace(objectUrl);
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 5 * 60_000);
    } catch (error) {
      preview.close();
      throw error;
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-line bg-surface p-5">
        <h2 className="font-display text-2xl font-semibold">Private title evidence</h2>
        <p className="mt-2 text-sm text-muted">PDF access is server-authorized, title-scoped, conflict-checked and audit logged. Evidence decisions do not approve the legal case, rights grant or Loop publication.</p>
      </section>

      {isSuperAdmin ? (
        <section className="space-y-4 rounded-2xl border border-line p-5">
          <div>
            <h3 className="text-lg font-semibold">Assign independent Legal Reviewer</h3>
            <p className="text-sm text-muted">Only verified Legal Reviewer identities outside the title owner's user and organisation scope can be assigned. An existing active assignment must be revoked before reassignment.</p>
          </div>
          {profilesQ.isLoading || titlesQ.isLoading ? <p className="text-sm text-muted">Loading reviewer and title records…</p> : null}
          <div className="grid gap-3 md:grid-cols-2">
            <label className="grid gap-1 text-sm">Title
              <select className="rounded-lg border border-line bg-surface p-2" value={titleId} onChange={e => setTitleId(e.target.value)}>
                <option value="">Select title</option>
                {titleRows.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-sm">Verified Legal Reviewer
              <select className="rounded-lg border border-line bg-surface p-2" value={reviewerUserId} onChange={e => setReviewerUserId(e.target.value)}>
                <option value="">Select reviewer identity</option>
                {reviewerProfiles.map((p: any) => <option key={p.userId} value={p.userId}>{p.displayName} · {p.email}</option>)}
              </select>
            </label>
          </div>
          <label className="grid gap-1 text-sm">Assignment reason
            <textarea className="min-h-20 rounded-lg border border-line bg-surface p-2" value={assignmentReason} onChange={e => setAssignmentReason(e.target.value)} placeholder="Record why this independent reviewer is assigned to this title." />
          </label>
          <Button disabled={!titleId || !reviewerUserId || assignmentReason.trim().length < 8 || assign.isPending} onClick={() => assign.mutate({ data: { titleId, reviewerUserId, reason: assignmentReason } })}>
            {assign.isPending ? "Assigning…" : "Assign reviewer"}
          </Button>
          {assign.isError ? <p role="alert" className="text-sm text-red-600">{String(assign.error)}</p> : null}
          <div className="space-y-2 border-t border-line pt-4">
            <h4 className="font-semibold">Active title assignments</h4>
            {assignmentsQ.isLoading ? <p className="text-xs text-muted">Loading assignments…</p> : null}
            {(assignmentsQ.data?.assignments ?? []).map((item: any) => (
              <div key={item.id} className="flex flex-col gap-2 rounded-xl border border-line p-3 sm:flex-row sm:items-center sm:justify-between">
                <div><p className="text-sm font-medium">{item.titleName} · {item.reviewerName}</p><p className="text-xs text-muted">{item.reviewerEmail} · assigned {item.createdAt}</p></div>
                <div className="flex flex-wrap gap-2">
                  <input className="min-w-40 rounded-lg border border-line bg-surface p-2 text-xs" value={revokeReasons[item.id] ?? ""} onChange={e => setRevokeReasons(v => ({ ...v, [item.id]: e.target.value }))} placeholder="Revocation reason" />
                  <Button size="sm" variant="outline" disabled={(revokeReasons[item.id] ?? "").trim().length < 8 || revoke.isPending} onClick={() => revoke.mutate({ data: { assignmentId: item.id, reason: revokeReasons[item.id] } })}>Revoke</Button>
                </div>
              </div>
            ))}
            {assignmentsQ.data?.assignments?.length === 0 ? <p className="text-xs text-muted">No active title-specific Legal Reviewer assignments.</p> : null}
            {revoke.isError ? <p role="alert" className="text-sm text-red-600">{String(revoke.error)}</p> : null}
          </div>
          {profilesQ.isError || titlesQ.isError || assignmentsQ.isError ? <p role="alert" className="text-sm text-red-600">Could not load assignment data.</p> : null}
        </section>
      ) : null}

      {isReviewer ? (
        <section className="space-y-4">
          <div>
            <h3 className="text-lg font-semibold">Assigned evidence review queue</h3>
            <p className="text-sm text-muted">Only active title assignments are shown. Missing, revoked or unverified documents are excluded.</p>
          </div>
          {evidenceQ.isLoading ? <p className="text-sm text-muted">Loading assigned evidence…</p> : null}
          {evidenceQ.isError ? <p role="alert" className="text-sm text-red-600">Assigned evidence could not be loaded.</p> : null}
          {(evidenceQ.data?.evidence ?? []).length === 0 && !evidenceQ.isLoading ? <p className="rounded-xl border border-dashed border-line p-5 text-sm text-muted">No verified documents are available under an active conflict-free title assignment.</p> : null}
          {(evidenceQ.data?.evidence ?? []).map((item: any) => {
            const decision = decisions[item.documentId] ?? "ACCEPTED_AS_EVIDENCE";
            const reason = reasons[item.documentId] ?? "";
            return (
              <article key={item.documentId} className="space-y-3 rounded-2xl border border-line bg-surface p-5">
                <div>
                  <h4 className="font-semibold">{item.titleName}</h4>
                  <p className="text-xs text-muted">{item.fileName} · {item.documentType} · {item.evidenceType}</p>
                  <p className="mt-1 text-xs text-muted">{item.documentStatus} · {item.contentType} · {item.byteSize ?? "Size not recorded"} bytes · metadata verified {item.verifiedAt ?? "date unavailable"}</p>
                </div>
                <Button variant="outline" onClick={() => openEvidence(item.documentId, item.titleId).catch(error => window.alert(String(error)))}>
                  Open private PDF
                </Button>
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="grid gap-1 text-sm">Evidence decision
                    <select className="rounded-lg border border-line bg-surface p-2" value={decision} onChange={e => setDecisions(v => ({ ...v, [item.documentId]: e.target.value as typeof decision }))}>
                      <option value="ACCEPTED_AS_EVIDENCE">Accept as evidence</option>
                      <option value="REQUEST_CHANGES">Request changes</option>
                      <option value="REJECTED_AS_EVIDENCE">Reject as evidence</option>
                    </select>
                  </label>
                  <label className="grid gap-1 text-sm">Reviewer reason (required)
                    <textarea className="min-h-20 rounded-lg border border-line bg-surface p-2" value={reason} onChange={e => setReasons(v => ({ ...v, [item.documentId]: e.target.value }))} placeholder="Record the evidence finding, missing facts or reasons." />
                  </label>
                </div>
                <Button disabled={reason.trim().length < 8 || review.isPending} onClick={() => review.mutate({ data: { titleId: item.titleId, documentId: item.documentId, decision, reason } })}>
                  {review.isPending ? "Saving…" : "Record independent review"}
                </Button>
                {review.isError ? <p role="alert" className="text-sm text-red-600">{String(review.error)}</p> : null}
              </article>
            );
          })}
        </section>
      ) : null}
    </div>
  );
}
