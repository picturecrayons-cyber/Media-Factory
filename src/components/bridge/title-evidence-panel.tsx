import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";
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

type EvidenceRow = {
  id: string;
  evidenceKey: string;
  label: string;
  reviewerRole: "LEGAL" | "RIGHTS" | "QC" | "DISTRIBUTION";
  status: "MISSING" | "RECEIVED" | "VERIFIED" | "REJECTED";
  documentId?: string | null;
  fileName?: string | null;
  fileSizeBytes?: number | null;
  sha256?: string | null;
  uploadedBy?: string | null;
  receivedAt?: string | null;
};

const STATUS_CLASS: Record<EvidenceRow["status"], string> = {
  MISSING: "border-line text-muted",
  RECEIVED: "border-sky-500/40 text-sky-700",
  VERIFIED: "border-emerald-500/40 text-emerald-700",
  REJECTED: "border-red-500/40 text-red-700",
};

export function TitleEvidencePanel({ titleId, actor }: { titleId: string; actor: BridgeActor }) {
  const qc = useQueryClient();
  const owner = !actor.internalRole && ["independent_creator", "studio"].includes(actor.accountType);
  const admin = actor.internalRole === "admin" || actor.internalRole === "super_admin";
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [reviewerUserId, setReviewerUserId] = useState("");
  const [reviewerRole, setReviewerRole] = useState<EvidenceRow["reviewerRole"]>("LEGAL");

  const checklist = useQuery({
    queryKey: ["title-evidence", titleId, actor.userId, actor.internalRole ?? actor.accountType],
    queryFn: () => getTitleEvidenceChecklist({ data: { titleId } }),
    retry: 1,
  });

  const refresh = () => qc.invalidateQueries({ queryKey: ["title-evidence", titleId] });

  const initialize = useMutation({
    mutationFn: () => initializeTitleEvidenceChecklist({ data: { titleId } }),
    onSuccess: () => { toast.success("Evidence checklist initialized"); void refresh(); },
    onError: (error) => toast.error(error.message),
  });

  const assign = useMutation({
    mutationFn: () => assignTitleEvidenceReviewer({ data: { titleId, reviewerUserId, reviewerRole } }),
    onSuccess: () => { toast.success("Reviewer assigned"); setReviewerUserId(""); void refresh(); },
    onError: (error) => toast.error(error.message),
  });

  async function upload(requirementId: string, file: File) {
    if (file.type !== "application/pdf" || file.size > 20 * 1024 * 1024) {
      toast.error("Upload a PDF no larger than 20 MB");
      return;
    }
    try {
      const signed = await requestTitleEvidenceUpload({
        data: { titleId, requirementId, fileName: file.name, fileSizeBytes: file.size, contentType: "application/pdf" },
      });
      const { error } = await supabase.storage.from(signed.bucket).uploadToSignedUrl(
        signed.path, signed.token, file, { contentType: "application/pdf", upsert: false },
      );
      if (error) throw error;
      await finalizeTitleEvidenceUpload({
        data: { titleId, requirementId, documentId: signed.documentId, path: signed.path, fileName: file.name },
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
      toast.error(error instanceof Error ? error.message : "Evidence download failed");
    }
  }

  const decide = useMutation({
    mutationFn: (input: { requirementId: string; decision: "VERIFIED" | "REJECTED" }) =>
      decideTitleEvidence({ data: { titleId, ...input, note: reviewNotes[input.requirementId] ?? "" } }),
    onSuccess: () => { toast.success("Reviewer decision recorded"); void refresh(); },
    onError: (error) => toast.error(error.message),
  });

  const rows = (checklist.data ?? []) as EvidenceRow[];

  return (
    <section className="space-y-4 rounded-2xl border border-line bg-surface p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-accent">Evidence control</p>
          <h2 className="mt-1 font-display text-xl font-semibold">Owner evidence & independent review</h2>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-muted">
            Owner uploads are immutable submissions. Owners can see checklist status but cannot view or download submitted legal documents.
            Intake does not approve rights, QC, licensing or Loop publication.
          </p>
        </div>
        {admin ? (
          <Button type="button" variant="outline" disabled={initialize.isPending} onClick={() => initialize.mutate()}>
            Initialize checklist
          </Button>
        ) : null}
      </div>

      {admin && actor.internalRole === "super_admin" ? (
        <div className="grid gap-2 rounded-xl border border-line p-3 sm:grid-cols-[1fr_170px_auto]">
          <input value={reviewerUserId} onChange={(event) => setReviewerUserId(event.target.value)}
            placeholder="Reviewer Bridge user ID" className="h-10 min-w-0 rounded-lg border border-line bg-bg px-3 text-sm" />
          <select value={reviewerRole} onChange={(event) => setReviewerRole(event.target.value as EvidenceRow["reviewerRole"])}
            className="h-10 rounded-lg border border-line bg-bg px-3 text-sm">
            <option value="LEGAL">Legal</option><option value="RIGHTS">Rights</option>
            <option value="QC">QC</option><option value="DISTRIBUTION">Distribution</option>
          </select>
          <Button type="button" disabled={!reviewerUserId.trim() || assign.isPending} onClick={() => assign.mutate()}>
            Assign reviewer
          </Button>
        </div>
      ) : null}

      {checklist.isPending ? <p className="text-sm text-muted">Loading evidence checklist…</p> : null}
      {checklist.isError ? (
        <div role="alert" className="rounded-lg border border-line p-3 text-sm">
          <p>Evidence checklist unavailable: {checklist.error.message}</p>
          <Button type="button" variant="outline" className="mt-2" onClick={() => void checklist.refetch()}>Retry</Button>
        </div>
      ) : null}
      {checklist.isSuccess && rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line p-4 text-sm text-muted">
          Checklist has not been initialized for this title. Super Admin must initialize it before evidence submission.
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
              <span className={`rounded-full border px-2.5 py-1 text-[10px] font-semibold tracking-wide ${STATUS_CLASS[row.status]}`}>
                {row.status}
              </span>
            </div>

            {owner && ["MISSING", "REJECTED"].includes(row.status) ? (
              <label className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted">
                <span>Upload signed PDF (max 20 MB)</span>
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
                <button type="button" onClick={() => void download(row.documentId!)} className="font-semibold underline underline-offset-2">Open secure PDF</button>
              </div>
            ) : null}

            {!owner && row.status === "RECEIVED" && actor.internalRole &&
              ((row.reviewerRole === "LEGAL" || row.reviewerRole === "RIGHTS") ? actor.internalRole === "legal_reviewer" :
                row.reviewerRole === "QC" ? actor.internalRole === "qc_reviewer" : actor.internalRole === "admin") ? (
              <div className="mt-3 space-y-2">
                <textarea value={reviewNotes[row.id] ?? ""} onChange={(event) => setReviewNotes((prev) => ({ ...prev, [row.id]: event.target.value }))}
                  placeholder="Record evidence-based review notes (required)" rows={2}
                  className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm" />
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" disabled={(reviewNotes[row.id] ?? "").trim().length < 3 || decide.isPending}
                    onClick={() => decide.mutate({ requirementId: row.id, decision: "VERIFIED" })}>Verify evidence</Button>
                  <Button type="button" size="sm" variant="outline" disabled={(reviewNotes[row.id] ?? "").trim().length < 3 || decide.isPending}
                    onClick={() => decide.mutate({ requirementId: row.id, decision: "REJECTED" })}>Reject / request correction</Button>
                </div>
              </div>
            ) : null}
          </div>
        ))}
      </div>
      <p className="text-[11px] leading-relaxed text-muted">
        Every upload and reviewer decision is recorded in an append-only audit trail. A new correction is uploaded as a new document; previous evidence is not overwritten or deleted.
      </p>
    </section>
  );
}
