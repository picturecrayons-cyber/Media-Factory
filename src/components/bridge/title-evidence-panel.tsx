import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { BridgeActor } from "@/lib/bridge/session";
import {
  assignTitleEvidenceReviewer,
  decideTitleEvidence,
  finalizeTitleEvidenceUpload,
  getTitleEvidenceChecklist,
  getTitleEvidenceDownloadUrl,
  initializeTitleEvidenceChecklist,
  requestTitleEvidenceUpload,
} from "@/lib/bridge/title-evidence";

type EvidenceRole = "LEGAL" | "RIGHTS" | "QC" | "DISTRIBUTION";
type EvidenceStatus = "MISSING" | "RECEIVED" | "VERIFIED" | "REJECTED";
type EvidenceRow = {
  id: string;
  evidenceKey: string;
  label: string;
  reviewerRole: EvidenceRole;
  status: EvidenceStatus;
  ownerCorrectionNote?: string | null;
  documentId?: string | null;
  fileName?: string | null;
  fileSizeBytes?: number | null;
  sha256?: string | null;
  uploadedBy?: string | null;
  receivedAt?: string | null;
};

const STATUS_STYLE: Record<EvidenceStatus, string> = {
  MISSING: "border-line text-muted",
  RECEIVED: "border-sky-500/40 text-sky-700",
  VERIFIED: "border-emerald-500/40 text-emerald-700",
  REJECTED: "border-red-500/40 text-red-700",
};

async function sha256(file: File) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function TitleEvidencePanel({ titleId, actor }: { titleId: string; actor: BridgeActor }) {
  const queryClient = useQueryClient();
  const owner = !actor.internalRole && ["independent_creator", "studio"].includes(actor.accountType);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [ownerCorrectionNotes, setOwnerCorrectionNotes] = useState<Record<string, string>>({});
  const [reviewerUserId, setReviewerUserId] = useState("");
  const [reviewerRole, setReviewerRole] = useState<EvidenceRole>("LEGAL");

  const query = useQuery({
    queryKey: ["title-evidence-checklist", titleId, actor.userId, actor.internalRole ?? actor.accountType],
    queryFn: () => getTitleEvidenceChecklist({ data: { titleId } }),
    retry: 1,
  });
  const rows = (query.data ?? []) as EvidenceRow[];
  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["title-evidence-checklist", titleId] }),
    queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] === "finished-film-submission" && query.queryKey[1] === titleId }),
  ]);
  const canInitialize = owner || actor.internalRole === "super_admin";

  const initialize = useMutation({
    mutationFn: () => initializeTitleEvidenceChecklist({ data: { titleId } }),
    onSuccess: () => { toast.success("Evidence checklist initialized"); void refresh(); },
    onError: (error) => toast.error(error.message),
  });
  const assign = useMutation({
    mutationFn: () => assignTitleEvidenceReviewer({
      data: { titleId, reviewerUserId: reviewerUserId.trim(), reviewerRole, reason: "Assigned for title evidence review" },
    }),
    onSuccess: () => { toast.success("Reviewer assignment saved"); setReviewerUserId(""); void refresh(); },
    onError: (error) => toast.error(error.message),
  });
  const decide = useMutation({
    mutationFn: (input: { requirementId: string; decision: "VERIFIED" | "REJECTED" }) =>
      decideTitleEvidence({ data: { titleId, ...input, note: (reviewNotes[input.requirementId] ?? "").trim(), ownerCorrectionNote: (ownerCorrectionNotes[input.requirementId] ?? "").trim() } }),
    onSuccess: () => { toast.success("Independent review decision recorded"); void refresh(); },
    onError: (error) => toast.error(error.message),
  });

  async function upload(requirementId: string, file: File) {
    if (file.type !== "application/pdf" || file.size < 1 || file.size > 25 * 1024 * 1024) {
      toast.error("Select a valid PDF no larger than 25 MB");
      return;
    }
    try {
      const signed = await requestTitleEvidenceUpload({
        data: { titleId, requirementId, fileName: file.name, fileSizeBytes: file.size, contentType: "application/pdf" },
      });
      const response = await fetch(signed.uploadUrl, {
        method: signed.method,
        headers: { "Content-Type": "application/pdf" },
        body: file,
        redirect: "error",
      });
      if (!response.ok) throw new Error("Private object upload failed (" + response.status + ")");
      const checksum = await sha256(file);
      await finalizeTitleEvidenceUpload({
        data: { titleId, requirementId, documentId: signed.documentId, sha256: checksum },
      });
      toast.success("Evidence received. Independent review is pending.");
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Evidence upload failed");
    }
  }

  async function download(documentId: string) {
    try {
      const result = await getTitleEvidenceDownloadUrl({ data: { titleId, documentId } });
      window.open(result.signedUrl, "_blank", "noopener,noreferrer");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Secure evidence download failed");
    }
  }

  function canReview(role: EvidenceRole) {
    if (role === "LEGAL" || role === "RIGHTS") return actor.internalRole === "legal_reviewer";
    if (role === "QC") return actor.internalRole === "qc_reviewer";
    return actor.internalRole === "admin";
  }

  return (
    <section className="space-y-4 rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-accent">Evidence control</p>
          <h2 className="mt-1 font-display text-xl font-semibold">Owner evidence & independent review</h2>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted">
            Owners can submit PDFs and see checklist status. Submitted legal documents are not readable or downloadable by Creator, Studio, Buyer or Investor accounts.
            Review decisions are separate from rights activation and Loop publication.
          </p>
        </div>
        {canInitialize && rows.length === 0 ? (
          <Button type="button" variant="outline" disabled={initialize.isPending} onClick={() => initialize.mutate()}>
            Initialize private checklist
          </Button>
        ) : null}
      </div>

      {actor.internalRole === "super_admin" ? (
        <div className="grid gap-2 rounded-xl border border-line p-3 sm:grid-cols-[1fr_170px_auto]">
          <input value={reviewerUserId} onChange={(event) => setReviewerUserId(event.target.value)}
            placeholder="Reviewer Bridge user ID" className="h-10 min-w-0 rounded-lg border border-line bg-bg px-3 text-sm" />
          <select value={reviewerRole} onChange={(event) => setReviewerRole(event.target.value as EvidenceRole)}
            className="h-10 rounded-lg border border-line bg-bg px-3 text-sm">
            <option value="LEGAL">Legal</option><option value="RIGHTS">Rights</option>
            <option value="QC">QC</option><option value="DISTRIBUTION">Distribution</option>
          </select>
          <Button type="button" disabled={!reviewerUserId.trim() || assign.isPending}
            onClick={() => assign.mutate()}>Assign reviewer</Button>
        </div>
      ) : null}

      {query.isPending ? <p className="text-sm text-muted">Loading evidence checklist…</p> : null}
      {query.isError ? (
        <div role="alert" className="rounded-lg border border-line p-3 text-sm">
          <p>Evidence checklist unavailable: {query.error.message}</p>
          <Button type="button" variant="outline" className="mt-2" onClick={() => void query.refetch()}>Retry</Button>
        </div>
      ) : null}
      {query.isSuccess && rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line p-4 text-sm text-muted">
          Checklist not initialized. The rightful owner can initialize the title's private evidence checklist here.
        </p>
      ) : null}

      <div className="space-y-2">
        {rows.map((row) => (
          <div key={row.id} className="rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">{row.label}</p>
                <p className="mt-1 text-[11px] uppercase tracking-wide text-muted">{row.reviewerRole} review</p>
              </div>
              <span className={"rounded-full border px-2.5 py-1 text-[10px] font-semibold tracking-wide " + STATUS_STYLE[row.status]}>
                {row.status}
              </span>
            </div>

            {owner && row.status === "REJECTED" && row.ownerCorrectionNote ? (
              <p className="mt-3 rounded-lg border border-red-500/30 bg-red-500/5 p-3 text-xs leading-relaxed">
                <strong>Correction required:</strong> {row.ownerCorrectionNote}
              </p>
            ) : null}

            {owner && ["MISSING", "REJECTED"].includes(row.status) ? (
              <label className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted">
                <span>Upload signed PDF (max 25 MB)</span>
                <input type="file" accept="application/pdf,.pdf" className="block max-w-full text-xs"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void upload(row.id, file);
                    event.currentTarget.value = "";
                  }} />
              </label>
            ) : null}

            {!owner && row.documentId ? (
              <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
                <span className="min-w-0 truncate text-muted">{row.fileName} · {row.fileSizeBytes ?? 0} bytes</span>
                <button type="button" onClick={() => void download(row.documentId!)}
                  className="font-semibold underline underline-offset-2">Open secure PDF</button>
              </div>
            ) : null}

            {!owner && row.status === "RECEIVED" && canReview(row.reviewerRole) ? (
              <div className="mt-3 space-y-2">
                <textarea value={reviewNotes[row.id] ?? ""}
                  onChange={(event) => setReviewNotes((prev) => ({ ...prev, [row.id]: event.target.value }))}
                  placeholder="Evidence-based reviewer note (minimum 8 characters)" rows={2}
                  className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm" />
                <textarea value={ownerCorrectionNotes[row.id] ?? ""}
                  onChange={(event) => setOwnerCorrectionNotes((prev) => ({ ...prev, [row.id]: event.target.value }))}
                  placeholder="Owner-visible correction instructions (required only for rejection)" rows={2}
                  className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm" />
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" disabled={(reviewNotes[row.id] ?? "").trim().length < 8 || decide.isPending}
                    onClick={() => decide.mutate({ requirementId: row.id, decision: "VERIFIED" })}>Verify evidence</Button>
                  <Button type="button" size="sm" variant="outline"
                    disabled={(reviewNotes[row.id] ?? "").trim().length < 8 || (ownerCorrectionNotes[row.id] ?? "").trim().length < 8 || decide.isPending}
                    onClick={() => decide.mutate({ requirementId: row.id, decision: "REJECTED" })}>Reject / request correction</Button>
                </div>
              </div>
            ) : null}
          </div>
        ))}
      </div>
      <p className="text-[11px] leading-relaxed text-muted">
        Every upload and reviewer decision is recorded in an append-only audit trail. Corrections are new documents; prior evidence is retained.
      </p>
    </section>
  );
}
