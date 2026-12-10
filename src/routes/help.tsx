import { createFileRoute } from "@tanstack/react-router";
import { PublicInfoPage } from "@/components/bridge/public-info-page";

export const Route = createFileRoute("/help")({ component: Page });

function Page() {
  return (
    <PublicInfoPage
      title="Help & Support"
      intro="For account access, workspace, rights workflow, delivery, billing or business questions, contact the Crayons Bridge team."
      legalDraft={false}
      sections={[
  {
    "title": "Account and access support",
    "paragraphs": [
      "For sign-in, email verification, invitation or workspace-access issues, include the email address associated with your account and a short description of the issue. Never send your password or a one-time verification code."
    ]
  },
  {
    "title": "Rights, legal and QC support",
    "paragraphs": [
      "For a title-specific question, include the title name and its Bridge reference if available. Do not email confidential legal documents unless the team has requested them through an approved secure workflow."
    ]
  },
  {
    "title": "Payments and refunds",
    "paragraphs": [
      "For a payment question, include the order or transaction reference and payment date. Do not send card numbers, banking passwords, UPI PINs or other payment credentials."
    ]
  },
  {
    "title": "Contact",
    "paragraphs": [
      "Email abijithasokan@crayonspictures.com. For copyright complaints, use the Copyright & Infringement Reporting page so the report contains the information needed for assessment."
    ]
  }
]}
    />
  );
}
