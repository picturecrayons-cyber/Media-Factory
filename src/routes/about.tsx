import { createFileRoute } from "@tanstack/react-router";
import { PublicInfoPage } from "@/components/bridge/public-info-page";

export const Route = createFileRoute("/about")({ component: Page });

function Page() {
  return (
    <PublicInfoPage
      title="About Crayons Bridge"
      intro="Crayons Bridge is a business workflow platform for preparing media titles, organising rights and ownership information, managing licensing workflows and authorising delivery. Crayons Loop is the consumer streaming destination; the two products have distinct roles."
      legalDraft={false}
      sections={[
  {
    "title": "One controlled workflow",
    "paragraphs": [
      "Bridge brings title records, assets, technical review, rights and legal workflows, licensing activity, distribution authorisation and revenue reconciliation into a controlled operating process.",
      "Submitting a title does not establish ownership, complete legal clearance, guarantee a licence, or guarantee distribution or revenue. Each applicable review and approval remains a separate decision."
    ]
  },
  {
    "title": "Bridge and Loop",
    "paragraphs": [
      "Crayons Bridge is the control and business workflow layer. Crayons Loop is a consumer streaming experience for titles that have completed the applicable rights, legal, technical, licensing and publication requirements.",
      "Bridge authorizes. Loop delivers. A title is not made available on Loop merely because it has been submitted to Bridge."
    ]
  },
  {
    "title": "Who the platform serves",
    "bullets": [
      "Creators managing titles they own or are authorised to represent.",
      "Studios managing their own organisation's catalogue and authorised team access.",
      "Buyers and platforms reviewing titles made available to them under the applicable access and licensing conditions.",
      "Investors with separately reviewed and authorised access."
    ]
  },
  {
    "title": "Company",
    "paragraphs": [
      "Crayons Bridge is operated by StreamVista OPC Pvt Ltd. For business enquiries, support or access questions, use the Contact page."
    ]
  }
]}
    />
  );
}
