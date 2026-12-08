import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import {
  createBridgeTitleAgreementSchedule,
  listBridgeMasterAgreements,
  registerBridgeMasterAgreement,
  reviewBridgeMasterAgreement,
} from "@/lib/bridge/master-agreements";
import { hasPermission } from "@/lib/bridge/rbac";
import type { BridgeActor } from "@/lib/bridge/session";

type TitleOption = { id: string; name: string; owner_user_id: string; owner_organization_id: string | null; submission_type?: string | null; language?: string | null; status?: string };

function iso(value: string) {
  return value ? new Date(value).toISOString() : "";
}
function csv(value: string) {
  return value.split(",").map((part) => part.trim()).filter(Boolean);
}

export function MasterAgreementDesk({ actor, titles }: { actor: BridgeActor; titles: TitleOption[] }) {
  const qc = useQueryClient();
  const superAdmin = actor.internalRole === "super_admin";
  const canReview = hasPermission(actor, "title.rights_review");
  const registry = useQuery({
    queryKey: ["bridge-master-agreements"],
    queryFn: () => listBridgeMasterAgreements(),
    enabled: superAdmin || canReview,
  });
  const [ownerTitleId, setOwnerTitleId] = useState("");
  const ownerTitle = titles.find((item) => item.id === ownerTitleId);
  const [agreementReference, setAgreementReference] = useState("");
  const [agreementVersion, setAgreementVersion] = useState("1.0");
  const [masterDocumentId, setMasterDocumentId] = useState("");
  const [masterDocumentReference, setMasterDocumentReference] = useState("");
  const [signedAt, setSignedAt] = useState("");
  const [masterEffectiveAt, setMasterEffectiveAt] = useState("");
  const [masterExpiresAt, setMasterExpiresAt] = useState("");
  const [selectedMasterId, setSelectedMasterId] = useState("");
  const [titleId, setTitleId] = useState("");
  const [scheduleReference, setScheduleReference] = useState("Schedule A");
  const [scheduleVersion, setScheduleVersion] = useState("1.0");
  const [scheduleDocumentId, setScheduleDocumentId] = useState("");
  const [scheduleDocumentReference, setScheduleDocumentReference] = useState("");
  const [ownershipDocumentId, setOwnershipDocumentId] = useState("");
  const [rightsScope, setRightsScope] = useState("DIGITAL_DISTRIBUTION");
  const [territories, setTerritories] = useState("WORLDWIDE");
  const [languages, setLanguages] = useState("");
  const [media, setMedia] = useState("DIGITAL,CRAYONS_LOOP,TVOD");
  const [shareSplit, setShareSplit] = useState("");
  const [scheduleEffectiveAt, setScheduleEffectiveAt] = useState("");
  const [scheduleExpiresAt, setScheduleExpiresAt] = useState("");
  const [reviewNote, setReviewNote] = useState("");
  const [error, setError] = useState("");

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["bridge-master-agreements"] });
  };
  const register = useMutation({
    mutationFn: () => registerBridgeMasterAgreement({ data: {
      ownerUserId: ownerTitle?.owner_user_id ?? "",
      ownerOrganizationId: ownerTitle?.owner_organization_id ?? null,
      agreementReference: agreementReference.trim(),
      agreementVersion: agreementVersion.trim(),
      executedDocumentId: masterDocumentId.trim(),
      executedDocumentReference: masterDocumentReference.trim(),
      signedAt: iso(signedAt),
      effectiveAt: iso(masterEffectiveAt),
      expiresAt: masterExpiresAt ? iso(masterExpiresAt) : null,
    }}),
    onSuccess: async () => { setError(""); await refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Master Agreement registration failed"),
  });
  const createSchedule = useMutation({
    mutationFn: () => {
      const shares = shareSplit.split(":").map((part) => Number(part.trim()));
      if (shares.length !== 2 || shares.some((part) => !Number.isInteger(part) || part < 1 || part > 99) || shares[0] + shares[1] !== 100)
        throw new Error("Enter an integer rights-holder:Loop split that totals 100, e.g. 80:20");
      return createBridgeTitleAgreementSchedule({ data: {
        masterAgreementId: selectedMasterId,
        titleId,
        scheduleReference: scheduleReference.trim(),
        scheduleVersion: scheduleVersion.trim(),
        executedDocumentId: scheduleDocumentId.trim(),
        executedDocumentReference: scheduleDocumentReference.trim(),
        ownershipEvidenceDocumentId: ownershipDocumentId.trim(),
        rightsScope: csv(rightsScope),
        territories: csv(territories),
        languages: csv(languages),
        media: csv(media),
        exclusivity: "NON_EXCLUSIVE",
        rightsHolderSharePct: shares[0],
        loopSharePct: shares[1],
        effectiveAt: iso(scheduleEffectiveAt),
        expiresAt: iso(scheduleExpiresAt),
      }});
    },
    onSuccess: async () => { setError(""); await refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Title schedule creation failed"),
  });
  const review = useMutation({
    mutationFn: (args: { masterAgreementId: string; decision: "APPROVE" | "REJECT" }) =>
      reviewBridgeMasterAgreement({ data: { ...args, note: reviewNote.trim() } }),
    onSuccess: async () => { setError(""); setReviewNote(""); await refresh(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Legal review failed"),
  });

  const selectedTitle = titles.find((title) => title.id === titleId);
  const agreements = registry.data?.agreements ?? [];
  const schedules = registry.data?.schedules ?? [];

  return (
    <section className="space-y-5">
      <header>
        <h3 className="font-display text-2xl font-semibold">Master Agreements & title schedules</h3>
        <p className="mt-1 max-w-4xl text-sm text-muted">
          One executed Master Agreement can govern multiple films. Each film still needs its own executed, owner-matched schedule with rights scope, territory, language, term and revenue split. No schedule or licence is created from a title record alone.
        </p>
      </header>
      {error || registry.isError ? <p role="alert" className="rounded-xl border border-line p-3 text-sm">{error || "Master Agreement registry unavailable. No empty registry is inferred."}</p> : null}
      {superAdmin ? (
        <details className="rounded-2xl border border-line bg-surface p-4">
          <summary className="cursor-pointer font-semibold">＋ Register executed Master Agreement</summary>
          <p className="mt-2 text-xs text-muted">Upload the signed agreement through the owner's private Creator/Studio Document Vault first. The document must be VERIFIED and owned by the named rights holder. Registration only queues independent Legal review.</p>
          <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); register.mutate(); }}>
            <label className="grid gap-1 text-sm sm:col-span-2">Rights-holder / representative finished-film title
              <select className="rounded-lg border border-line bg-elevated p-2" value={ownerTitleId} onChange={(e) => setOwnerTitleId(e.target.value)} required>
                <option value="">Select a title to resolve its canonical owner</option>
                {titles.filter((item) => item.submission_type === "finished_film").map((item) => <option key={item.id} value={item.id}>{item.name} · {item.owner_user_id} · {item.owner_organization_id ?? "Independent Creator"}</option>)}
              </select>
            </label>
            {ownerTitle ? <p className="text-xs text-muted sm:col-span-2">Resolved owner: {ownerTitle.owner_user_id} · Organization: {ownerTitle.owner_organization_id ?? "Independent Creator"} · Server will recheck document ownership.</p> : null}
            <Field label="Master Agreement reference" value={agreementReference} set={setAgreementReference} />
            <Field label="Agreement version" value={agreementVersion} set={setAgreementVersion} />
            <Field label="Verified Creator Document ID" value={masterDocumentId} set={setMasterDocumentId} />
            <Field label="Document reference / filename" value={masterDocumentReference} set={setMasterDocumentReference} />
            <Field label="Signed at" value={signedAt} set={setSignedAt} type="datetime-local" />
            <Field label="Effective from" value={masterEffectiveAt} set={setMasterEffectiveAt} type="datetime-local" />
            <Field label="Expires at (optional)" value={masterExpiresAt} set={setMasterExpiresAt} type="datetime-local" />
            <Button type="submit" disabled={register.isPending || !ownerTitle || agreementReference.trim().length < 4 || !masterDocumentId.trim() || !masterDocumentReference.trim() || !signedAt || !masterEffectiveAt}>
              {register.isPending ? "Registering…" : "Register for Legal review"}
            </Button>
          </form>
        </details>
      ) : null}
      {superAdmin ? (
        <details className="rounded-2xl border border-line bg-surface p-4">
          <summary className="cursor-pointer font-semibold">＋ Create title-specific Schedule</summary>
          <p className="mt-2 text-xs text-muted">Only an EXECUTED Master Agreement is selectable. The title owner must match the agreement owner. Both the executed schedule and separate ownership/authority evidence must already be independently verified in the private Legal Evidence Vault.</p>
          <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); createSchedule.mutate(); }}>
            <label className="grid gap-1 text-sm sm:col-span-2">Executed Master Agreement
              <select className="rounded-lg border border-line bg-elevated p-2" value={selectedMasterId} onChange={(e) => setSelectedMasterId(e.target.value)} required>
                <option value="">Select Master Agreement</option>
                {agreements.filter((item) => item.status === "EXECUTED").map((item) => <option key={item.id} value={item.id}>{item.agreement_reference} · v{item.agreement_version} · {item.owner_user_id}</option>)}
              </select>
            </label>
            <label className="grid gap-1 text-sm sm:col-span-2">Canonical finished-film title
              <select className="rounded-lg border border-line bg-elevated p-2" value={titleId} onChange={(e) => { const next=e.target.value; setTitleId(next); const item=titles.find((t)=>t.id===next); if(item?.language) setLanguages(item.language); }} required>
                <option value="">Select title</option>
                {titles.filter((item) => item.status === "RIGHTS_REVIEW").map((item) => <option key={item.id} value={item.id}>{item.name} · {item.id}</option>)}
              </select>
            </label>
            <Field label="Schedule reference" value={scheduleReference} set={setScheduleReference} />
            <Field label="Schedule version" value={scheduleVersion} set={setScheduleVersion} />
            <Field label="Verified executed Schedule document ID (Legal Vault)" value={scheduleDocumentId} set={setScheduleDocumentId} />
            <Field label="Executed Schedule document reference" value={scheduleDocumentReference} set={setScheduleDocumentReference} />
            <Field label="Verified ownership / authority document ID (Legal Vault)" value={ownershipDocumentId} set={setOwnershipDocumentId} />
            <Field label="Rights scope (comma separated)" value={rightsScope} set={setRightsScope} />
            <Field label="Territories (comma separated)" value={territories} set={setTerritories} />
            <Field label="Languages (comma separated)" value={languages} set={setLanguages} />
            <Field label="Media (comma separated)" value={media} set={setMedia} />
            <p className="text-xs text-muted">Loop TVOD schedules are non-exclusive only.</p>
            <Field label="Revenue split (rights holder:Loop)" value={shareSplit} set={setShareSplit} placeholder="Enter the executed split, e.g. 80:20" />
            <Field label="Schedule effective from" value={scheduleEffectiveAt} set={setScheduleEffectiveAt} type="datetime-local" />
            <Field label="Schedule expires at" value={scheduleExpiresAt} set={setScheduleExpiresAt} type="datetime-local" />
            <p className="text-xs text-muted sm:col-span-2">{selectedTitle ? `Selected: ${selectedTitle.name} · ${selectedTitle.language ?? "Language not set"}` : "Choose a title. Owner and organization matching is enforced again on the server."}</p>
            <Button type="submit" disabled={createSchedule.isPending || !selectedMasterId || !titleId || !scheduleDocumentId.trim() || !ownershipDocumentId.trim() || !scheduleEffectiveAt || !scheduleExpiresAt || !shareSplit.includes(":")}>
              {createSchedule.isPending ? "Creating…" : "Create pending owner schedule"}
            </Button>
          </form>
        </details>
      ) : null}
      {canReview ? (
        <div className="rounded-2xl border border-line bg-surface p-4">
          <Field label="Independent Legal review note" value={reviewNote} set={setReviewNote} />
          <p className="mt-1 text-xs text-muted">The creator of a Master Agreement cannot approve their own agreement. Review the actual private document, signatures, authority, scope and term before approving.</p>
        </div>
      ) : null}
      {registry.isLoading ? <p className="text-sm text-muted">Loading Master Agreement registry…</p> : agreements.length === 0 ? <p className="rounded-xl border border-dashed border-line p-4 text-sm text-muted">No Master Agreements registered.</p> : (
        <div className="space-y-3">
          {agreements.map((agreement) => (
            <article key={agreement.id} className="space-y-3 rounded-2xl border border-line bg-surface p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><p className="font-semibold">{agreement.agreement_reference} · v{agreement.agreement_version}</p><p className="mt-1 text-xs text-muted">Owner {agreement.owner_user_id} · {agreement.owner_organization_id ?? "Independent"} · {agreement.effective_at} → {agreement.expires_at ?? "No expiry"}</p><p className="mt-1 text-xs text-muted">Executed evidence {agreement.executed_document_id} · {agreement.executed_document_reference}</p></div>
                <span className="rounded-full border border-line px-3 py-1 text-xs font-semibold">{agreement.status}</span>
              </div>
              {agreement.status === "PENDING_LEGAL_REVIEW" && canReview ? (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={review.isPending || reviewNote.trim().length < 8} onClick={() => review.mutate({ masterAgreementId: agreement.id, decision: "APPROVE" })}>Approve Master Agreement</Button>
                  <Button size="sm" variant="outline" disabled={review.isPending || reviewNote.trim().length < 8} onClick={() => review.mutate({ masterAgreementId: agreement.id, decision: "REJECT" })}>Reject</Button>
                </div>
              ) : null}
              <div className="space-y-2 border-t border-line pt-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">Title schedules</p>
                {schedules.filter((item) => item.master_agreement_id === agreement.id).map((item) => (
                  <div key={item.id} className="rounded-lg border border-line p-3 text-xs">
                    <p className="font-semibold">{titles.find((title) => title.id === item.title_id)?.name ?? item.title_id} · {item.schedule_reference} v{item.schedule_version} · {item.status}</p>
                    <p className="mt-1 text-muted">{item.rights_holder_share_percent}:{item.loop_share_percent} · {item.exclusivity} · {item.territories.join(", ")} · {item.languages.join(", ")}</p>
                    <p className="mt-1 break-all text-muted">Schedule evidence {item.executed_document_id} · Ownership evidence {item.ownership_evidence_document_id}</p>
                  </div>
                ))}
                {!schedules.some((item) => item.master_agreement_id === agreement.id) ? <p className="text-xs text-muted">No title schedules yet.</p> : null}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function Field({ label, value, set, type = "text", placeholder }: { label: string; value: string; set: (value: string) => void; type?: string; placeholder?: string }) {
  return <label className="grid gap-1 text-sm">{label}<input type={type} value={value} onChange={(e) => set(e.target.value)} placeholder={placeholder} className="min-w-0 rounded-lg border border-line bg-elevated p-2" /></label>;
}
