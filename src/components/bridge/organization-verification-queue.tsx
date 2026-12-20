import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  listOrganizationVerificationQueue,
  requestOrganizationDocumentDownload,
  reviewOrganizationDocument,
} from "@/lib/bridge/organization-profile-api";
import { ORGANIZATION_DOCUMENT_LABELS, type OrganizationDocumentType } from "@/lib/bridge/organization-profile";
import { orgVerificationLabel, ORG_QUEUE_EMPTY_MESSAGE } from "@/lib/bridge/users-access-safeguards";

export function OrganizationVerificationQueue() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["organization-verification-queue"],
    queryFn: () => listOrganizationVerificationQueue(),
    retry: 1,
  });
  const [notes, setNotes] = useState<Record<string, string>>({});

  const review = useMutation({
    mutationFn: (input: { documentId: string; decision: "VERIFIED" | "REJECTED" }) =>
      reviewOrganizationDocument({
        data: { ...input, note: notes[input.documentId]?.trim() || (input.decision === "VERIFIED" ? "Verified against organisation profile" : "") },
      }),
    onSuccess: () => {
      toast("Document review recorded");
      queryClient.invalidateQueries({ queryKey: ["organization-verification-queue"] });
    },
    onError: (err) => toast(err instanceof Error ? err.message : "Review failed"),
  });

  if (query.isPending) return null;
  if (query.isError)
    return (
      <section className="rounded-2xl border border-line bg-surface p-4">
        <p role="alert" className="text-sm text-accent">Organisation verification queue unavailable.</p>
      </section>
    );
  if (!query.data.enabled)
    return (
      <section className="rounded-2xl border border-line bg-surface p-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Organisation verification</h3>
        <p className="mt-2 text-sm text-muted">{query.data.message}</p>
      </section>
    );

  const { queue, orphanDocuments } = query.data;
  if (!queue.length && !orphanDocuments.length)
    return (
      <section className="rounded-2xl border border-line bg-surface p-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Organisation verification</h3>
        <p className="mt-2 text-sm text-muted">{ORG_QUEUE_EMPTY_MESSAGE}</p>
      </section>
    );

  const docRow = (doc: { id: string; documentType: string; fileName: string; status: string }) => (
    <li key={doc.id} className="space-y-2 py-3">
      <p className="text-sm">
        {ORGANIZATION_DOCUMENT_LABELS[doc.documentType as OrganizationDocumentType] ?? doc.documentType}
        {" · "}
        {doc.fileName}
      </p>
      <div className="flex flex-wrap gap-2">
        <input
          className="h-9 min-w-56 flex-1 rounded-xl border border-line bg-surface px-3 text-sm"
          placeholder="Review note (required to reject)"
          value={notes[doc.id] ?? ""}
          onChange={(e) => setNotes((prev) => ({ ...prev, [doc.id]: e.target.value }))}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={async () => {
            try {
              const signed = await requestOrganizationDocumentDownload({ data: { documentId: doc.id } });
              window.open(signed.url, "_blank", "noopener,noreferrer");
            } catch (err) {
              toast(err instanceof Error ? err.message : "Could not open document");
            }
          }}
        >
          Open
        </Button>
        <Button type="button" size="sm" disabled={review.isPending} onClick={() => review.mutate({ documentId: doc.id, decision: "VERIFIED" })}>
          Verify
        </Button>
        <Button type="button" variant="danger" size="sm" disabled={review.isPending} onClick={() => review.mutate({ documentId: doc.id, decision: "REJECTED" })}>
          Reject
        </Button>
      </div>
    </li>
  );

  return (
    <section className="space-y-4 rounded-2xl border border-line bg-surface p-4">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
        Organisation verification ({queue.length})
      </h3>
      {queue.map((entry) => (
        <div key={entry.userId} className="rounded-xl border border-line p-4">
          <p className="text-sm font-semibold">
            {entry.profile?.legalName ?? entry.displayName}
            {entry.profile?.bannerName ? ` · ${entry.profile.bannerName}` : ""}
          </p>
          <p className="text-sm text-muted">
            {entry.displayName} · {entry.email} · {entry.accountType.replaceAll("_", " ")} ·{" "}
            {orgVerificationLabel(entry.profile?.verificationStatus)}
          </p>
          <p className="mt-1 text-sm text-muted">
            GSTIN {entry.profile?.gstinMasked ?? (entry.profile?.gstRegistered ? "missing" : "not registered")}
            {" · PAN "}
            {entry.profile?.panMasked ?? "missing"}
            {" · Payout "}
            {entry.profile?.payoutAccountNumberMasked ?? "missing"}
          </p>
          {entry.documents.length ? (
            <ul className="mt-2 divide-y divide-line">{entry.documents.map(docRow)}</ul>
          ) : (
            <p className="mt-2 text-sm text-muted">Profile saved; no KYC document awaiting review.</p>
          )}
        </div>
      ))}
      {orphanDocuments.length ? (
        <div className="rounded-xl border border-line p-4">
          <p className="text-sm font-semibold">Documents without a pending profile</p>
          <ul className="divide-y divide-line">{orphanDocuments.map((entry) => docRow(entry.document))}</ul>
        </div>
      ) : null}
    </section>
  );
}
