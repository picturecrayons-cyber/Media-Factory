import { createFileRoute } from "@tanstack/react-router";
import { PublicInfoPage } from "@/components/bridge/public-info-page";

export const Route = createFileRoute("/access")({ component: Page });

function Page() {
  return (
    <PublicInfoPage
      title="Account Access & Authorisation"
      intro="Crayons Bridge separates public account registration from privileged operational roles. Selecting an account type is a request for the corresponding workspace; it does not grant internal approval permissions."
      legalDraft={false}
      sections={[
  {
    "title": "Public account types",
    "bullets": [
      "Creator — public registration for an individual submitting and managing titles they own or are authorised to represent.",
      "Studio — public registration with organisation details. Studio access is scoped to the organisation and its authorised membership.",
      "Buyer — public registration for buyers and acquisition teams. Access to title information and transactions remains subject to title and buyer permissions."
    ]
  },
  {
    "title": "Restricted access",
    "bullets": [
      "Investor — no unrestricted public Investor signup. Access is subject to review and a separate invitation or approval process.",
      "Internal Admin, Super Admin, Legal Reviewer, QC Reviewer, Finance and other internal roles — assigned separately by an authorised administrator; they cannot be selected in public signup.",
      "An invitation is limited to the invited email, assigned role and validity period. Accepting an invitation does not permit the recipient to choose a different role."
    ]
  },
  {
    "title": "Verification and account decisions",
    "paragraphs": [
      "Email verification confirms control of an email address; it does not prove identity, company ownership, copyright ownership or authority to license a title.",
      "Bridge may request additional identity, organisation, authority or business information before enabling a requested workspace or action. Account states may include Pending, Approved, Rejected or More Information Required where the relevant review workflow is available."
    ]
  },
  {
    "title": "Separate permissions and approvals",
    "paragraphs": [
      "Account type, organisation membership and internal role are separate attributes. Access is evaluated by server-side permissions, not by a role label selected in the browser.",
      "Title ownership claims, legal clearance, QC approval, licensing approval, publication, payment and playback entitlement are separate gates. Account creation does not bypass any of them."
    ]
  }
]}
    />
  );
}
