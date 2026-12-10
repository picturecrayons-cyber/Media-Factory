import { createFileRoute } from "@tanstack/react-router";
import { PublicInfoPage } from "@/components/bridge/public-info-page";

export const Route = createFileRoute("/rights")({ component: Page });

function Page() {
  return (
    <PublicInfoPage
      title="Rights & Content Declaration"
      intro="This declaration explains the responsibility of a person or organisation submitting or managing content through Crayons Bridge. It does not replace title-specific legal review or an executed agreement."
      legalDraft={true}
      sections={[
  {
    "title": "Authority to submit",
    "paragraphs": [
      "You must submit only material that you own or are authorised to represent, store, process, deliver or license for the specific purpose selected. Authority may arise from ownership, an exclusive licence, a distribution mandate, producer authority or another documented permission."
    ]
  },
  {
    "title": "Evidence and review",
    "bullets": [
      "Provide accurate producer, banner, copyright-owner, current-rights-holder and authorised-signatory information where applicable.",
      "Identify the rights, media, platforms, languages, territories, term, exclusivity, restrictions and sublicensing permissions you are authorised to represent.",
      "Provide supporting agreements, chain-of-title records, letters of authority or other relevant evidence when requested.",
      "Tell Bridge promptly if a right expires, is withdrawn, is disputed or changes hands."
    ]
  },
  {
    "title": "No automatic ownership or licence",
    "paragraphs": [
      "Uploading, submitting, listing, previewing or discussing a title does not establish ownership, transfer copyright, grant a licence, clear legal rights or authorise distribution.",
      "A buyer or platform receives rights only through the applicable written agreement and the required independent approvals. A draft, pending or rejected review state must not be represented as cleared."
    ]
  },
  {
    "title": "Disputes and inaccurate declarations",
    "paragraphs": [
      "If ownership or authority is disputed, Bridge may restrict the affected workflow or access while the matter is reviewed. False, misleading or incomplete declarations may result in a request for corrections, restricted access or other action permitted by the applicable terms and law."
    ]
  },
  {
    "title": "Before you submit",
    "paragraphs": [
      "Read the Terms of Use and Privacy Policy. If you are unsure whether you have authority to submit a title or a particular right, obtain independent legal advice before making the declaration."
    ]
  }
]}
    />
  );
}
