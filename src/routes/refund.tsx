import { createFileRoute } from "@tanstack/react-router";
import { PublicInfoPage } from "@/components/bridge/public-info-page";

export const Route = createFileRoute("/refund")({ component: Page });

function Page() {
  return (
    <PublicInfoPage
      title="Refund & Cancellation Policy"
      intro="This page summarises the refund approach for paid services offered through Crayons Bridge. The terms shown at checkout and any applicable written agreement govern the specific transaction, subject to applicable law."
      legalDraft={true}
      sections={[
  {
    "title": "Before paying",
    "paragraphs": [
      "Review the service description, price, applicable taxes, scope and cancellation terms displayed before confirming payment. A payment is treated as received only when the payment provider confirms it."
    ]
  },
  {
    "title": "Story & Concept Network submission fee",
    "paragraphs": [
      "Where the Story & Concept Network submission service is offered, its approved introductory fee is ₹1,499 plus applicable GST. A refund may be requested only before review of the submission has started. Once review has started, the fee is not refundable except where a refund is required by applicable law or expressly agreed in writing.",
      "The service's availability, current fee and applicable taxes must be confirmed on the live checkout screen before payment. This page does not mean the service is currently accepting paid submissions."
    ]
  },
  {
    "title": "Other transactions",
    "paragraphs": [
      "For other paid services, rentals, licences or commercial transactions, the price-specific checkout terms and signed agreement apply. Do not assume that the Story & Concept Network refund rule applies to a different transaction."
    ]
  },
  {
    "title": "How to request help",
    "paragraphs": [
      "Email abijithasokan@crayonspictures.com with the subject “Crayons Bridge Refund Request”. Include the order or transaction reference and the reason for your request. Do not include full card numbers, passwords or payment credentials."
    ]
  }
]}
    />
  );
}
