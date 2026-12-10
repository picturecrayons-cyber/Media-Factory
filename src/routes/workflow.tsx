import { createFileRoute } from "@tanstack/react-router";
import { PublicInfoPage } from "@/components/bridge/public-info-page";

export const Route = createFileRoute("/workflow")({ component: Page });

function Page() {
  return (
    <PublicInfoPage
      title="The Bridge workflow"
      intro="A title moves through separate preparation, review, licensing and delivery gates. Progress in one stage does not automatically approve the next stage."
      legalDraft={false}
      sections={[
  {
    "title": "1. Submission & title record",
    "paragraphs": [
      "The submitter provides title metadata, assets and the basis on which they are authorised to submit the material. A submission is a request for review, not a transfer or verification of ownership."
    ]
  },
  {
    "title": "2. Technical quality control",
    "paragraphs": [
      "The applicable master, artwork, subtitles, metadata, packaging and technical delivery requirements are checked. A pending or failed QC result is not an approval."
    ]
  },
  {
    "title": "3. Rights & legal review",
    "paragraphs": [
      "Ownership claims, chain-of-title information, authority, agreements, territories, languages, media rights, windows, restrictions and supporting evidence are reviewed as applicable. Legal clearance is a distinct decision."
    ]
  },
  {
    "title": "4. Licensing & commercial terms",
    "paragraphs": [
      "Permitted rights, term, territory, platform, exclusivity, commercial terms, buyer and agreement references are managed against the approved rights position. Negotiation or a draft agreement is not an active licence."
    ]
  },
  {
    "title": "5. Distribution authorisation & secure delivery",
    "paragraphs": [
      "Delivery is authorised only after the required gates are satisfied. Access to media is controlled and subject to the applicable agreement, recipient and delivery conditions."
    ]
  },
  {
    "title": "6. Revenue reconciliation & settlement",
    "paragraphs": [
      "Approved transaction records, applicable deductions, commissions, reconciliation and settlement status are tracked. Listing a title does not guarantee a buyer, revenue or payment."
    ]
  },
  {
    "title": "Bridge → Loop",
    "paragraphs": [
      "Only titles that satisfy the applicable rights, legal, QC, packaging, delivery, licensing and publication requirements may be authorised for the relevant Loop experience. Playback entitlement is a separate control where payment is required."
    ]
  }
]}
    />
  );
}
