import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { listAdminProfiles } from "@/lib/bridge/profiles";

export const Route = createFileRoute("/admin/buyers")({ component: BuyerManagement });

const BOOKMYSHOW_CONTACTS = new Set([
  "amin.kapadia@bookmyshow.com",
  "raj.goradia@bookmyshow.com",
]);

const LEGACY_BUYER_REGISTER = [
  { id: 53, name: "Amin Kapadia", email: "amin.kapadia@bookmyshow.com", organization: "BookMyShow", exportStatus: "Active", verification: "Pending app verification" },
  { id: 74, name: "Raj Goradia", email: "raj.goradia@bookmyshow.com", organization: "BookMyShow", exportStatus: "Active", verification: "Pending app verification" },
  { id: 96, name: "Rabindra Narayan", email: "RN@thegtcnetwork.com", organization: "Not verified", exportStatus: "Active", verification: "Verify Buyer category" },
  { id: 114, name: "Prathapachandran", email: "md@inygo.in", organization: "Not verified", exportStatus: "Active", verification: "Pending app verification" },
  { id: 141, name: "Amal Aricken", email: "amal@sainainfotainments.com", organization: "Not verified", exportStatus: "Active", verification: "Pending app verification" },
  { id: 155, name: "Aparna N", email: "aparnand1412@gmail.com", organization: "Not verified", exportStatus: "Active", verification: "Pending app verification" },
  { id: 157, name: "Ellen Philip", email: "ellen.saira@sunnetwork.in", organization: "Not verified", exportStatus: "Active", verification: "Pending app verification" },
] as const;

const EMAIL_SOURCED_BUYER_PIPELINE = [
  {
    name: "BookMyShow / BMS Stream",
    stage: "Existing distribution relationship · new slate interest to reconfirm",
    evidence: "TVOD/STREAM title activity, delivery correspondence and revenue reports. BookMyShow also proposed 60% partner revenue share for selected YouTube-channel titles.",
    requirements: "Authority letter for represented titles; accurate short/mini synopsis and cast/crew; title metadata in its spreadsheet; MP4/MOV/MXF master, ProRes or H.264 at 50 Mbps, 16:9 Full HD or 4K; PCM 5.1/2.0 audio; editable layered PSD key art in original language and English; stills, production notes, synopsis, English SRT subtitles and origin certificate.",
    next: "Reconfirm current acquisition slate and delivery checklist with the BMS team. Do not assume every old title request remains open.",
    status: "relationship",
  },
  {
    name: "Sun TV Network",
    stage: "Title-specific commercial proposals received · not accepted",
    evidence: "March 2026 reply from Ellen Saira Philip after reviewing the Malayalam catalogue.",
    requirements: "Vallathu Vashathe Kallan: revenue share with an MG of ₹10–12 lakh for an exclusive window. Vaathil and Olam: non-exclusive pay-per-hour proposal at ₹2/hour.",
    next: "Record a title-by-title decision and verify rights availability before any acceptance or agreement.",
    status: "proposal",
  },
  {
    name: "Hungama",
    stage: "Commercial terms proposed · draft agreement and legal review outstanding",
    evidence: "July 2026 correspondence from Ashok Singh. Email explicitly says no rights are granted before a formal agreement is signed.",
    requirements: "OTT and possibly DTH; worldwide; non-exclusive; proposed 3-year term with termination after a mutually agreed lock-in; 50/50 net revenue after taxes; quarterly email reports; payment within 30 days of invoice; no audit/record-verification rights stated; licensor bears QC, encoding, subtitles, artwork and other material costs.",
    next: "Obtain and review the complete draft agreement and title/language schedule. No rights granted or title committed.",
    status: "proposal",
  },
  {
    name: "Amazon Prime Video",
    stage: "Content evaluation · authority evidence requested",
    evidence: "March–April 2026 correspondence with Amazon content/legal contacts.",
    requirements: "For an exclusive representative, Amazon requested a producer authorization letter appointing that representative. For the rights holder, it requested a CBFC certificate issued in the company's name. The 33-title catalogue was shared for evaluation.",
    next: "Prepare title-specific chain-of-title and producer authorization evidence before seeking evaluation. Resolve the Malayalakkara Residency rights discrepancy separately.",
    status: "due_diligence",
  },
  {
    name: "ZEE / ZEE5",
    stage: "Commercial enquiry · no deal confirmed",
    evidence: "February 2026 request from Vishn Yaduvansi for the catalogue on pure revenue-share basis for digital VOD; April 2026 selective Malayalam rights discussion.",
    requirements: "Confirm exact titles, languages, digital VOD rights, territories, exclusivity, revenue-share calculation, reporting, payment cycle and technical delivery before a title is proposed.",
    next: "Send only currently verified rights availability and obtain title-specific written terms.",
    status: "enquiry",
  },
  {
    name: "ManoramaMAX / MMTV",
    stage: "Historical licensed-title and revenue relationship · current slate interest unconfirmed",
    evidence: "2025 correspondence records Jananam 1947 Pranayam Thudarunnu watch-time reporting, invoices and payment follow-ups with MMTV contacts.",
    requirements: "Monthly watch-time/revenue statement reconciliation, correct invoices and supporting records. No new acquisition specification was established in the reviewed thread.",
    next: "Reconcile historical statements and payments; separately ask the acquisition team whether a new slate is being considered.",
    status: "relationship",
  },
  {
    name: "Sun NXT",
    stage: "Initial outreach acknowledged · no acquisition interest confirmed",
    evidence: "July 2026 support ticket 199199. Sun NXT said the proposal was forwarded to its marketing team for review and that a response was not guaranteed.",
    requirements: "No title-specific content, rights or technical requirements were supplied in the reviewed response.",
    next: "Treat as an unqualified lead until the content acquisition team confirms interest and requirements.",
    status: "enquiry",
  },
  {
    name: "Airtel Xstream",
    stage: "Catalogue outreach · no acquisition confirmation found",
    evidence: "November 2025 catalogue correspondence and an automatic acknowledgement from Airtel.",
    requirements: "No buyer-specific technical or commercial requirements confirmed in the reviewed messages.",
    next: "Request the correct content acquisition contact and onboarding checklist.",
    status: "enquiry",
  },
  {
    name: "Simply South",
    stage: "Catalogue shared · support acknowledgements only",
    evidence: "March 2026 catalogue email followed by ticket-received notices.",
    requirements: "No buyer-specific technical or commercial requirements confirmed in the reviewed messages.",
    next: "Follow up with the acquisition team; do not treat ticket acknowledgements as buyer approval.",
    status: "enquiry",
  },
] as const;

const TECHNOLOGY_AND_REFERRAL_PARTNERS = [
  {
    name: "Muvi",
    stage: "Approved technology / marketplace and reciprocal referral partner · not a content buyer",
    evidence: "Muvi confirmed Crayons Bridge was listed on its marketplace as a content licensing partner and offered reciprocal lead sharing. It authorized Crayons Bridge to list Muvi as a partner and supplied an approved logo/description document.",
    requirements: "Initial marketplace partnership did not require a technical integration. A later referral-agreement draft described 10% of first-year platform/development fees, excluding storage/bandwidth, paid quarterly; legal/finance review and execution status must be verified before treating those terms as binding.",
    next: "Keep Muvi in Technology & Referral Partners, separate from Buyers. Verify the executed agreement and approved brand asset before publishing expanded claims.",
  },
] as const;

function BuyerManagement() {
  return (
    <RequireBridge allow="super_admin">
      {(actor) => (
        <BridgeShell actor={actor} title="Buyer Management">
          <BuyerDirectory />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function BuyerDirectory() {
  const query = useQuery({
    queryKey: ["bridge-admin-profiles"],
    queryFn: () => listAdminProfiles(),
    retry: 1,
  });
  const profiles = (query.data?.profiles ?? []).filter((profile) => profile.accountType === "buyer");
  const verifiedCount = profiles.filter((profile) => profile.emailVerified).length;
  const organizationCount = new Set(profiles.map((profile) => organizationLabel(profile)).filter(Boolean)).size;

  if (query.isPending) return <p role="status" className="text-sm text-muted">Loading Bridge Buyer profiles…</p>;
  if (query.isError) {
    return (
      <section role="alert" className="rounded-xl border border-line bg-surface p-5">
        <h2 className="font-semibold">Buyer directory unavailable</h2>
        <p className="mt-2 text-sm text-muted">Bridge could not verify the Buyer profile inventory. No zero count or access status is assumed.</p>
      </section>
    );
  }

  const grouped = new Map<string, typeof profiles>();
  for (const profile of profiles) {
    const label = organizationLabel(profile) || "Organization not linked";
    grouped.set(label, [...(grouped.get(label) ?? []), profile]);
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <header className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-wider text-accent">Super Admin · Buyer access</p>
        <h2 className="font-display text-3xl font-semibold">Buyer Management</h2>
        <p className="max-w-3xl text-sm text-muted">
          Read-only directory of Buyer profiles already present in Crayons Bridge. Each verified Buyer signs in to their own Buyer Dashboard at /buyer.
        </p>
      </header>

      <section aria-label="Buyer profile overview" className="grid gap-3 sm:grid-cols-3">
        <Metric label="Bridge Buyer profiles" value={String(profiles.length)} />
        <Metric label="Email verified" value={String(verifiedCount)} />
        <Metric label="Organization groups" value={String(organizationCount)} />
      </section>

      <section className="overflow-hidden rounded-xl border border-line bg-surface">
        <div className="border-b border-line px-4 py-3">
          <h3 className="font-semibold">Legacy Buyer verification register</h3>
          <p className="mt-1 text-xs text-muted">Seven candidate accounts from the supplied legacy export. “Active” is the export snapshot only; none is treated as a verified live Bridge Buyer until the app account and Buyer category are checked.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead className="border-b border-line text-xs uppercase tracking-wider text-muted">
              <tr>
                <th className="px-4 py-3">Legacy ID</th>
                <th className="px-4 py-3">Buyer</th>
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Organization</th>
                <th className="px-4 py-3">Export status</th>
                <th className="px-4 py-3">Bridge verification</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {LEGACY_BUYER_REGISTER.map((candidate) => (
                <tr key={candidate.id}>
                  <td className="px-4 py-3 tabular-nums">{candidate.id}</td>
                  <td className="px-4 py-3 font-medium">{candidate.name}</td>
                  <td className="px-4 py-3">{candidate.email}</td>
                  <td className="px-4 py-3">{candidate.organization}</td>
                  <td className="px-4 py-3">{candidate.exportStatus}</td>
                  <td className="px-4 py-3">{candidate.verification}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t border-line px-4 py-3 text-xs text-muted">
          ID 55 (Crayons Bridge / abijithasokan@crayonspictures.com) is intentionally excluded: it is a Studio account in the new app, not an external Buyer. BookMyShow is shown once with two individual contacts.
        </p>
      </section>

      <section className="space-y-4 rounded-xl border border-line bg-surface p-4">
        <div>
          <h3 className="font-semibold">Buyer pipeline · sourced from Hostinger correspondence</h3>
          <p className="mt-1 text-xs text-muted">Read-only research register. Stages reflect the reviewed email evidence, not verified app accounts or active contracts. No Buyer account, title, licence or right is created by this list.</p>
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          {EMAIL_SOURCED_BUYER_PIPELINE.map((item) => (
            <article key={item.name} className="rounded-lg border border-line p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h4 className="font-semibold">{item.name}</h4>
                <span className="rounded-full border border-line px-2 py-1 text-[11px] text-muted">{item.status.replaceAll("_", " ")}</span>
              </div>
              <p className="mt-2 text-xs font-medium text-accent">{item.stage}</p>
              <p className="mt-3 text-sm text-muted">{item.evidence}</p>
              <p className="mt-3 text-sm"><span className="font-medium">Requirements:</span> {item.requirements}</p>
              <p className="mt-3 text-sm"><span className="font-medium">Next action:</span> {item.next}</p>
            </article>
          ))}
        </div>
        <div className="border-t border-line pt-4">
          <h4 className="font-semibold">Technology & referral partners — separate from Buyers</h4>
          {TECHNOLOGY_AND_REFERRAL_PARTNERS.map((item) => (
            <article key={item.name} className="mt-3 rounded-lg border border-line p-4">
              <h5 className="font-semibold">{item.name}</h5>
              <p className="mt-2 text-xs font-medium text-accent">{item.stage}</p>
              <p className="mt-3 text-sm text-muted">{item.evidence}</p>
              <p className="mt-3 text-sm"><span className="font-medium">Terms / requirements:</span> {item.requirements}</p>
              <p className="mt-3 text-sm"><span className="font-medium">Next action:</span> {item.next}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="rounded-xl border border-line bg-surface p-4">
        <h3 className="font-semibold">Access and organization rules</h3>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted">
          <li>Every Buyer keeps an individual login, profile and audit identity.</li>
          <li>Organization grouping does not automatically grant another member’s film access.</li>
          <li>Film visibility and licensing remain controlled by the existing title-level authorization and payment gates.</li>
          <li>This directory does not import legacy accounts or change roles, invitations, organizations or permissions.</li>
        </ul>
      </section>

      {profiles.length === 0 ? (
        <section className="rounded-xl border border-line bg-surface px-4 py-8 text-center">
          <h3 className="font-semibold">No Buyer profiles found in the current Bridge profile window</h3>
          <p className="mt-2 text-sm text-muted">Legacy export candidates are not treated as live Bridge users. Reconcile them against verified Bridge profiles before granting access.</p>
        </section>
      ) : (
        <div className="space-y-4">
          {[...grouped.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([organization, members]) => (
            <section key={organization} className="overflow-hidden rounded-xl border border-line bg-surface">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
                <div>
                  <h3 className="font-semibold">{organization}</h3>
                  <p className="text-xs text-muted">{organization === "BookMyShow" ? "Super Admin-confirmed contact grouping · organization record still requires reconciliation" : "Organization label from the Bridge profile, or unlinked account"}</p>
                </div>
                <span className="text-xs text-muted">{members.length} {members.length === 1 ? "Buyer" : "Buyers"}</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-sm">
                  <thead className="border-b border-line text-xs uppercase tracking-wider text-muted">
                    <tr>
                      <th className="px-4 py-3">Buyer</th>
                      <th className="px-4 py-3">Account</th>
                      <th className="px-4 py-3">Email verification</th>
                      <th className="px-4 py-3">Dashboard</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {members.sort((a, b) => a.displayName.localeCompare(b.displayName)).map((profile) => (
                      <tr key={profile.userId}>
                        <td className="px-4 py-3">
                          <p className="font-medium">{profile.displayName}</p>
                          <p className="text-xs text-muted">{profile.email}</p>
                        </td>
                        <td className="px-4 py-3">Buyer</td>
                        <td className="px-4 py-3">{profile.emailVerified ? "Verified" : "Unverified"}</td>
                        <td className="px-4 py-3"><span className="text-xs font-medium text-accent">/buyer · role-gated</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}

      <p className="border-t border-line pt-4 text-xs text-muted">
        The profile API returns the latest 200 Bridge profiles. This page is not a complete legacy Buyer export or film-to-Buyer mapping report.
      </p>
    </div>
  );
}

function organizationLabel(profile: {
  email: string;
  organizationName: string | null;
}) {
  if (BOOKMYSHOW_CONTACTS.has(profile.email.trim().toLowerCase())) return "BookMyShow";
  if (profile.organizationName?.trim()) return profile.organizationName.trim();
  return "";
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <article className="rounded-xl border border-line bg-surface px-4 py-4">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
    </article>
  );
}
