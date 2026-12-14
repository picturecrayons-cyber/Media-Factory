import { createFileRoute } from "@tanstack/react-router";
import { SeoLandingPage } from "@/components/bridge/seo-landing";
export const Route = createFileRoute("/for-film-owners")({
  head: () => ({ meta: [
    { title: "Film Owners & Producers | Crayons Bridge" },
    { name: "description", content: "Prepare your film, organise ownership evidence and manage licensing discussions through the Crayons Bridge Creator Workspace." },
  ] }),
  component: () => <SeoLandingPage
    eyebrow="For film owners & producers"
    title="Prepare your film for professional licensing and delivery."
    description="Crayons Bridge gives film owners and producers a structured workspace to submit a title, organise its media assets, provide ownership evidence and follow technical and rights review."
    audience="The Creator Workspace is for independent filmmakers, producers and authorised rights owners. Submission does not automatically approve rights or make a title available to buyers."
    cta="Discuss a film submission"
    sections={[
      { title: "One organised title record", body: "Keep title information, language, release details and supporting assets together through the review workflow." },
      { title: "Ownership and rights evidence", body: "Provide chain-of-title and executed agreement evidence for separate verification. Review decisions remain with authorised reviewers." },
      { title: "Technical preparation", body: "Organise picture, audio, artwork, subtitles and delivery materials, then track technical QC." },
      { title: "Title-specific licensing", body: "Discuss buyer, platform, territory, language, licence window, exclusivity and commercial terms without implying a completed deal." },
    ]}
    steps={["Create or access a Creator Workspace.", "Submit title details and authorised supporting materials.", "Complete technical QC and evidence review.", "Discuss a scoped licensing opportunity.", "Proceed only after the required approvals and written agreement."]}
  />
});
