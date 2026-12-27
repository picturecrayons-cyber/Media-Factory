import { createFileRoute } from "@tanstack/react-router";
import { SeoLandingPage } from "@/components/bridge/seo-landing";
export const Route = createFileRoute("/media-storage")({
  head: () => ({ meta: [
    { title: "Film & Media Storage | Crayons Bridge" },
    { name: "description", content: "Enquire about secure film master, proxy, artwork, subtitle, recovery and archive storage options through Crayons Bridge." },
  ] }),
  component: () => <SeoLandingPage
    eyebrow="Film & media storage"
    title="Organise the media assets behind every film delivery."
    description="Crayons Bridge supports structured media storage and transfer workflows for masters, proxies, artwork, subtitles, audio and delivery packages."
    audience="Storage capacity, retention, recovery objectives, transfer limits and pricing depend on the selected service configuration and are confirmed before an order. This page does not promise a specific capacity or SLA."
    cta="Enquire about media storage"
    ctaSearch={{ service: "cloud-storage" }}
    sections={[
      { title: "Master and source assets", body: "Keep accepted source masters and supporting media organised under the relevant title and access controls." },
      { title: "Proxy and review files", body: "Separate review-friendly derivatives from authoritative master assets and preserve asset lineage." },
      { title: "Recovery and archive", body: "Discuss recovery copies, archive retention, retrieval requirements and applicable lifecycle rules." },
      { title: "Transfer and delivery", body: "Plan large-file ingest, checksum verification and authorised delivery based on the configured service." },
    ]}
    steps={["Describe your title, asset types and storage requirement.", "Confirm capacity, access, retention and recovery needs.", "Receive a scoped service proposal and verified pricing.", "Complete the required agreement and payment steps.", "Use the authorised upload, storage and retrieval workflow."]}
  />
});
