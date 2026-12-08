import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import type { BridgeActor } from "@/lib/bridge/session";
import {
  listPartnerProspects,
  requestPartnerEvidenceUpload,
  confirmPartnerEvidenceUpload,
  requestPartnerEvidenceDownload,
  reviewPartnerEvidence,
  updatePartnerDueDiligence,
  reviewPartnerProspect,
} from "@/lib/bridge/partner-prospects";

export const Route = createFileRoute("/admin/partners")({ component: PartnerProspectsRoute });

const EVIDENCE_ITEMS = [
  "Legal business name, registration proof and GSTIN",
  "Company address and authorised signatory",
  "Current Delhi, Uttar Pradesh and East Punjab exhibitor references",
  "Recent theatrical distribution examples",
  "Sample distributor agreement and settlement terms",
  "Production house or rights-holder references",
  "Confirmation of theatrical-only versus additional rights acquisition",
] as const;

type EvidenceItem = {
  item: string;
  status: string;
  evidenceId?: string;
  objectKey?: string;
  filename?: string;
  contentType?: string;
  byteSize?: number;
  uploadedBy?: string;
  uploadedAt?: string;
  verifiedBy?: string;
  verifiedAt?: string;
  reviewNote?: string;
};

function PartnerProspectsRoute() {
  return (
    <RequireBridge allow="internal">
      {(actor) => <BridgeShell actor={actor} title="Distribution Partner Prospects"><PartnerProspectsDesk actor={actor} /></BridgeShell>}
    </RequireBridge>
  );
}

function PartnerProspectsDesk({ actor }: { actor: BridgeActor }) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["bridge-partner-prospects"],
    queryFn: () => listPartnerProspects(),
    retry: false,
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [evidenceReasons, setEvidenceReasons] = useState<Record<string, string>>({});
  const [downloadUrls, setDownloadUrls] = useState<Record<string, string>>({});

  const prospects = query.data?.prospects ?? [];
  const selected = useMemo(
    () => prospects.find((p: any) => p.id === selectedId) ?? prospects[0] ?? null,
    [prospects, selectedId],
  );
  const events = (query.data?.events ?? []).filter((event: any) => event.prospect_id === selected?.id);
  const checklist: EvidenceItem[] = Array.isArray(selected?.evidence_checklist) ? selected.evidence_checklist : [];
  const isAdmin = actor.internalRole === "admin" || actor.internalRole === "super_admin";
  const storageReady = query.data?.storageReady === true;

  async function refresh() {
    await qc.invalidateQueries({ queryKey: ["bridge-partner-prospects"] });
  }

  async function uploadEvidence(item: typeof EVIDENCE_ITEMS[number], file: File) {
    if (!selected) return;
    setBusy(item);
    setError(null);
    try {
      if (!["application/pdf", "image/jpeg", "image/png"].includes(file.type)) {
        throw new Error("Upload a PDF, JPG or PNG file.");
      }
      const signed = await requestPartnerEvidenceUpload({
        data: { prospectId: selected.id, item, filename: file.name, contentType: file.type as "application/pdf" | "image/jpeg" | "image/png", byteSize: file.size },
      });
      const put = await fetch(signed.url, { method: "PUT", headers: { "Content-Type": file.type }, body: file });
      if (!put.ok) throw new Error(`Evidence upload failed (HTTP ${put.status}).`);
      await confirmPartnerEvidenceUpload({
        data: {
          prospectId: selected.id,
          item,
          objectKey: signed.key,
          filename: signed.filename,
          contentType: signed.contentType,
          byteSize: signed.byteSize,
        },
      });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Evidence upload failed.");
    } finally {
      setBusy(null);
    }
  }

  async function verifyEvidence(evidence: EvidenceItem, decision: "VERIFY" | "REJECT") {
    if (!selected || !evidence.evidenceId) return;
    const note = evidenceReasons[evidence.evidenceId]?.trim() ?? "";
    if (note.length < 8) {
      setError("Enter a review reason of at least 8 characters before recording the decision.");
      return;
    }
    setBusy(evidence.evidenceId);
    setError(null);
    try {
      await reviewPartnerEvidence({
        data: { prospectId: selected.id, evidenceId: evidence.evidenceId, decision, reason: note },
      });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Evidence review failed.");
    } finally {
      setBusy(null);
    }
  }

  async function openEvidence(evidence: EvidenceItem) {
    if (!selected || !evidence.evidenceId) return;
    setBusy(`download-${evidence.evidenceId}`);
    setError(null);
    try {
      const result = await requestPartnerEvidenceDownload({
        data: { prospectId: selected.id, evidenceId: evidence.evidenceId },
      });
      setDownloadUrls((current) => ({ ...current, [evidence.evidenceId!]: result.url }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Evidence preview unavailable.");
    } finally {
      setBusy(null);
    }
  }

  async function updateDiligence(field: "legal_identity_status" | "financial_capacity_status" | "exhibitor_network_status", value: string) {
    if (!selected) return;
    const note = reason.trim();
    if (note.length < 8) {
      setError("Enter a due-diligence reason of at least 8 characters.");
      return;
    }
    setBusy(field);
    setError(null);
    try {
      await updatePartnerDueDiligence({
        data: {
          prospectId: selected.id,
          field,
          value: value as "PENDING" | "NOT_VERIFIED" | "UNDER_REVIEW" | "VERIFIED" | "REJECTED",
          reason: note,
        },
      });
      setReason("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Due-diligence update failed.");
    } finally {
      setBusy(null);
    }
  }

  async function changeStatus(decision: "UNDER_REVIEW" | "APPROVED" | "DECLINED") {
    if (!selected) return;
    const note = reason.trim();
    if (note.length < 8) {
      setError("Enter a decision reason of at least 8 characters.");
      return;
    }
    setBusy("status");
    setError(null);
    try {
      await reviewPartnerProspect({ data: { prospectId: selected.id, decision, reason: note } });
      setReason("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Partner decision failed.");
    } finally {
      setBusy(null);
    }
  }

  if (query.isPending) return <p className="p-6 text-sm text-muted">Loading Testing partner prospects…</p>;
  if (query.isError) return <div role="alert" className="rounded-2xl border border-line p-6 text-sm">Partner prospect desk is unavailable. Confirm this is the explicitly configured Testing Preview.</div>;
  if (!isAdmin) return <p role="alert" className="p-6 text-sm">Verified Admin access required.</p>;

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-line bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-accent">Testing only · No buyer or licensing access</p>
            <h2 className="mt-1 font-display text-2xl font-semibold">Theatrical distribution partners</h2>
            <p className="mt-1 text-sm text-muted">Due diligence, evidence verification and independent partner review. This desk cannot create organizations, buyer accounts, title access or entitlements.</p>
          </div>
          <span className="rounded-full border border-line px-3 py-1 text-xs">{prospects.length} prospects</span>
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
        <aside className="space-y-2">
          {prospects.map((prospect: any) => (
            <button key={prospect.id} type="button" onClick={() => setSelectedId(prospect.id)}
              className={"w-full rounded-xl border p-4 text-left " + (selected?.id === prospect.id ? "border-accent bg-surface" : "border-line bg-surface/60")}>
              <span className="block font-semibold">{prospect.organization_name}</span>
              <span className="mt-1 block text-xs text-muted">{prospect.status.replaceAll("_", " ")}</span>
              <span className="mt-1 block text-xs text-muted">{prospect.primary_contact_name}</span>
            </button>
          ))}
        </aside>

        {selected ? (
          <div className="min-w-0 space-y-5">
            <section className="rounded-2xl border border-line bg-surface p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-display text-2xl font-semibold">{selected.organization_name}</h3>
                  <p className="mt-1 text-sm text-muted">{selected.primary_contact_name} · {selected.primary_contact_email}</p>
                  <p className="mt-1 text-xs text-muted">Territories: {(selected.territory_codes ?? []).join(", ")} · Theatrical distribution only</p>
                </div>
                <span className="rounded-full border border-line px-3 py-1 text-xs">{selected.status.replaceAll("_", " ")}</span>
              </div>
              <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                <div><dt className="text-xs text-muted">Inbound source</dt><dd>{selected.source_subject ?? "Not recorded"}</dd></div>
                <div><dt className="text-xs text-muted">Original attachment</dt><dd>{selected.source_attachment_name ?? "Not recorded"}</dd></div>
                <div><dt className="text-xs text-muted">Legal identity</dt><dd>{selected.legal_identity_status}</dd></div>
                <div><dt className="text-xs text-muted">Financial capacity</dt><dd>{selected.financial_capacity_status}</dd></div>
                <div><dt className="text-xs text-muted">Exhibitor network</dt><dd>{selected.exhibitor_network_status}</dd></div>
                <div><dt className="text-xs text-muted">Licensing buyer status</dt><dd>{selected.licensing_buyer_status} · unchanged</dd></div>
              </dl>
            </section>

            <section className="rounded-2xl border border-line bg-surface p-5">
              <h3 className="font-semibold">Evidence checklist</h3>
              <p className="mt-1 text-xs text-muted">Upload PDFs or images to the Testing OCI prefix. A different Admin/Super Admin must verify each submission.</p>
              {!storageReady ? <p className="mt-2 rounded-lg border border-line p-3 text-xs text-muted">Evidence upload and file verification are disabled until a dedicated Testing OCI identity and restricted prefix are confirmed.</p> : null}
              <div className="mt-4 space-y-4">
                {checklist.map((item) => (
                  <div key={item.item} className="border-t border-line pt-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{item.item}</p>
                        <p className="mt-1 text-xs text-muted">{item.status}{item.filename ? " · " + item.filename : ""}</p>
                      </div>
                      {item.evidenceId ? (
                        <div className="flex flex-wrap gap-2">
                          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void openEvidence(item)}>Open evidence</Button>
                          {downloadUrls[item.evidenceId] ? <a className="self-center text-xs text-accent underline" href={downloadUrls[item.evidenceId]} target="_blank" rel="noreferrer">View file</a> : null}
                        </div>
                      ) : (
                        <label className="cursor-pointer rounded-full border border-line px-3 py-1.5 text-xs">
                          {busy === item.item ? "Uploading…" : "Upload evidence"}
                          <input className="sr-only" type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                            disabled={busy !== null || item.status === "VERIFIED" || !storageReady}
                            onChange={(event) => {
                              const file = event.currentTarget.files?.[0];
                              if (file) void uploadEvidence(item.item as typeof EVIDENCE_ITEMS[number], file);
                              event.currentTarget.value = "";
                            }} />
                        </label>
                      )}
                    </div>
                    {item.status === "SUBMITTED" && item.evidenceId ? (
                      <div className="mt-3 space-y-2">
                        <input className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-xs" placeholder="Independent review reason (required)"
                          value={evidenceReasons[item.evidenceId] ?? ""}
                          onChange={(event) => setEvidenceReasons((current) => ({ ...current, [item.evidenceId!]: event.target.value }))} />
                        <div className="flex gap-2">
                          <Button size="sm" disabled={busy !== null} onClick={() => void verifyEvidence(item, "VERIFY")}>Verify evidence</Button>
                          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void verifyEvidence(item, "REJECT")}>Reject evidence</Button>
                        </div>
                      </div>
                    ) : null}
                    {item.reviewNote ? <p className="mt-2 text-xs text-muted">Review: {item.reviewNote}</p> : null}
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-2xl border border-line bg-surface p-5">
              <h3 className="font-semibold">Due-diligence verification</h3>
              <p className="mt-1 text-xs text-muted">Only record VERIFIED after checking the supporting evidence and references.</p>
              <input className="mt-3 w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm" placeholder="Reason for the due-diligence update (required)"
                value={reason} onChange={(event) => setReason(event.target.value)} />
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                {([
                  ["legal_identity_status", "Legal identity", selected.legal_identity_status],
                  ["financial_capacity_status", "Financial capacity", selected.financial_capacity_status],
                  ["exhibitor_network_status", "Exhibitor network", selected.exhibitor_network_status],
                ] as const).map(([field, label, value]) => (
                  <label key={field} className="space-y-1 text-xs">
                    <span className="block text-muted">{label}</span>
                    <select className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm" value={value}
                      disabled={busy !== null}
                      onChange={(event) => void updateDiligence(field, event.target.value)}>
                      {(field === "legal_identity_status" ? ["PENDING","VERIFIED","REJECTED"] : ["NOT_VERIFIED","UNDER_REVIEW","VERIFIED","REJECTED"]).map((option) => <option key={option}>{option}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            </section>

            <section className="rounded-2xl border border-line bg-surface p-5">
              <h3 className="font-semibold">Independent partner decision</h3>
              <p className="mt-1 text-xs text-muted">Approval requires all seven evidence items verified, all three due-diligence checks verified, and an approver who did not submit the evidence. Buyer status remains PENDING.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={busy !== null || selected.status !== "DUE_DILIGENCE_PENDING"} onClick={() => void changeStatus("UNDER_REVIEW")}>Move to review</Button>
                <Button size="sm" disabled={busy !== null || selected.status === "APPROVED"} onClick={() => void changeStatus("APPROVED")}>Approve partner prospect</Button>
                <Button size="sm" variant="outline" disabled={busy !== null || selected.status === "DECLINED"} onClick={() => void changeStatus("DECLINED")}>Decline</Button>
              </div>
            </section>

            <section className="rounded-2xl border border-line bg-surface p-5">
              <h3 className="font-semibold">Partner prospect audit history</h3>
              <div className="mt-3 space-y-3">
                {events.map((event: any) => (
                  <div key={event.id} className="border-t border-line pt-3">
                    <p className="text-sm font-medium">{event.event_type.replaceAll("_", " ")}</p>
                    <p className="mt-1 text-xs text-muted">{event.actor_type} · {event.actor_id} · {new Date(event.created_at).toLocaleString()}</p>
                    <p className="mt-1 text-xs">{event.reason}</p>
                  </div>
                ))}
                {!events.length ? <p className="text-xs text-muted">No audit events returned.</p> : null}
              </div>
            </section>
          </div>
        ) : <p className="rounded-xl border border-line p-6 text-sm text-muted">No partner prospects registered.</p>}
      </div>
      {error ? <p role="alert" className="rounded-xl border border-line p-3 text-sm">{error}</p> : null}
    </div>
  );
}
