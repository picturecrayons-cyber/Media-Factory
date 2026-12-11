import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { getBearerToken } from "@/lib/auth/client";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { listTitles } from "@/lib/bridge/titles";
import { getTitleWorkflow } from "@/lib/bridge/workflow";
import { reviewLegalEvidence } from "@/lib/bridge/legal-evidence-review";

type EvidenceDecision = "ACCEPTED_AS_EVIDENCE" | "REQUEST_CHANGES" | "REJECTED_AS_EVIDENCE";
type EvidenceSource = "creator_document" | "production_asset";
type ReviewInput = { titleId: string; documentId: string; sourceKind: EvidenceSource; decision: EvidenceDecision };

function PrivateAssetPreview({ assetId, fileName, contentType }: { assetId: string; fileName: string; contentType: string | null }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  async function openPreview() {
    setLoading(true);
    setError("");
    try {
      const token = await getBearerToken();
      if (!token) throw new Error("Your authenticated session has expired.");
      const response = await fetch(`/api/internal/production-asset/${encodeURIComponent(assetId)}`, {
        headers: { Authorization: `Bearer ${token}` },
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) throw new Error(response.status === 403 ? "Independent reviewer access denied." : "Private asset preview unavailable.");
      const blob = await response.blob();
      const nextUrl = URL.createObjectURL(blob);
      setUrl((current) => { if (current) URL.revokeObjectURL(current); return nextUrl; });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Private asset preview unavailable.");
    } finally {
      setLoading(false);
    }
  }
  return (
    <div className="space-y-2">
      <Button size="sm" variant="outline" disabled={loading} onClick={openPreview}>
        {loading ? "Opening private preview…" : url ? "Reload private preview" : "View private evidence"}
      </Button>
      {error ? <p role="alert" className="text-xs text-muted">{error}</p> : null}
      {url && contentType?.startsWith("image/") ? (
        <img src={url} alt={fileName} className="max-h-[32rem] max-w-full rounded-lg border border-line object-contain" />
      ) : null}
      {url && contentType === "application/pdf" ? (
        <iframe src={url} title={fileName} className="h-[32rem] w-full rounded-lg border border-line" />
      ) : null}
      {url ? <p className="text-xs text-muted">Private preview loaded. Access is audited; no OCI URL or object key is exposed.</p> : null}
    </div>
  );
}

function EvidenceCard({ titleId, sourceKind, evidence, reasons, setReason, submit, pending }: {
  titleId: string;
  sourceKind: EvidenceSource;
  evidence: any;
  reasons: Record<string, string>;
  setReason: (key: string, value: string) => void;
  submit: (input: ReviewInput) => void;
  pending: boolean;
}) {
  const id = String(evidence.document_id);
  const key = sourceKind + ":" + id;
  const reason = reasons[key] ?? "";
  const terminal = evidence.legal_review_decision === "ACCEPTED_AS_EVIDENCE" || evidence.legal_review_decision === "REJECTED_AS_EVIDENCE";
  const sourceReady = sourceKind === "creator_document"
    ? evidence.status === "VERIFIED" && !evidence.revoked_at
    : evidence.has_recorded_uploader && Number(evidence.file_size) > 0;
  const label = sourceKind === "creator_document"
    ? evidence.file_name
    : evidence.file_name + " · " + evidence.category;
  return (
    <div className="space-y-2 rounded-xl border border-line p-3">
      <div className="flex flex-wrap justify-between gap-2">
        <div>
          <p className="text-sm font-medium">{label}</p>
          <p className="text-xs text-muted">
            {sourceKind === "creator_document"
              ? evidence.document_type + " · " + evidence.evidence_type + " · " + evidence.status
              : (evidence.content_type ?? "Type not recorded") + " · " + Number(evidence.file_size).toLocaleString() + " bytes"}
          </p>
        </div>
        <span className="text-xs text-muted">{evidence.legal_review_decision ?? "PENDING REVIEW"}</span>
      </div>
      {sourceKind === "production_asset" ? (
        <PrivateAssetPreview assetId={id} fileName={evidence.file_name} contentType={evidence.content_type} />
      ) : null}
      {evidence.legal_review_decision ? (
        <p className="text-xs text-muted">
          Previous decision: {evidence.legal_review_decision} · {evidence.legal_reviewed_at ? new Date(evidence.legal_reviewed_at).toLocaleString() : "timestamp unavailable"}
        </p>
      ) : null}
      <label className="block space-y-1 text-xs text-muted">
        Review reason (required)
        <textarea value={reason} onChange={(event) => setReason(key, event.target.value)} minLength={8} maxLength={2000} rows={2}
          className="w-full rounded-lg border border-line bg-elevated p-2 text-fg"
          placeholder="Record the evidence-specific basis for this decision." />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={pending || terminal || !sourceReady || reason.trim().length < 8}
          onClick={() => submit({ titleId, documentId: id, sourceKind, decision: "ACCEPTED_AS_EVIDENCE" })}>Accept evidence</Button>
        <Button size="sm" variant="outline" disabled={pending || terminal || reason.trim().length < 8}
          onClick={() => submit({ titleId, documentId: id, sourceKind, decision: "REQUEST_CHANGES" })}>Request changes</Button>
        <Button size="sm" variant="outline" disabled={pending || terminal || reason.trim().length < 8}
          onClick={() => submit({ titleId, documentId: id, sourceKind, decision: "REJECTED_AS_EVIDENCE" })}>Reject evidence</Button>
      </div>
      {!sourceReady ? <p className="text-xs text-muted">Review disabled: verified/active document or recorded production-asset uploader is missing.</p> : null}
      {terminal ? <p className="text-xs text-muted">This evidence has a terminal decision. Ask the authorized administrator to follow the correction workflow if new evidence is submitted.</p> : null}
    </div>
  );
}

/** Dedicated, Legal-Reviewer-only evidence decision workstation. */
export function LegalEvidenceReviewDesk() {
  const qc = useQueryClient();
  const titlesQ = useQuery({ queryKey: ["legal-review-titles"], queryFn: () => listTitles() });
  const titles = titlesQ.data?.titles ?? [];
  const workflows = useQueries({
    queries: titles.map((title) => ({
      queryKey: ["legal-evidence-workflow", title.id],
      queryFn: () => getTitleWorkflow({ data: { titleId: title.id } }),
      enabled: Boolean(title.id),
      retry: 1,
    })),
  });
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const mutation = useMutation({
    mutationFn: (input: ReviewInput) => reviewLegalEvidence({
      data: { ...input, reason: reasons[input.sourceKind + ":" + input.documentId] ?? "" },
    }),
    onSuccess: (_result, input) => {
      toast.success("Evidence review recorded. Rights and publication remain unchanged.");
      setReasons((current) => ({ ...current, [input.sourceKind + ":" + input.documentId]: "" }));
      void qc.invalidateQueries({ queryKey: ["legal-evidence-workflow", input.titleId] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Evidence review failed"),
  });

  if (titlesQ.isPending) return <p className="text-sm text-muted">Loading Legal Review queue…</p>;
  if (titlesQ.isError) return <p role="alert" className="text-sm">Legal Review queue unavailable. No empty queue is assumed.</p>;

  return (
    <section className="space-y-5">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wider text-accent">Independent reviewer workstation</p>
        <h2 className="mt-1 font-display text-2xl font-semibold">Legal Evidence Review</h2>
        <p className="mt-2 text-sm text-muted">Review title-linked verified documents and production asset records. Decisions are append-only and do not approve rights, accept licences, or authorize publication.</p>
      </header>
      {titles.map((title, index) => {
        const workflow = workflows[index];
        const documents = workflow.data?.documents ?? [];
        const assets = workflow.data?.productionAssets ?? [];
        return (
          <article key={title.id} className="space-y-3 rounded-2xl border border-line bg-surface p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><h3 className="font-semibold">{title.name}</h3><p className="text-xs text-muted">{title.language} · {title.status.replaceAll("_", " ")}</p></div>
              <span className="text-xs text-muted">
                {workflow.isPending ? "Loading evidence…" : workflow.isError ? "Evidence unavailable" : documents.length + " documents · " + assets.length + " production assets"}
              </span>
            </div>
            {workflow.isError ? <p role="alert" className="text-xs text-muted">Evidence could not be loaded. No review action is available.</p> : null}
            {!workflow.isPending && !workflow.isError && documents.length === 0 && assets.length === 0
              ? <p className="text-xs text-muted">No linked legal evidence or production assets found.</p> : null}
            {documents.map((evidence: any) => (
              <EvidenceCard key={"creator:" + evidence.document_id} titleId={title.id} sourceKind="creator_document"
                evidence={evidence} reasons={reasons} setReason={(key, value) => setReasons((current) => ({ ...current, [key]: value }))}
                submit={(input) => mutation.mutate(input)} pending={mutation.isPending} />
            ))}
            {assets.map((evidence: any) => (
              <EvidenceCard key={"asset:" + evidence.document_id} titleId={title.id} sourceKind="production_asset"
                evidence={evidence} reasons={reasons} setReason={(key, value) => setReasons((current) => ({ ...current, [key]: value }))}
                submit={(input) => mutation.mutate(input)} pending={mutation.isPending} />
            ))}
          </article>
        );
      })}
      <p className="text-xs text-muted">Separate owner acceptance, signed agreements, rights-scope approval, licensing, QC, destination certification and Founder authorization remain independent gates.</p>
    </section>
  );
}
