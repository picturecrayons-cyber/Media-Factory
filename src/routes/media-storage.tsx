import { createFileRoute } from "@tanstack/react-router";
import { SeoLandingPage } from "@/components/bridge/seo-landing";
export const Route = createFileRoute("/media-storage")({
  head: () => ({ meta: [
    { title: "Film & Media Storage | Crayons Bridge" },
    { name: "description", content: "Pay-as-you-go film and media storage with a refundable security deposit, monthly usage billing and controlled capacity through Crayons Bridge." },
  ] }),
  component: () => <SeoLandingPage
    eyebrow="Film & media storage"
    title="Secure storage that scales with your productions."
    description="Store film masters, proxies, artwork, subtitles, audio and delivery packages through a usage-based storage service designed for creators and production studios."
    audience="Pay monthly for measured storage usage. A refundable security deposit is collected before activation and returned after account closure once outstanding invoices and contractual obligations are settled. Capacity, rates, retention, recovery, transfer limits and spending limits are confirmed in the service proposal before activation."
    cta="Request a storage proposal"
    ctaSearch={{ service: "cloud-storage" }}
    sections={[
      { title: "Pay for measured usage", body: "Monthly storage charges are calculated from average daily storage consumption during the billing period. Data transfer, recovery, archive and additional services are itemised separately when applicable." },
      { title: "Refundable security deposit", body: "A security deposit is held separately from service revenue. It is refundable when the account is closed after outstanding invoices, agreed charges and contractual obligations are settled." },
      { title: "Spending controls", body: "Agree a monthly spending limit before activation. Usage notifications are provided at configured thresholds. Storage is not automatically upgraded and charges must not exceed the authorised limit without customer approval." },
      { title: "Creator and Studio workspaces", body: "Creators receive account-level usage visibility. Studios can receive organisation-level billing with project-wise storage allocation and usage reporting." },
      { title: "Master, proxy and recovery workflows", body: "Keep accepted source masters and supporting media organised under the relevant title and access controls. Discuss recovery copies, archive retention, retrieval requirements and lifecycle rules." },
      { title: "Transfer and delivery", body: "Plan large-file ingest, checksum verification and authorised delivery based on the configured service." },
    ]}
    steps={[
      "Describe your account type, projects, asset types and expected storage usage.",
      "Receive a proposal confirming rates, capacity, deposit, monthly spending limit, retention and recovery terms.",
      "Review and accept the service agreement and recurring payment authorisation.",
      "Pay the refundable security deposit and complete the required payment setup.",
      "Storage is activated only after payment verification and successful provisioning.",
      "Receive monthly itemised usage invoices and usage alerts.",
      "When closing the account, settle outstanding obligations and request the refundable deposit settlement."
    ]}
  />
});
