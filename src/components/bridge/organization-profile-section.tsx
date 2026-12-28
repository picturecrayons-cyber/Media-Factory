import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SaveEditActions } from "@/components/bridge/save-edit-actions";
import {
  approveOrganizationAssociationRequest,
  confirmOrganizationDocumentUpload,
  getOwnOrganizationProfile,
  listOrganizationAssociationRequests,
  rejectOrganizationAssociationRequest,
  requestOrganizationAssociation,
  requestOrganizationDocumentDownload,
  searchExistingOrganizations,
  requestOrganizationDocumentUpload,
  saveOrganizationProfile,
} from "@/lib/bridge/organization-profile-api";
import {
  EMPTY_ORGANIZATION_PROFILE,
  ENTITY_TYPES,
  ENTITY_TYPE_LABELS,
  ORGANIZATION_DOCUMENT_LABELS,
  ORGANIZATION_DOCUMENT_TYPES,
  requiredOrganizationDocuments,
  type OrganizationDocumentType,
  type OrganizationProfileInput,
} from "@/lib/bridge/organization-profile";

const inputClass =
  "h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm text-fg outline-none focus:border-accent";
const labelClass = "block text-xs font-medium uppercase tracking-[0.12em] text-muted";

function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <label className="block space-y-1.5">
      <span className={labelClass}>{label}</span>
      {children}
      {hint ? <span className="block text-xs text-muted">{hint}</span> : null}
    </label>
  );
}

export function OrganizationProfileSection({
  accountPrefill,
}: {
  /** Known account details used only to seed a first-time (unsaved) profile. */
  accountPrefill?: { displayName: string; email: string };
} = {}) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["organization-profile"],
    queryFn: () => getOwnOrganizationProfile(),
    retry: 1,
  });
  const [form, setForm] = useState<OrganizationProfileInput>(EMPTY_ORGANIZATION_PROFILE);
  const [docType, setDocType] = useState<OrganizationDocumentType>("PAN_CARD");
  const [editing, setEditing] = useState<boolean | null>(null);
  const [organizationSearch, setOrganizationSearch] = useState("");
  const [showOrganizationFinder, setShowOrganizationFinder] = useState(false);
  const [requestedOrganizationId, setRequestedOrganizationId] = useState<string | null>(null);
  const organizationSearchQ = useQuery({
    queryKey: ["organization-search", organizationSearch.trim()],
    queryFn: () => searchExistingOrganizations({ data: { query: organizationSearch.trim() } }),
    enabled: showOrganizationFinder && organizationSearch.trim().length >= 2,
    retry: false,
  });
  const associationRequestsQ = useQuery({
    queryKey: ["organization-association-requests"],
    queryFn: () => listOrganizationAssociationRequests(),
    enabled: query.data?.enabled === true,
    retry: false,
  });
  const requestAssociation = useMutation({
    mutationFn: (organizationId: string) => requestOrganizationAssociation({ data: { organizationId } }),
    onSuccess: (result, organizationId) => {
      setRequestedOrganizationId(organizationId);
      toast(result.status === "already_requested" ? "An association request already exists" : "Request sent to the organisation owner");
      queryClient.invalidateQueries({ queryKey: ["organization-association-requests"] });
      queryClient.invalidateQueries({ queryKey: ["organization-profile"] });
    },
    onError: (err) => toast(err instanceof Error ? err.message : "Could not request organisation association"),
  });
  const approveAssociation = useMutation({
    mutationFn: (request: { organizationId: string; requesterUserId: string }) =>
      approveOrganizationAssociationRequest({ data: request }),
    onSuccess: () => {
      toast("Association authorised. Documentary verification is still separate.");
      queryClient.invalidateQueries({ queryKey: ["organization-association-requests"] });
      queryClient.invalidateQueries({ queryKey: ["organization-profile"] });
    },
    onError: (err) => toast(err instanceof Error ? err.message : "Could not authorise association"),
  });

  const rejectAssociation = useMutation({
    mutationFn: (request: { organizationId: string; requesterUserId: string }) =>
      rejectOrganizationAssociationRequest({ data: request }),
    onSuccess: () => {
      toast("Association request declined. No membership was created.");
      queryClient.invalidateQueries({ queryKey: ["organization-association-requests"] });
    },
    onError: (err) => toast(err instanceof Error ? err.message : "Could not decline association"),
  });

  const profile = query.data?.profile ?? null;
  useEffect(() => {
    // First-time profile: seed only personal signatory and billing contact
    // details. A display organisation name is never treated as legal identity
    // or as an organisation association. Nothing is saved automatically.
    if (!profile && query.data && accountPrefill) {
      setForm((prev) => ({
        ...prev,
        signatoryName: prev.signatoryName || accountPrefill.displayName || "",
        billingEmail: prev.billingEmail || accountPrefill.email || "",
      }));
      return;
    }
    if (!profile) return;
    setForm((prev) => ({
      ...prev,
      bannerName: profile.bannerName ?? "",
      entityType: profile.entityType ?? "proprietorship",
      legalName: profile.legalName ?? "",
      signatoryName: profile.signatoryName ?? "",
      signatoryRole: profile.signatoryRole ?? "",
      registeredAddress: profile.registeredAddress ?? "",
      state: profile.state ?? "",
      pinCode: profile.pinCode ?? "",
      phone: profile.phone ?? "",
      billingEmail: profile.billingEmail ?? "",
      gstRegistered: profile.gstRegistered,
      registrationNumber: profile.registrationNumber ?? "",
      payoutAccountHolder: profile.payoutAccountHolder ?? "",
      payoutIfsc: profile.payoutIfsc ?? "",
      payoutBankName: profile.payoutBankName ?? "",
      payoutBranch: profile.payoutBranch ?? "",
      // Sensitive fields stay blank: blank means "keep on file" (masked below).
      gstin: "",
      pan: "",
      payoutAccountNumber: "",
      payoutAccountNumberConfirm: "",
      payoutUpi: "",
      payoutChangeConfirmed: false,
    }));
    // Only seed once per loaded profile identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.updatedAt, query.data ? "loaded" : "loading"]);

  const save = useMutation({
    mutationFn: (submissionIntent: "draft" | "submit") =>
      saveOrganizationProfile({ data: { ...form, submissionIntent } }),
    onSuccess: (_result, submissionIntent) => {
      setEditing(false);
      toast(
        submissionIntent === "draft"
          ? "Draft saved — not submitted"
          : "Submitted for documentary verification",
      );
      queryClient.invalidateQueries({ queryKey: ["organization-profile"] });
    },
    onError: (err) => toast(err instanceof Error ? err.message : "Could not save organisation profile"),
  });

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const signed = await requestOrganizationDocumentUpload({
        data: {
          documentType: docType,
          filename: file.name,
          contentType: file.type as "application/pdf" | "image/jpeg" | "image/png" | "image/webp",
          byteSize: file.size,
        },
      });
      const res = await fetch(signed.url, {
        method: "PUT",
        headers: { "content-type": file.type },
        body: file,
      });
      if (!res.ok) throw new Error(`Upload failed (${res.status})`);
      return confirmOrganizationDocumentUpload({ data: { documentId: signed.documentId } });
    },
    onSuccess: () => {
      toast("Document uploaded for verification");
      queryClient.invalidateQueries({ queryKey: ["organization-profile"] });
    },
    onError: (err) => toast(err instanceof Error ? err.message : "Document upload failed"),
  });

  const set = <K extends keyof OrganizationProfileInput>(key: K, value: OrganizationProfileInput[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  if (query.isPending)
    return (
      <section className="border-t border-line pt-8">
        <p className="text-sm text-muted">Loading organisation profile…</p>
      </section>
    );
  if (query.isError)
    return (
      <section className="border-t border-line pt-8">
        <p role="alert" className="text-sm text-accent">
          Organisation profile unavailable. No details are assumed.
        </p>
      </section>
    );
  if (!query.data.enabled)
    return (
      <section className="border-t border-line pt-8">
        <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted">Organisation</p>
        <p className="mt-2 text-sm text-muted">{query.data.message}</p>
      </section>
    );

  const isEditing = editing ?? (!profile || profile.verificationStatus === "not_submitted");
  const association = query.data.association;
  const requiredDocuments = requiredOrganizationDocuments({
    entityType: form.entityType,
    gstRegistered: form.gstRegistered,
  });
  const completeness = query.data.completeness;
  const payoutOnFile = Boolean(profile?.payoutAccountNumberMasked);
  const payoutChangeNeedsConfirm = Boolean(payoutOnFile || profile?.payoutUpiMasked);
  const verificationLabel =
    profile?.verificationStatus === "not_submitted" || !profile
      ? "Not submitted"
      : profile.verificationStatus.replaceAll("_", " ");
  const nextStep = query.data.workflow.find((step) => step.state === "next");
  const workflowDone = query.data.workflow.filter((step) => step.state === "done").length;
  const completenessItems = [
    ...completeness.agreement,
    ...completeness.invoice,
    ...completeness.payout,
  ];
  const completenessDone = completenessItems.filter((item) => item.done).length;
  const showRegistrationNumber = ["llp", "private_limited", "public_limited"].includes(form.entityType);

  return (
    <section className="space-y-5 border-t border-line pt-6">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Organisation</h2>
          <span className="rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium capitalize">
            Verification: {verificationLabel}
          </span>
        </div>
        <p className="mt-1 text-sm text-muted">
          Private — used for agreements, invoices and payout. Buyers and investors never see this.
        </p>
        {association ? (
          <p className="mt-3 rounded-2xl border border-line bg-surface p-3 text-sm font-medium">
            ✓ Organisation: {association.legalName}
            <span className="block font-normal text-muted">
              {association.status === "active"
                ? "Association active. Legal/documentary verification is tracked separately."
                : "The organisation owner authorised this association. Documentary verification is still pending."}
            </span>
          </p>
        ) : query.data.associationRequest ? (
          <p className="mt-3 rounded-2xl border border-line bg-surface p-3 text-sm">
            <span className="font-semibold">Waiting for organisation owner authorisation</span>
            <span className="mt-1 block text-muted">{query.data.associationRequest.legalName} has received your request. You are not associated until an active owner approves it.</span>
          </p>
        ) : (
          <div className="mt-3 rounded-2xl border border-line bg-surface p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold">No organisation associated</p>
                <p className="mt-1 text-xs text-muted">Choose an existing organisation. Bridge will ask its active owner to authorise the association. No organisation will be created automatically.</p>
              </div>
              <Button type="button" variant="outline" onClick={() => setShowOrganizationFinder((value) => !value)}>
                {showOrganizationFinder ? "Close finder" : "Find existing organisation"}
              </Button>
            </div>
            {showOrganizationFinder ? (
              <div className="mt-3 space-y-3">
                <label className="block space-y-1.5">
                  <span className={labelClass}>Search by legal organisation name</span>
                  <input className={inputClass} value={organizationSearch} onChange={(event) => setOrganizationSearch(event.target.value)} placeholder="Enter at least 2 characters" />
                </label>
                {organizationSearch.trim().length < 2 ? (
                  <p className="text-xs text-muted">Enter at least 2 characters to search existing active organisations.</p>
                ) : organizationSearchQ.isPending ? (
                  <p className="text-sm text-muted">Searching organisations…</p>
                ) : organizationSearchQ.isError ? (
                  <p role="alert" className="text-sm text-accent">Could not search organisations. Try again.</p>
                ) : organizationSearchQ.data?.organizations.length ? (
                  <ul className="divide-y divide-line rounded-xl border border-line">
                    {organizationSearchQ.data.organizations.map((organization) => (
                      <li key={organization.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                        <span className="min-w-0 text-sm font-medium">
                          {organization.legalName}
                          {organization.duplicateName ? <span className="mt-1 block text-xs text-muted">Multiple active records share this name. Association is blocked until an administrator resolves the duplicate.</span> : null}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          disabled={organization.duplicateName || requestAssociation.isPending || requestedOrganizationId === organization.id}
                          onClick={() => requestAssociation.mutate(organization.id)}
                        >
                          {organization.duplicateName ? "Duplicate record — blocked" : requestedOrganizationId === organization.id ? "Request sent" : "Request association"}
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted">No matching active organisation found. Check the legal name or ask the organisation owner to invite your account.</p>
                )}
              </div>
            ) : null}
          </div>
        )}
        {associationRequestsQ.data?.requests.length ? (
          <div className="mt-3 rounded-2xl border border-line p-3">
            <p className="text-sm font-semibold">Organisation requests awaiting your approval</p>
            <p className="mt-1 text-xs text-muted">Only an active organisation owner can authorise these requests. Approval creates an invited association; it does not verify legal documents.</p>
            <ul className="mt-2 divide-y divide-line">
              {associationRequestsQ.data.requests.map((request) => (
                <li key={request.organizationId + ":" + request.requesterUserId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0 text-sm">
                    <p className="font-medium">{request.requesterName}</p>
                    <p className="break-all text-xs text-muted">{request.requesterEmail} · {request.legalName}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={approveAssociation.isPending || rejectAssociation.isPending}
                      onClick={() => approveAssociation.mutate({ organizationId: request.organizationId, requesterUserId: request.requesterUserId })}
                    >
                      Authorise association
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={approveAssociation.isPending || rejectAssociation.isPending}
                      onClick={() => rejectAssociation.mutate({ organizationId: request.organizationId, requesterUserId: request.requesterUserId })}
                    >
                      Decline
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {nextStep ? (
          <p className="mt-3 rounded-2xl border border-line bg-surface p-3 text-sm">
            <span className="font-semibold">Do this next:</span> {query.data.associationRequest ? "Wait for the existing organisation owner to authorise your request." : nextStep.label}
          </p>
        ) : null}
        <details className="mt-3 rounded-2xl border border-line bg-surface p-4">
          <summary className="cursor-pointer text-sm font-medium">
            Verification checklist — {workflowDone}/{query.data.workflow.length} steps ·{" "}
            {completenessDone}/{completenessItems.length} details ready
          </summary>
          <ol className="mt-3 space-y-1.5 text-sm">
            {query.data.workflow.map((step) => (
              <li key={step.key} className={step.state === "waiting" ? "text-muted" : "font-medium"}>
                {step.state === "done" ? "✓" : step.state === "next" ? "→" : "○"} {step.label}
              </li>
            ))}
          </ol>
          <p className="mt-3 text-xs text-muted">
            Saving a draft does not submit or approve legal or financial details.
          </p>
          <div className="mt-3 grid gap-4 sm:grid-cols-3">
            {(
              [
                ["For licence agreement", completeness.agreement],
                ["For invoice / statement", completeness.invoice],
                ["For revenue payout", completeness.payout],
              ] as const
            ).map(([title, items]) => (
              <div key={title}>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted">{title}</p>
                <ul className="mt-2 space-y-1 text-sm">
                  {items.map((item) => (
                    <li key={item.key} className={item.done ? "text-fg" : "text-muted"}>
                      {item.done ? "✓" : "○"} {item.label}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </details>
      </div>

      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate("draft");
        }}
      >
        <fieldset disabled={!isEditing} className="space-y-5 disabled:opacity-70">
        <details open className="rounded-2xl border border-line p-4">
          <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-muted">
            1 · Agreement and legal identity
          </summary>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Banner / production house name">
            <input className={inputClass} value={form.bannerName} onChange={(e) => set("bannerName", e.target.value)} />
          </Field>
          <Field label="Entity type">
            <select className={inputClass} value={form.entityType} onChange={(e) => set("entityType", e.target.value as OrganizationProfileInput["entityType"])}>
              {ENTITY_TYPES.map((type) => (
                <option key={type} value={type}>{ENTITY_TYPE_LABELS[type]}</option>
              ))}
            </select>
          </Field>
          <Field label="Legal name" hint="Exact name for agreements and invoices">
            <input className={inputClass} value={form.legalName} onChange={(e) => set("legalName", e.target.value)} />
          </Field>
          {showRegistrationNumber ? (
            <Field label="CIN / LLP registration no.">
              <input className={inputClass} value={form.registrationNumber} onChange={(e) => set("registrationNumber", e.target.value)} />
            </Field>
          ) : null}
          <Field label="Authorised signatory name">
            <input className={inputClass} value={form.signatoryName} onChange={(e) => set("signatoryName", e.target.value)} />
          </Field>
          <Field label="Signatory role" hint="Proprietor, Director, Partner…">
            <input className={inputClass} value={form.signatoryRole} onChange={(e) => set("signatoryRole", e.target.value)} />
          </Field>
          </div>
        </details>

        <details open={!completeness.invoiceReady} className="rounded-2xl border border-line p-4">
          <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-muted">
            2 · Invoice and billing details {completeness.invoiceReady ? "✓" : ""}
          </summary>
          <div className="mt-4 space-y-4">
        <Field label="Registered address">
          <textarea className={`${inputClass} h-auto py-3`} rows={3} value={form.registeredAddress} onChange={(e) => set("registeredAddress", e.target.value)} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="State">
            <input className={inputClass} value={form.state} onChange={(e) => set("state", e.target.value)} />
          </Field>
          <Field label="PIN code">
            <input className={inputClass} inputMode="numeric" value={form.pinCode} onChange={(e) => set("pinCode", e.target.value)} />
          </Field>
          <Field label="Phone">
            <input className={inputClass} value={form.phone} onChange={(e) => set("phone", e.target.value)} />
          </Field>
          <Field label="Billing email" hint="Invoices and revenue statements go here">
            <input className={inputClass} type="email" value={form.billingEmail} onChange={(e) => set("billingEmail", e.target.value)} />
          </Field>
        </div>
          </div>
        </details>

        <details open={!completeness.payoutReady} className="rounded-2xl border border-line p-4">
          <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-muted">
            3 · Tax identity
          </summary>
          <div className="mt-4 space-y-4">
          <label className="flex items-center gap-3 text-sm font-medium">
            <input
              type="checkbox"
              checked={form.gstRegistered}
              onChange={(e) => set("gstRegistered", e.target.checked)}
            />
            GST registered
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            {form.gstRegistered ? (
              <Field
                label="GSTIN"
                hint={profile?.gstinMasked ? `On file: ${profile.gstinMasked}. Leave blank to keep.` : "Required because you marked this entity as GST registered."}
              >
                <input className={inputClass} value={form.gstin} onChange={(e) => set("gstin", e.target.value.toUpperCase())} placeholder="32ABCDE1234F1Z5" />
              </Field>
            ) : null}
            <Field
              label="PAN"
              hint={profile?.panMasked ? `On file: ${profile.panMasked}. Leave blank to keep.` : "Required for tax identity, TDS reporting and payout compliance, including when not GST registered."}
            >
              <input className={inputClass} value={form.pan} onChange={(e) => set("pan", e.target.value.toUpperCase())} placeholder="ABCDE1234F" />
            </Field>
          </div>
          </div>
        </details>

        <details open={!completeness.payoutReady} className="rounded-2xl border border-line p-4">
          <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-muted">
            4 · Revenue payout details {completeness.payoutReady ? "✓" : ""}
          </summary>
          <div className="mt-4 space-y-4">
          {payoutOnFile ? (
            <p className="text-sm text-muted">
              Account on file: {profile?.payoutAccountNumberMasked}
              {profile?.payoutIfsc ? ` · ${profile.payoutIfsc}` : ""}. Leave account number blank
              to keep it; entering a new number changes payout bank and notifies Bridge admin.
            </p>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Account holder name">
              <input className={inputClass} value={form.payoutAccountHolder} onChange={(e) => set("payoutAccountHolder", e.target.value)} />
            </Field>
            <Field label="IFSC">
              <input className={inputClass} value={form.payoutIfsc} onChange={(e) => set("payoutIfsc", e.target.value.toUpperCase())} placeholder="SBIN0123456" />
            </Field>
            <Field label="Account number">
              <input className={inputClass} inputMode="numeric" autoComplete="off" value={form.payoutAccountNumber} onChange={(e) => set("payoutAccountNumber", e.target.value)} />
            </Field>
            <Field label="Confirm account number">
              <input className={inputClass} inputMode="numeric" autoComplete="off" value={form.payoutAccountNumberConfirm} onChange={(e) => set("payoutAccountNumberConfirm", e.target.value)} />
            </Field>
            <Field label="Bank name">
              <input className={inputClass} value={form.payoutBankName} onChange={(e) => set("payoutBankName", e.target.value)} />
            </Field>
            <Field label="Branch">
              <input className={inputClass} value={form.payoutBranch} onChange={(e) => set("payoutBranch", e.target.value)} />
            </Field>
            <Field label="UPI ID (optional)" hint={profile?.payoutUpiMasked ? `On file: ${profile.payoutUpiMasked}` : undefined}>
              <input className={inputClass} value={form.payoutUpi} onChange={(e) => set("payoutUpi", e.target.value)} />
            </Field>
          </div>
          {payoutChangeNeedsConfirm ? (
            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={form.payoutChangeConfirmed}
                onChange={(e) => set("payoutChangeConfirmed", e.target.checked)}
              />
              I confirm this payout bank change. Bridge admin will be notified before the next payout.
            </label>
          ) : null}
          </div>
        </details>

        </fieldset>

        {isEditing ? (
          <div className="flex flex-wrap gap-3">
            <Button type="submit" variant="outline" disabled={save.isPending}>
              {save.isPending ? "Saving…" : "Save draft"}
            </Button>
            <Button
              type="button"
              disabled={save.isPending}
              onClick={() => save.mutate("submit")}
            >
              Submit for verification
            </Button>
          </div>
        ) : (
          <SaveEditActions
            editing={false}
            saving={false}
            onEdit={() => setEditing(true)}
          />
        )}
      </form>

      <div className="space-y-4 rounded-2xl border border-line p-4">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted">5 · KYC documents and verification</p>
        <p className="text-sm text-muted">
          PDF or image, up to 10 MB. Private — only you and Bridge Super Admin can open them.
        </p>
        <ul className="space-y-1 text-sm">
          {requiredDocuments.map((type) => {
            const doc = query.data.documents.find((d) => d.documentType === type);
            return (
              <li key={type} className={doc ? "text-fg" : "text-muted"}>
                {doc ? "✓" : "○"} {ORGANIZATION_DOCUMENT_LABELS[type]}
                {doc ? ` — ${doc.status.replaceAll("_", " ").toLowerCase()}` : " — needed"}
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Document type">
            <select className={inputClass} value={docType} onChange={(e) => setDocType(e.target.value as OrganizationDocumentType)}>
              {ORGANIZATION_DOCUMENT_TYPES.map((type) => (
                <option key={type} value={type}>{ORGANIZATION_DOCUMENT_LABELS[type]}</option>
              ))}
            </select>
          </Field>
          <label className="inline-flex h-11 cursor-pointer items-center rounded-full border border-line-strong bg-surface px-5 text-sm font-semibold">
            {upload.isPending ? "Uploading…" : "Upload document"}
            <input
              type="file"
              accept="application/pdf,image/jpeg,image/png,image/webp"
              className="hidden"
              disabled={upload.isPending}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) upload.mutate(file);
                e.target.value = "";
              }}
            />
          </label>
        </div>
        {query.data.documents.length ? (
          <ul className="divide-y divide-line">
            {query.data.documents.map((doc) => (
              <li key={doc.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <span>
                  {ORGANIZATION_DOCUMENT_LABELS[doc.documentType as OrganizationDocumentType] ?? doc.documentType}
                  {" · "}
                  {doc.fileName}
                  {" · "}
                  <span className="font-medium">{doc.status.replaceAll("_", " ")}</span>
                  {doc.reviewNote ? <span className="block text-muted">{doc.reviewNote}</span> : null}
                </span>
                <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setDocType(doc.documentType as OrganizationDocumentType)}
                >
                  Replace
                </Button>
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
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No documents uploaded yet.</p>
        )}
      </div>

      {query.data.agreementParty ? (
        <div className="rounded-2xl border border-line bg-surface p-4 text-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">Agreement party</p>
          <p className="mt-2 font-medium">{query.data.agreementParty.legalName}</p>
          <p className="text-muted">
            {query.data.agreementParty.entityTypeLabel ?? ""}
            {query.data.agreementParty.signatoryName
              ? ` · Represented by ${query.data.agreementParty.signatoryName} (${query.data.agreementParty.signatoryRole ?? ""})`
              : ""}
          </p>
        </div>
      ) : null}
    </section>
  );
}
