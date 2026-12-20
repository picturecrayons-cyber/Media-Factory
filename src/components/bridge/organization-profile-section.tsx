import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SaveEditActions } from "@/components/bridge/save-edit-actions";
import {
  confirmOrganizationDocumentUpload,
  getOwnOrganizationProfile,
  requestOrganizationDocumentDownload,
  requestOrganizationDocumentUpload,
  saveOrganizationProfile,
} from "@/lib/bridge/organization-profile-api";
import {
  EMPTY_ORGANIZATION_PROFILE,
  ENTITY_TYPES,
  ENTITY_TYPE_LABELS,
  ORGANIZATION_DOCUMENT_LABELS,
  ORGANIZATION_DOCUMENT_TYPES,
  type OrganizationDocumentType,
  type OrganizationProfileInput,
} from "@/lib/bridge/organization-profile";

const inputClass =
  "h-12 w-full rounded-xl border border-line bg-surface px-4 text-base text-fg outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/20";
const labelClass = "block text-sm font-semibold text-fg";
const STEPS = ["Organisation", "GST & PAN", "Bank payout", "KYC documents"] as const;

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
  accountPrefill?: { displayName: string; email: string; organizationName: string | null };
} = {}) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["organization-profile"],
    queryFn: () => getOwnOrganizationProfile(),
    retry: 1,
  });
  const [form, setForm] = useState<OrganizationProfileInput>(EMPTY_ORGANIZATION_PROFILE);
  const [docType, setDocType] = useState<OrganizationDocumentType>("GST_CERTIFICATE");
  const [editing, setEditing] = useState<boolean | null>(null);
  const [step, setStep] = useState(0);

  const profile = query.data?.profile ?? null;
  useEffect(() => {
    // First-time profile: seed what the account already knows (organisation,
    // signatory, billing email) instead of a blank form. Editable; nothing
    // is saved until the user reviews and submits.
    if (!profile && query.data && accountPrefill) {
      setForm((prev) => ({
        ...prev,
        bannerName: prev.bannerName || accountPrefill.organizationName || "",
        legalName: prev.legalName || accountPrefill.organizationName || "",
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
    mutationFn: () => saveOrganizationProfile({ data: form }),
    onSuccess: () => {
      setEditing(false);
      setStep(3);
      toast("Saved ✓ Now add KYC documents, or tap Done");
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

  const missingForStep = (index: number): string[] => {
    if (index === 0)
      return [
        !form.bannerName.trim() && "banner / company name",
        !form.legalName.trim() && "legal name",
        !form.signatoryName.trim() && "who signs agreements",
        !form.signatoryRole.trim() && "signatory role",
        !form.registeredAddress.trim() && "address",
        !form.state.trim() && "state",
        !/^\d{6}$/.test(form.pinCode.trim()) && "6-digit PIN code",
        !form.phone.trim() && "phone number",
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.billingEmail.trim()) && "billing email",
      ].filter(Boolean) as string[];
    if (index === 1)
      return [
        form.gstRegistered && !form.gstin.trim() && !profile?.gstinMasked && "GSTIN",
        !form.pan.trim() && !profile?.panMasked && "PAN",
      ].filter(Boolean) as string[];
    if (index === 2)
      return [
        form.payoutAccountNumber !== form.payoutAccountNumberConfirm &&
          "bank account numbers must match",
      ].filter(Boolean) as string[];
    return [];
  };
  const goNext = () => {
    const missing = missingForStep(step);
    if (missing.length) {
      toast(`Please add: ${missing.join(", ")}`);
      return;
    }
    setStep((value) => Math.min(3, value + 1));
  };
  const saveAll = () => {
    for (let index = 0; index < 3; index += 1) {
      const missing = missingForStep(index);
      if (missing.length) {
        setStep(index);
        toast(`Please add: ${missing.join(", ")}`);
        return;
      }
    }
    save.mutate();
  };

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

  const isEditing = editing ?? !profile;
  const payoutOnFile = Boolean(profile?.payoutAccountNumberMasked);
  const payoutChangeNeedsConfirm = Boolean(payoutOnFile || profile?.payoutUpiMasked);

  return (
    <section className="space-y-6 border-t border-line pt-8">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.16em] text-muted">
          Organisation / banner
        </p>
        <p className="mt-2 text-sm text-muted">
          Four short steps. We use these details for agreements, invoices and paying you.
          Private — buyers, investors and other creators never see them.
        </p>
        <p className="mt-2 text-sm font-medium">
          Verification: {profile?.verificationStatus?.replaceAll("_", " ") ?? "not submitted"}
        </p>
      </div>

      <nav aria-label="Account setup steps" className="rounded-2xl border border-line bg-surface p-4">
        <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {STEPS.map((label, index) => {
            const done =
              index < 3 ? missingForStep(index).length === 0 : query.data.documents.length > 0;
            return (
              <li key={label}>
                <button
                  type="button"
                  onClick={() => setStep(index)}
                  aria-current={step === index ? "step" : undefined}
                  className={`flex w-full items-center gap-2 rounded-xl px-3 py-3 text-left text-sm font-semibold transition ${
                    step === index
                      ? "bg-accent/10 text-fg ring-1 ring-accent"
                      : "text-muted hover:bg-surface-muted"
                  }`}
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-line-strong text-xs">
                    {done ? "✓" : index + 1}
                  </span>
                  {label}
                </button>
              </li>
            );
          })}
        </ol>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-line" aria-hidden="true">
          <div
            className="h-full rounded-full bg-accent transition-all"
            style={{ width: `${((step + 1) / STEPS.length) * 100}%` }}
          />
        </div>
        <p className="mt-2 text-xs text-muted">
          Step {step + 1} of {STEPS.length} · {STEPS[step]}
        </p>
      </nav>

      {step < 3 ? (
      <form
        className="space-y-6"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (step < 2) goNext();
          else saveAll();
        }}
      >
        <fieldset disabled={!isEditing} className="space-y-6 disabled:opacity-70">
        {step === 0 ? (<>
        <div><h3 className="text-lg font-semibold">Your banner or company</h3><p className="mt-1 text-sm text-muted">Names exactly as they should appear on agreements and invoices.</p></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Banner / company name" hint="Example: Crayons Pictures">
            <input className={inputClass} value={form.bannerName} onChange={(e) => set("bannerName", e.target.value)} />
          </Field>
          <Field label="Entity type">
            <select className={inputClass} value={form.entityType} onChange={(e) => set("entityType", e.target.value as OrganizationProfileInput["entityType"])}>
              {ENTITY_TYPES.map((type) => (
                <option key={type} value={type}>{ENTITY_TYPE_LABELS[type]}</option>
              ))}
            </select>
          </Field>
          <Field label="Legal name" hint="Exact name on your registration / PAN">
            <input className={inputClass} value={form.legalName} onChange={(e) => set("legalName", e.target.value)} />
          </Field>
          {form.entityType !== "proprietorship" && form.entityType !== "individual" ? (
            <Field label="CIN / LLP registration no." hint="Only for companies and LLPs">
              <input className={inputClass} value={form.registrationNumber} onChange={(e) => set("registrationNumber", e.target.value)} />
            </Field>
          ) : null}
          <Field label="Who signs agreements?" hint="Usually the owner, proprietor or director">
            <input className={inputClass} value={form.signatoryName} onChange={(e) => set("signatoryName", e.target.value)} />
          </Field>
          <Field label="Their role" hint="Proprietor, Director or Partner">
            <input className={inputClass} value={form.signatoryRole} onChange={(e) => set("signatoryRole", e.target.value)} />
          </Field>
        </div>

        <Field label="Address" hint="As on your registration">
          <textarea className={`${inputClass} h-auto py-3`} rows={3} autoComplete="street-address" value={form.registeredAddress} onChange={(e) => set("registeredAddress", e.target.value)} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="State">
            <input className={inputClass} value={form.state} onChange={(e) => set("state", e.target.value)} />
          </Field>
          <Field label="PIN code">
            <input className={inputClass} inputMode="numeric" autoComplete="postal-code" maxLength={6} placeholder="682001" value={form.pinCode} onChange={(e) => set("pinCode", e.target.value)} />
          </Field>
          <Field label="Phone / WhatsApp">
            <input className={inputClass} type="tel" autoComplete="tel" inputMode="tel" placeholder="+91…" value={form.phone} onChange={(e) => set("phone", e.target.value)} />
          </Field>
          <Field label="Billing email" hint="Invoices and revenue statements go here">
            <input className={inputClass} type="email" autoComplete="email" inputMode="email" value={form.billingEmail} onChange={(e) => set("billingEmail", e.target.value)} />
          </Field>
        </div>

        </>) : null}
        {step === 1 ? (
        <div className="space-y-4 rounded-2xl border border-line p-4">
          <div><h3 className="text-lg font-semibold">GST &amp; PAN</h3><p className="mt-1 text-sm text-muted">For invoices and TDS. No GST? Choose No — that is fine.</p></div>
          <label className="flex items-center gap-3 text-sm font-medium">
            <input
              type="checkbox"
              checked={form.gstRegistered}
              onChange={(e) => set("gstRegistered", e.target.checked)}
            />
            GST registered
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="GST number (GSTIN)"
              hint={profile?.gstinMasked ? `On file: ${profile.gstinMasked}. Leave blank to keep.` : "15 characters"}
            >
              <input className={inputClass} value={form.gstin} onChange={(e) => set("gstin", e.target.value.toUpperCase())} disabled={!form.gstRegistered} placeholder={form.gstRegistered ? "32ABCDE1234F1Z5" : "Not GST registered"} />
            </Field>
            <Field
              label="PAN number"
              hint={profile?.panMasked ? `On file: ${profile.panMasked}. Leave blank to keep.` : "For TDS and payout records"}
            >
              <input className={inputClass} value={form.pan} onChange={(e) => set("pan", e.target.value.toUpperCase())} placeholder="ABCDE1234F" />
            </Field>
          </div>
        </div>

        ) : null}
        {step === 2 ? (
        <div className="space-y-4 rounded-2xl border border-line p-4">
          <div><h3 className="text-lg font-semibold">Where should we pay you?</h3><p className="mt-1 text-sm text-muted">Revenue goes to this bank account. You can add it later.</p></div>
          {payoutOnFile ? (
            <p className="text-sm text-muted">
              Account on file: {profile?.payoutAccountNumberMasked}
              {profile?.payoutIfsc ? ` · ${profile.payoutIfsc}` : ""}. Leave account number blank
              to keep it; entering a new number changes payout bank and notifies Bridge admin.
            </p>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name on bank account">
              <input className={inputClass} value={form.payoutAccountHolder} onChange={(e) => set("payoutAccountHolder", e.target.value)} />
            </Field>
            <Field label="IFSC code" hint="11 characters, on your cheque / passbook">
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

        ) : null}
        </fieldset>

        <div className="flex flex-wrap items-center gap-3">
          {step > 0 ? <Button type="button" variant="outline" onClick={() => setStep(step - 1)}>Back</Button> : null}
          {isEditing && step < 2 ? <Button type="submit">Continue</Button> : null}
        </div>
        {step === 2 ? (
        <SaveEditActions
          editing={isEditing}
          saving={save.isPending}
          saveLabel="Save organisation profile"
          onEdit={() => setEditing(true)}
        />
        ) : !isEditing ? (
          <SaveEditActions editing={false} saving={false} saveLabel="Save organisation profile" onEdit={() => setEditing(true)} />
        ) : null}
      </form>
      ) : null}

      {step === 3 ? (<>
      <div className="space-y-4 rounded-2xl border border-line p-4">
        <div><h3 className="text-lg font-semibold">KYC documents</h3><p className="mt-1 text-sm text-muted">Upload what you have. You can come back and add more later.</p></div>
        <p className="text-sm text-muted">
          PDF or image, up to 10 MB. Private storage; only you and Bridge Super Admin can open them.
        </p>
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
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">No documents uploaded yet.</p>
        )}
      </div>

      <div className="flex flex-wrap gap-3">
        <Button type="button" variant="outline" onClick={() => setStep(2)}>Back</Button>
        <Button type="button" onClick={() => toast("Account setup saved. Bridge will notify you if anything else is needed.")}>Done</Button>
      </div>
      </>) : null}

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
