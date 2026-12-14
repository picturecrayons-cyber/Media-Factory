import { createFileRoute } from "@tanstack/react-router";
import { SeoLandingPage } from "@/components/bridge/seo-landing";
export const Route = createFileRoute("/for-buyers")({
  head: () => ({ meta: [
    { title: "OTT & Content Buyers | Crayons Bridge" },
    { name: "description", content: "Request buyer access to review eligible film listings and manage title-specific licensing and delivery discussions with Crayons Bridge." },
  ] }),
  component: () => <SeoLandingPage
    eyebrow="For OTT, broadcasters & content buyers"
    title="Review eligible content and manage licensing discussions with clarity."
    description="Crayons Bridge provides a buyer workspace for eligible title listings, controlled review access, title-specific licensing discussions and authorised media delivery."
    audience="Buyer access is subject to verification. Only titles that meet Bridge publication and rights requirements may be shown. No catalogue listing guarantees availability or acceptance."
    cta="Request Buyer Access"
    sections={[
      { title: "Verified buyer access", body: "Request an account for an OTT platform, broadcaster, distributor or other content acquisition organisation." },
      { title: "Eligible title discovery", body: "Review only titles that have cleared the applicable publication and visibility controls." },
      { title: "Defined licensing scope", body: "Discuss media, territory, language, exploitation type, licence period, exclusivity and commercial terms." },
      { title: "Authorised delivery", body: "Receive approved assets through a title- and buyer-scoped delivery workflow after the necessary approvals." },
    ]}
    steps={["Request buyer access and identify your organisation.", "Complete verification and account approval.", "Review eligible listings and request further information.", "Progress the title-specific agreement and approvals.", "Receive the authorised delivery package."]}
  />
});
