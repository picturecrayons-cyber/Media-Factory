import { createFileRoute } from "@tanstack/react-router";
import { SeoLandingPage } from "@/components/bridge/seo-landing";
export const Route = createFileRoute("/for-buyers")({
  head: () => ({ meta: [
    { title: "OTT & Content Buyers | Crayons Bridge" },
    { name: "description", content: "Open the Crayons Bridge buyer dashboard to review eligible film listings and manage title-specific licensing and delivery discussions." },
  ] }),
  component: () => <SeoLandingPage
    eyebrow="For OTT, broadcasters & content buyers"
    title="Review eligible content and manage licensing discussions with clarity."
    description="Crayons Bridge provides a buyer workspace for eligible title listings, controlled review access, title-specific licensing discussions and authorised media delivery."
    audience="Buyer access is subject to verification. Films shown for your account are available for enquiry; availability and terms are confirmed during enquiry."
    cta="Open buyer dashboard"
    ctaHref="/buyer"
    secondaryCta="Create buyer account"
    secondaryHref="/signup?role=buyer"
    sections={[
      { title: "Verified buyer access", body: "Request an account for an OTT platform, broadcaster, distributor or other content acquisition organisation." },
      { title: "Films for your account", body: "Review films Bridge has made available for your account." },
      { title: "Clear terms", body: "Discuss the licence you need; Bridge confirms availability and terms during enquiry." },
      { title: "Delivery", body: "After agreement, Bridge arranges delivery of your licensed film." },
    ]}
    steps={["Open the buyer dashboard.", "Sign in, or create a buyer account.", "Bridge verifies your account.", "Review films available for you.", "Enquire and agree terms in writing.", "Receive your licensed film."]}
  />
});
