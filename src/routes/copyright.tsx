import { createFileRoute } from "@tanstack/react-router";
import { PublicInfoPage } from "@/components/bridge/public-info-page";

export const Route = createFileRoute("/copyright")({ component: Page });

function Page() {
  return (
    <PublicInfoPage
      title="Copyright & Infringement Reporting"
      intro="Use this page to notify Crayons Bridge of a good-faith concern that content or material on the service infringes copyright or another applicable intellectual-property right."
      legalDraft={true}
      sections={[
  {
    "title": "What to include in a report",
    "bullets": [
      "Your name and a reliable reply email address.",
      "A description of the copyrighted work or other protected material you believe is affected.",
      "The title, page, asset or location on Crayons Bridge that identifies the material, with a URL or other locating detail where available.",
      "A short explanation of the basis for your ownership or authority to act for the rights holder.",
      "A statement that the information in the report is accurate to the best of your knowledge and that you are authorised to submit it."
    ]
  },
  {
    "title": "How reports are handled",
    "paragraphs": [
      "Send the report to the Crayons Bridge contact address. We may request additional information needed to identify the material, assess the report or confirm authority.",
      "Where appropriate, access to the reported material or affected workflow may be restricted while the report is assessed. A report does not itself determine ownership or the outcome of a dispute.",
      "Any response, restoration, counter-notice or other process will be handled in accordance with applicable law and the facts of the matter. No fixed outcome or response deadline is promised on this page."
    ]
  },
  {
    "title": "Avoid unnecessary sensitive information",
    "paragraphs": [
      "Do not email passwords, payment credentials, identity documents or unrelated confidential material. Provide only the information reasonably needed to identify the work and assess your report."
    ]
  },
  {
    "title": "Submit a report",
    "paragraphs": [
      "Email abijithasokan@crayonspictures.com with the subject “Crayons Bridge Copyright Report”. Include the information listed above."
    ]
  }
]}
    />
  );
}
