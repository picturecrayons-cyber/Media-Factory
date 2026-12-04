import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { saveOwnerLegalPackageDraft, submitOwnerLegalPackage } from "@/lib/bridge/owner-legal-package";

type Props = { titleId: string; titleName: string; year: number | null; language: string; runtimeMinutes: number | null };
const split = (value: string) => value.split(",").map((item) => item.trim()).filter(Boolean);

export function OwnerLegalPackagePanel({ titleId, titleName, year, language, runtimeMinutes }: Props) {
  const [legalName, setLegalName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [banner, setBanner] = useState("New Darsan Creations");
  const [capacity, setCapacity] = useState<"COPYRIGHT_OWNER" | "PRODUCER" | "AUTHORIZED_REPRESENTATIVE" | "HEIR_OR_SUCCESSOR" | "DISTRIBUTOR">("PRODUCER");
  const [capacityDetails, setCapacityDetails] = useState("");
  const [templateVersion] = useState("bridge-producer-agreement-v1");
  const [agreementDate, setAgreementDate] = useState("");
  const [parties, setParties] = useState("");
  const [commercialTerms, setCommercialTerms] = useState("");
  const [signatoryName, setSignatoryName] = useState("");
  const [signatoryCapacity, setSignatoryCapacity] = useState("");
  const [agreementReference, setAgreementReference] = useState("");
  const [chainOrigin, setChainOrigin] = useState("");
  const [predecessors, setPredecessors] = useState("");
  const [disputes, setDisputes] = useState("Not known; disclose any dispute, lien, assignment or encumbrance before submission.");
  const [rightsBasis, setRightsBasis] = useState<"OWNER" | "EXCLUSIVE_LICENSEE" | "AUTHORIZED_DISTRIBUTOR" | "PRODUCER_AUTHORITY" | "OTHER">("PRODUCER_AUTHORITY");
  const [rightsTypes, setRightsTypes] = useState("TVOD, SVOD, AVOD, FVOD, TV, satellite, theatrical, overseas, airline");
  const [platforms, setPlatforms] = useState("OTT, television, theatrical, airline");
  const [territories, setTerritories] = useState("India");
  const [languages, setLanguages] = useState(language);
  const [windowStart, setWindowStart] = useState("");
  const [windowEnd, setWindowEnd] = useState("");
  const [exclusivity, setExclusivity] = useState<"EXCLUSIVE" | "NON_EXCLUSIVE" | "UNKNOWN">("UNKNOWN");
  const [holdbacks, setHoldbacks] = useState("");
  const [restrictions, setRestrictions] = useState("Disclose all restrictions, prior grants, holdbacks and limitations. Enter none only if confirmed.");
  const [sublicensing, setSublicensing] = useState<"ALLOWED" | "NOT_ALLOWED" | "UNKNOWN">("UNKNOWN");
  const [creditsConfirmed, setCreditsConfirmed] = useState(false);
  const [assetsConfirmed, setAssetsConfirmed] = useState(false);
  const [corrections, setCorrections] = useState("");
  const [signerName, setSignerName] = useState("");
  const [signerCapacity, setSignerCapacity] = useState("");
  const [consent, setConsent] = useState(false);
  const [notice, setNotice] = useState("");
  const packageData = {
    claimant: { legalName, email, phone, banner, capacity, capacityDetails },
    producerAgreement: {
      templateVersion, agreementDate, parties: split(parties), commercialTerms,
      signatoryName, signatoryCapacity, agreementReference,
    },
    chainOfTitle: {
      origin: chainOrigin,
      predecessors: split(predecessors).map((party) => ({ party, relationship: "Declared predecessor / assignor" })),
      disputesOrEncumbrances: disputes,
    },
    rights: {
      rightsBasis, rightsTypes: split(rightsTypes), platforms: split(platforms),
      territories: split(territories), languages: split(languages), windowStart, windowEnd,
      exclusivity, holdbacks: split(holdbacks), restrictions, sublicensing,
    },
    metadataConfirmation: {
      titleName, releaseYear: year ?? new Date().getFullYear(), language,
      runtimeMinutes: runtimeMinutes ?? 1, creditsConfirmed, assetsConfirmed, corrections,
    },
  };
  const save = useMutation({
    mutationFn: () => saveOwnerLegalPackageDraft({ data: { titleId, packageData } }),
    onSuccess: () => setNotice("Draft saved privately. It has not been submitted for Legal review."),
    onError: (error) => setNotice(error instanceof Error ? error.message : "Draft save failed"),
  });
  const submit = useMutation({
    mutationFn: () => submitOwnerLegalPackage({
      data: { titleId, packageData, signerName, signerCapacity, consentAccepted: true },
    }),
    onSuccess: (result) => setNotice(`Submitted package v${result.version} for independent Legal review. Digest: ${result.digest}`),
    onError: (error) => setNotice(error instanceof Error ? error.message : "Submission failed"),
  });
  const field = (label: string, value: string, setter: (value: string) => void, required = true, type = "text") => (
    <label className="grid gap-1 text-sm">
      <span>{label}</span>
      <input required={required} type={type} value={value} onChange={(event) => setter(event.target.value)}
        className="rounded-lg border border-line bg-elevated p-2" />
    </label>
  );
  const area = (label: string, value: string, setter: (value: string) => void) => (
    <label className="grid gap-1 text-sm">
      <span>{label}</span>
      <textarea required value={value} onChange={(event) => setter(event.target.value)} rows={3}
        className="rounded-lg border border-line bg-elevated p-2" />
    </label>
  );
  const busy = save.isPending || submit.isPending;
  return (
    <section className="space-y-4 rounded-xl border border-line p-4">
      <div>
        <h3 className="font-semibold">Ownership claim and Legal package</h3>
        <p className="text-sm text-muted">This claim is reviewed independently. Submitting it does not change the canonical owner, create a rights grant, approve QC, or publish the title.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {field("Legal name of claimant", legalName, setLegalName)}
        {field("Verified contact email", email, setEmail, true, "email")}
        {field("Contact phone", phone, setPhone)}
        {field("Production banner", banner, setBanner)}
        <label className="grid gap-1 text-sm"><span>Claim capacity</span><select value={capacity} onChange={(e) => setCapacity(e.target.value)} className="rounded-lg border border-line bg-elevated p-2"><option value="COPYRIGHT_OWNER">Copyright owner</option><option value="PRODUCER">Producer</option><option value="AUTHORIZED_REPRESENTATIVE">Authorized representative</option><option value="HEIR_OR_SUCCESSOR">Heir / successor</option><option value="DISTRIBUTOR">Distributor</option></select></label>
        {area("Explain authority and capacity", capacityDetails, setCapacityDetails)}
      </div>
      <div className="space-y-3 border-t border-line pt-3">
        <h4 className="font-medium">Producer agreement</h4>
        <p className="text-xs text-muted">Template: {templateVersion}. The generated template and your declarations are not independent proof of ownership.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {field("Agreement date", agreementDate, setAgreementDate, true, "date")}
          {field("Parties (comma separated)", parties, setParties)}
          {field("Agreement / instrument reference", agreementReference, setAgreementReference, false)}
          {field("Signatory name", signatoryName, setSignatoryName)}
          {field("Signatory capacity", signatoryCapacity, setSignatoryCapacity)}
          {area("Commercial terms / consideration / obligations", commercialTerms, setCommercialTerms)}
        </div>
      </div>
      <div className="space-y-3 border-t border-line pt-3">
        <h4 className="font-medium">Chain of title</h4>
        {area("Origin of ownership and production history", chainOrigin, setChainOrigin)}
        {area("Previous owners / assignors / predecessors (comma separated)", predecessors, setPredecessors)}
        {area("Disputes, liens, encumbrances or competing claims", disputes, setDisputes)}
      </div>
      <div className="space-y-3 border-t border-line pt-3">
        <h4 className="font-medium">Rights declaration</h4>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm"><span>Rights basis</span><select value={rightsBasis} onChange={(e) => setRightsBasis(e.target.value)} className="rounded-lg border border-line bg-elevated p-2"><option value="OWNER">Owner</option><option value="EXCLUSIVE_LICENSEE">Exclusive licensee</option><option value="AUTHORIZED_DISTRIBUTOR">Authorized distributor</option><option value="PRODUCER_AUTHORITY">Producer authority</option><option value="OTHER">Other</option></select></label>
          {field("Rights types (comma separated)", rightsTypes, setRightsTypes)}
          {field("Platforms (comma separated)", platforms, setPlatforms)}
          {field("Territories (comma separated)", territories, setTerritories)}
          {field("Languages (comma separated)", languages, setLanguages)}
          {field("Rights window starts", windowStart, setWindowStart, true, "date")}
          {field("Rights window ends", windowEnd, setWindowEnd, true, "date")}
          <label className="grid gap-1 text-sm"><span>Exclusivity</span><select value={exclusivity} onChange={(e) => setExclusivity(e.target.value)} className="rounded-lg border border-line bg-elevated p-2"><option value="UNKNOWN">Unknown</option><option value="EXCLUSIVE">Exclusive</option><option value="NON_EXCLUSIVE">Non-exclusive</option></select></label>
          <label className="grid gap-1 text-sm"><span>Sublicensing</span><select value={sublicensing} onChange={(e) => setSublicensing(e.target.value)} className="rounded-lg border border-line bg-elevated p-2"><option value="UNKNOWN">Unknown</option><option value="ALLOWED">Allowed</option><option value="NOT_ALLOWED">Not allowed</option></select></label>
          {field("Holdbacks / carve-outs (comma separated)", holdbacks, setHoldbacks, false)}
          {area("Restrictions and prior grants", restrictions, setRestrictions)}
        </div>
      </div>
      <div className="space-y-3 border-t border-line pt-3">
        <h4 className="font-medium">Film metadata and assets</h4>
        <p className="text-sm text-muted">{titleName} · {year ?? "Year unverified"} · {language} · {runtimeMinutes ?? "Runtime unverified"} min</p>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={creditsConfirmed} onChange={(e) => setCreditsConfirmed(e.target.checked)} /> I confirm the displayed credits</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={assetsConfirmed} onChange={(e) => setAssetsConfirmed(e.target.checked)} /> I confirm the displayed assets / identify corrections below</label>
        {area("Metadata or asset corrections", corrections, setCorrections)}
      </div>
      <div className="space-y-3 border-t border-line pt-3">
        <h4 className="font-medium">Final declaration and electronic consent</h4>
        {field("Signer full name", signerName, setSignerName)}
        {field("Signer legal capacity", signerCapacity, setSignerCapacity)}
        <label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /><span>I confirm that the information is accurate to the best of my knowledge, I act in the stated legal capacity, and I consent to independent Legal review. I understand that this declaration and generated agreement are not by themselves proof of copyright ownership or a grant of rights.</span></label>
      </div>
      {notice ? <p role="status" className="break-words text-sm">{notice}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => save.mutate()} className="rounded-lg border border-line px-4 py-2 text-sm disabled:opacity-50">{save.isPending ? "Saving…" : "Save private draft"}</button>
        <button type="button" disabled={busy || !consent} onClick={() => submit.mutate()} className="rounded-lg bg-fg px-4 py-2 text-sm text-bg disabled:opacity-50">{submit.isPending ? "Submitting…" : "Sign and submit for Legal review"}</button>
      </div>
    </section>
  );
}
