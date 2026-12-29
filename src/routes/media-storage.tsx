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
      { title: "Film files", body: "Store masters, trailers, artwork and supporting production files." },
      { title: "Capacity and protection", body: "Choose the storage capacity, backup and recovery options your production needs." },
    ]}
    steps={["Tell us about your film and storage needs.", "Review the plan and total price Bridge sends you.", "Accept the quote and pay securely before uploading."]}
  />
});
