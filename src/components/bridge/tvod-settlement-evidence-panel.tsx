import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listTvodSettlementDocuments, listTvodSettlementEvidence, recordTvodSettlementEvidence } from "@/lib/bridge/tvod-reconciliation";

function localDate() { const date = new Date(); return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0"); }

export function TvodSettlementEvidencePanel({ titleId, snapshotId }: { titleId: string; snapshotId: string }) {
  const qc = useQueryClient();
  const [provider, setProvider] = useState<"RAZORPAY" | "BANK" | "OTHER">("RAZORPAY");
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState("");
  const [settledDate, setSettledDate] = useState(() => localDate());
  const [documentId, setDocumentId] = useState("");
  const [notes, setNotes] = useState("");
  const docs = useQuery({
    queryKey: ["bridge-tvod-settlement-documents", titleId],
    queryFn: () => listTvodSettlementDocuments({ data: { titleId } }),
    retry: 1,
  });
  const evidence = useQuery({
    queryKey: ["bridge-tvod-settlement-evidence", snapshotId],
    queryFn: () => listTvodSettlementEvidence({ data: { snapshotId, limit: 10 } }),
    retry: 1,
  });
  const save = useMutation({
    mutationFn: () => {
      const numericAmount = Number(amount);
      if (!Number.isFinite(numericAmount) || numericAmount < 0 || numericAmount > 100_000_000_000) throw new Error("Enter a valid settlement amount in INR.");
      if (!reference.trim() || !documentId) throw new Error("Enter the settlement reference and select a verified title document.");
      return recordTvodSettlementEvidence({ data: {
        snapshotId,
        titleId,
        provider,
        externalReference: reference.trim(),
        amountPaise: Math.round(numericAmount * 100),
        settledAt: new Date(settledDate + "T00:00:00.000Z").toISOString(),
        evidenceDocumentId: documentId,
        notes: notes || null,
      } });
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["bridge-tvod-settlement-evidence", snapshotId] });
      setReference(""); setAmount(""); setDocumentId(""); setNotes("");
    },
  });
  return (
    <div className="border-t border-line pt-4 space-y-3">
      <h3 className="text-sm font-semibold">External settlement evidence</h3>
      <p className="text-xs text-muted">Attach an existing verified, title-linked document. This immutable record remains UNVERIFIED; it does not confirm receipt or authorize payout.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Provider
          <select className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-elevated px-3" value={provider} onChange={(e) => setProvider(e.target.value as typeof provider)}>
            <option value="RAZORPAY">Razorpay</option><option value="BANK">Bank</option><option value="OTHER">Other</option>
          </select>
        </label>
        <label className="text-sm">External settlement reference
          <input className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-elevated px-3" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={200} />
        </label>
        <label className="text-sm">Settlement amount (INR)
          <input inputMode="decimal" className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-elevated px-3" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label className="text-sm">Settlement date
          <input type="date" className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-elevated px-3" value={settledDate} onChange={(e) => setSettledDate(e.target.value)} />
        </label>
        <label className="text-sm sm:col-span-2">Verified title document
          <select className="mt-1 h-10 w-full rounded-lg border border-line-strong bg-elevated px-3" value={documentId} onChange={(e) => setDocumentId(e.target.value)}>
            <option value="">Select verified document</option>
            {(docs.data?.documents ?? []).map((doc) => <option key={doc.id} value={doc.id}>{doc.file_name} · {doc.document_type}</option>)}
          </select>
        </label>
        <label className="text-sm sm:col-span-2">Notes
          <textarea rows={2} className="mt-1 w-full rounded-lg border border-line-strong bg-elevated px-3 py-2" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
        </label>
      </div>
      {docs.isError ? <p className="text-xs text-red-600">Verified title documents could not be loaded.</p> : null}
      {save.isError ? <p role="alert" className="text-sm text-red-600">{save.error instanceof Error ? save.error.message : "Settlement evidence could not be recorded."}</p> : null}
      <button type="button" disabled={!reference.trim() || !amount || !documentId || save.isPending} onClick={() => save.mutate()} className="rounded-full border border-line px-4 py-2 text-xs font-semibold disabled:opacity-50">{save.isPending ? "Recording…" : "Record as UNVERIFIED"}</button>
      {evidence.isPending ? <p className="text-xs text-muted">Loading saved settlement evidence…</p> : null}
      {evidence.data?.evidence.map((item) => (
        <div key={item.id} className="rounded-lg border border-line p-3 text-xs">
          <p className="font-semibold">{item.provider} · {item.external_reference} · {item.status}</p>
          <p className="mt-1 text-muted">₹{(item.amount_paise / 100).toLocaleString("en-IN")} · {new Date(item.settled_at).toLocaleDateString("en-IN")} · {item.file_name}</p>
          {item.notes ? <p className="mt-1 text-muted">{item.notes}</p> : null}
        </div>
      ))}
    </div>
  );
}
