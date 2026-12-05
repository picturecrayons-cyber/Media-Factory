import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  confirmCreatorDocumentUpload,
  listCreatorDocuments,
  linkCreatorDocumentToTitle,
  listTitleDocumentEvidence,
  requestCreatorDocumentDownload,
  requestCreatorDocumentUpload,
} from "@/lib/bridge/creator-documents";
import { listTitles } from "@/lib/bridge/titles";

const DOCUMENT_TYPES = [
  ["FINISHED_FILM_AGREEMENT", "Finished-film agreement"],
  ["STORY_CONCEPT_AGREEMENT", "Story / concept agreement"],
  ["DISTRIBUTION_AGREEMENT", "Distribution agreement"],
  ["OWNERSHIP_CHAIN_OF_TITLE", "Ownership / chain of title"],
  ["AUTHOR_ASSIGNMENT", "Author assignment"],
  ["MUSIC_RIGHTS", "Music rights"],
  ["OTHER", "Other supporting document"],
] as const;

type DocumentType = (typeof DOCUMENT_TYPES)[number][0];

function message(error: unknown) {
  const detail = error instanceof Error ? error.message : "";
  if (/OCI|Object Storage|storage upload|pre-authenticated|namespace|bucket|credential|PEM|fingerprint/i.test(detail)) {
    return "Document storage is temporarily unavailable. Please try again later.";
  }
  if (/forbidden|not found|not available to your account/i.test(detail)) {
    return "This document or film is not available to your account.";
  }
  return detail || "The request could not be completed. Please try again.";
}

export function CreatorDocumentVault({
  userId,
  initialTitleId,
  accessMode = "owner",
}: {
  userId: string;
  initialTitleId?: string;
  accessMode?: "owner" | "reviewer" | "none";
}) {
  const queryClient = useQueryClient();
  const [documentType, setDocumentType] = useState<DocumentType>("FINISHED_FILM_AGREEMENT");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedTitle, setSelectedTitle] = useState(initialTitleId ?? "");
  const [notice, setNotice] = useState("");
  const [errorText, setErrorText] = useState("");

  useEffect(() => { if (initialTitleId) setSelectedTitle(initialTitleId); }, [initialTitleId]);

  const documentsQ = useQuery({
    queryKey: ["bridge-creator-documents", userId],
    queryFn: () => listCreatorDocuments(),
    retry: 1,
    enabled: accessMode === "owner",
  });
  const titlesQ = useQuery({
    queryKey: ["bridge-titles", userId],
    queryFn: () => listTitles(),
    retry: 1,
    enabled: accessMode === "owner",
  });
  const titles = useMemo(() => titlesQ.data?.titles ?? [], [titlesQ.data]);
  const evidenceQ = useQuery({
    queryKey: ["bridge-title-document-evidence", userId, selectedTitle],
    queryFn: () => listTitleDocumentEvidence({ data: { titleId: selectedTitle } }),
    enabled: Boolean(selectedTitle) && accessMode !== "none",
    retry: 1,
  });

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!selectedFile) throw new Error("Choose a PDF document first.");
      if (selectedFile.type !== "application/pdf" && !selectedFile.name.toLowerCase().endsWith(".pdf")) {
        throw new Error("Choose a PDF document.");
      }
      if (selectedFile.size <= 0 || selectedFile.size > 50 * 1024 * 1024) {
        throw new Error("The PDF must be smaller than or equal to 50 MB.");
      }
      const signed = await requestCreatorDocumentUpload({
        data: {
          documentType,
          fileName: selectedFile.name,
          contentType: "application/pdf",
          byteSize: selectedFile.size,
        },
      });
      const uploaded = await fetch(signed.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": "application/pdf" },
        body: selectedFile,
      });
      if (!uploaded.ok) throw new Error(`Private storage upload failed (HTTP ${uploaded.status}).`);
      return confirmCreatorDocumentUpload({ data: { documentId: signed.documentId } });
    },
    onSuccess: async (result) => {
      setSelectedFile(null);
      setSelectedDocumentId(result.documentId);
      setErrorText("");
      await queryClient.invalidateQueries({ queryKey: ["bridge-creator-documents", userId] });
      if (initialTitleId) {
        setNotice("Document verified. Attaching it to this title…");
        linkMutation.mutate(result.documentId);
      } else {
        setNotice("Document uploaded and verified. Select your film below to attach it.");
      }
    },
    onError: (error) => {
      setErrorText(message(error));
      setNotice("");
    },
  });

  const linkMutation = useMutation({
    mutationFn: (uploadedDocumentId?: string) => {
      if (!selectedTitle) throw new Error("Choose a title.");
      const documentId = uploadedDocumentId ?? selectedDocumentId;
      if (!documentId) throw new Error("Choose a verified document.");
      const document = (documentsQ.data?.documents ?? []).find(
        (item) => item.id === documentId && item.status === "VERIFIED",
      );
      const evidenceType = uploadedDocumentId && initialTitleId
        ? documentType
        : document?.document_type as DocumentType | undefined;
      if (!evidenceType) throw new Error("Choose a verified document.");
      return linkCreatorDocumentToTitle({
        data: {
          titleId: selectedTitle,
          documentId,
          evidenceType,
        },
      });
    },
    onSuccess: async () => {
      setNotice("Verified document attached to this title. Legal review remains separate.");
      setErrorText("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["bridge-title-document-evidence", userId, selectedTitle] }),
        queryClient.invalidateQueries({ queryKey: ["title-document-evidence", selectedTitle] }),
        queryClient.invalidateQueries({ queryKey: ["title-workflow", selectedTitle] }),
      ]);
    },
    onError: (error) => {
      setErrorText(message(error));
      setNotice("");
    },
  });

  const [selectedDocumentId, setSelectedDocumentId] = useState("");
  const verifiedDocuments = (documentsQ.data?.documents ?? []).filter((doc) => doc.status === "VERIFIED");

  if (accessMode === "none") return null;

  async function download(documentId: string) {
    setErrorText("");
    const opened = window.open("about:blank", "_blank");
    if (!opened) {
      setErrorText("Allow pop-ups for this site, then try the secure download again.");
      return;
    }
    opened.opener = null;
    try {
      const result = await requestCreatorDocumentDownload({ data: { documentId } });
      opened.location.href = result.url;
    } catch (error) {
      opened.close();
      setErrorText(message(error));
    }
  }

  if (accessMode === "reviewer") {
    return (
      <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6 space-y-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-accent">Restricted evidence</p>
          <h2 className="mt-1 font-display text-xl font-semibold">Legal & ownership documents</h2>
          <p className="mt-2 text-sm text-muted">Inspection access only. Legal approval remains a separate Legal Reviewer or Super Admin action.</p>
        </div>
        {evidenceQ.isPending ? <p className="text-sm text-muted">Loading linked evidence…</p> : null}
        {evidenceQ.isError ? <p role="alert" className="text-sm text-red-600">Linked evidence is unavailable. Check your access assurance and retry.</p> : null}
        {(evidenceQ.data?.evidence ?? []).map((item) => (
          <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line p-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{item.file_name}</p>
              <p className="mt-1 text-xs text-muted">{item.evidence_type.replaceAll("_", " ")} · verified</p>
            </div>
            <button type="button" onClick={() => void download(item.document_id)} className="text-sm font-semibold text-accent hover:underline">
              Secure download
            </button>
          </div>
        ))}
        {!evidenceQ.isPending && !evidenceQ.isError && !evidenceQ.data?.evidence.length
          ? <p className="rounded-lg border border-dashed border-line p-4 text-sm text-muted">No verified legal evidence is attached to this title.</p>
          : null}
      </section>
    );
  }

  return (
    <section className="rounded-2xl border border-line bg-surface p-5 sm:p-6 space-y-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-accent">Title documents</p>
        <h2 className="mt-1 font-display text-xl font-semibold">Legal & supporting documents</h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted">
          Upload a PDF, let Bridge verify it, and attach it directly to this title. Documents remain private and are visible only to authorized roles.
          Uploading or linking a document does not approve rights or publish a title.
        </p>
      </div>

      {!initialTitleId ? <ol className="grid gap-3 sm:grid-cols-3" aria-label="Document upload steps">
        <li className="rounded-xl border border-line p-3">
          <p className="text-xs font-semibold text-accent">STEP 1</p>
          <p className="mt-1 font-semibold">Choose document</p>
          <p className="mt-1 text-xs text-muted">Select its category and PDF.</p>
        </li>
        <li className="rounded-xl border border-line p-3">
          <p className="text-xs font-semibold text-accent">STEP 2</p>
          <p className="mt-1 font-semibold">Upload & verify</p>
          <p className="mt-1 text-xs text-muted">Bridge secures and checks it automatically.</p>
        </li>
        <li className="rounded-xl border border-line p-3">
          <p className="text-xs font-semibold text-accent">STEP 3</p>
          <p className="mt-1 font-semibold">Attach to a film</p>
          <p className="mt-1 text-xs text-muted">Choose an authorized film and verified document.</p>
        </li>
      </ol> : null}

      <div className="rounded-xl border border-line p-4 space-y-3">
        <h3 className="font-semibold">1. Choose your document</h3>
        <label className="block text-sm">
          <span className="mb-1 block text-muted">Document category</span>
          <select value={documentType} onChange={(event) => setDocumentType(event.target.value as DocumentType)}
            className="w-full rounded-lg border border-line bg-bg px-3 py-2">
            {DOCUMENT_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-muted">PDF file · maximum 50 MB</span>
          <input type="file" accept="application/pdf,.pdf" onChange={(event) => setSelectedFile(event.target.files?.[0] ?? null)}
            className="block w-full text-sm file:mr-3 file:rounded-full file:border-0 file:bg-accent/10 file:px-3 file:py-2 file:font-semibold" />
        </label>
        {selectedFile ? <p className="text-xs text-muted">{selectedFile.name} · {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB</p> : null}
        <button type="button" disabled={!selectedFile || uploadMutation.isPending}
          onClick={() => uploadMutation.mutate()}
          className="rounded-full bg-accent px-4 py-2 text-sm font-semibold text-bg disabled:opacity-50">
          {uploadMutation.isPending ? "Uploading and verifying…" : "2. Upload & verify"}
        </button>
        <p className="text-xs text-muted">Bridge checks the PDF and verifies the stored copy before it becomes available to attach.</p>
      </div>

      {!initialTitleId ? <div className="rounded-xl border border-line p-4 space-y-3">
        <h3 className="font-semibold">3. Attach to your film</h3>
        {initialTitleId ? (
          <p className="text-sm"><span className="mb-1 block text-muted">Selected film</span><strong>{titles.find((title) => title.id === initialTitleId)?.name ?? "This film"}</strong></p>
        ) : (
          <label className="block text-sm">
            <span className="mb-1 block text-muted">Your authorized film</span>
            <select value={selectedTitle} onChange={(event) => setSelectedTitle(event.target.value)}
              className="w-full rounded-lg border border-line bg-bg px-3 py-2">
              <option value="">Select a film</option>
              {titles.map((title) => <option key={title.id} value={title.id}>{title.name}</option>)}
            </select>
          </label>
        )}
        <label className="block text-sm">
          <span className="mb-1 block text-muted">Verified document</span>
          <select value={selectedDocumentId} onChange={(event) => setSelectedDocumentId(event.target.value)}
            className="w-full rounded-lg border border-line bg-bg px-3 py-2">
            <option value="">Select a verified document</option>
            {verifiedDocuments.map((doc) => <option key={doc.id} value={doc.id}>{doc.file_name}</option>)}
          </select>
        </label>
        <button type="button" disabled={!selectedTitle || !selectedDocumentId || linkMutation.isPending}
          onClick={() => linkMutation.mutate()}
          className="rounded-full border border-line-strong px-4 py-2 text-sm font-semibold disabled:opacity-50">
          {linkMutation.isPending ? "Attaching…" : "Attach document to film"}
        </button>
        {titlesQ.isPending ? <p className="text-xs text-muted">Loading your authorized films…</p> : null}
        {titlesQ.isError ? <p className="text-xs text-muted">Your film list could not be loaded. Refresh the page and try again.</p> : null}
      </div> : (
        <p className="rounded-lg border border-line bg-bg p-3 text-sm text-muted">
          This document will be verified and attached to the current title automatically. Legal approval remains a separate review.
        </p>
      )}

      {errorText ? <p role="alert" className="rounded-lg border border-red-500/40 bg-red-500/5 p-3 text-sm">{errorText}</p> : null}
      {notice ? <p role="status" className="rounded-lg border border-line bg-bg p-3 text-sm">{notice}</p> : null}

      <div className="space-y-2 border-t border-line pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{initialTitleId ? "Other private documents" : "Your documents"}</h3>
          <span className="text-xs text-muted">Private to your Creator account or Studio organization</span>
        </div>
        {documentsQ.isPending ? <p className="text-sm text-muted">Loading documents…</p> : null}
        {documentsQ.isError ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-muted">
            <p>Documents could not be loaded.</p>
            <button type="button" onClick={() => void documentsQ.refetch()} disabled={documentsQ.isFetching}
              className="rounded-lg border border-line px-3 py-2 font-semibold disabled:opacity-50">
              {documentsQ.isFetching ? "Retrying…" : "Retry"}
            </button>
          </div>
        ) : null}
        {!documentsQ.isPending && !documentsQ.isError &&
          !(documentsQ.data?.documents ?? []).some((doc) =>
            !initialTitleId || !(evidenceQ.data?.evidence ?? []).some((item) => item.document_id === doc.id)
          )
          ? <p className="rounded-lg border border-dashed border-line p-4 text-sm text-muted">
              {initialTitleId ? "No other private documents." : "No documents yet. Upload your first PDF above."}
            </p>
          : null}
        {(documentsQ.data?.documents ?? []).filter((doc) =>
          !initialTitleId || !(evidenceQ.data?.evidence ?? []).some((item) => item.document_id === doc.id)
        ).map((doc) => (
          <div key={doc.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line p-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{doc.file_name}</p>
              <p className="mt-1 text-xs text-muted">{doc.document_type.replaceAll("_", " ")} · {doc.status} · {doc.byte_size ? (Number(doc.byte_size) / (1024 * 1024)).toFixed(2) + " MB" : "size unavailable"}</p>
            </div>
            {doc.status === "VERIFIED" ? <button type="button" onClick={() => void download(doc.id)} className="text-sm font-semibold text-accent hover:underline">Secure download</button> : null}
          </div>
        ))}
      </div>

      {selectedTitle ? (
        <div className="space-y-2 border-t border-line pt-4">
          <h3 className="font-semibold">Documents attached to this film</h3>
          {evidenceQ.isPending ? <p className="text-sm text-muted">Loading attached documents…</p> : null}
          {evidenceQ.isError ? <p className="text-sm text-muted">Attached documents could not be loaded.</p> : null}
          {(evidenceQ.data?.evidence ?? []).map((item) => (
            <div key={item.id} className="rounded-lg border border-line p-3 text-sm">
              <p className="font-medium">{item.file_name}</p>
              <p className="mt-1 text-xs text-muted">{item.evidence_type.replaceAll("_", " ")} · verified</p>
            </div>
          ))}
          {!evidenceQ.isPending && !evidenceQ.isError && !evidenceQ.data?.evidence.length
            ? <p className="text-sm text-muted">No verified documents attached yet.</p>
            : null}
        </div>
      ) : null}
    </section>
  );
}
