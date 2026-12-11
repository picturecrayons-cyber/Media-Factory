import { createFileRoute } from "@tanstack/react-router";
import { PublicInfoPage } from "@/components/bridge/public-info-page";

export const Route = createFileRoute("/cookies")({ component: Page });

function Page() {
  return (
    <PublicInfoPage
      title="Cookie & Storage Notice"
      intro="This notice describes the categories of browser storage that may be used when accessing Crayons Bridge. The precise technologies, vendors, retention periods and consent requirements must be confirmed against the deployed configuration."
      legalDraft={true}
      sections={[
  {
    "title": "Essential session and security storage",
    "paragraphs": [
      "The service may use browser storage or similar technologies needed to maintain sign-in state, protect sessions, support security controls and remember essential service settings. Blocking these technologies may prevent account and workspace features from operating."
    ]
  },
  {
    "title": "Analytics and measurement",
    "paragraphs": [
      "The website may use service analytics to understand aggregate usage and improve reliability. The exact analytics technologies and whether they use cookies or similar identifiers must be verified against the deployed configuration before this notice is finalised."
    ]
  },
  {
    "title": "Your choices",
    "paragraphs": [
      "Browser settings may allow you to block or delete cookies and local storage. Some essential functions may stop working if required storage is disabled. Any legally required consent controls must be implemented before non-essential tracking is enabled."
    ]
  },
  {
    "title": "Policy review",
    "paragraphs": [
      "This notice is a draft for legal and technical review. It must be reconciled with the actual production scripts, analytics configuration, cookie inventory, retention periods and applicable consent requirements before publication as a final policy."
    ]
  }
]}
    />
  );
}
