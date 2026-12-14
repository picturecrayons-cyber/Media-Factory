import { createFileRoute } from "@tanstack/react-router";
import { SeoLandingPage } from "@/components/bridge/seo-landing";
export const Route = createFileRoute("/for-studios")({
  head: () => ({ meta: [
    { title: "Production Studios | Crayons Bridge" },
    { name: "description", content: "Manage a studio film catalogue, production submissions, media assets and rights workflows with Crayons Bridge." },
  ] }),
  component: () => <SeoLandingPage
    eyebrow="For production studios"
    title="Bring your studio catalogue and delivery workflow into one workspace."
    description="Crayons Bridge supports production houses with studio-scoped title records, team workflows, media preparation, evidence collection and licensing coordination."
    audience="Studio access and team permissions are subject to account verification and organisation membership. A studio record does not itself establish title ownership."
    cta="Discuss a Studio Workspace"
    sections={[
      { title: "Studio-scoped catalogue", body: "Organise titles under the verified studio organisation and keep ownership records distinct from individual accounts." },
      { title: "Production and submission flow", body: "Coordinate title submissions, team responsibilities and supporting production information." },
      { title: "Media and QC readiness", body: "Track masters, artwork, subtitles and technical quality review before a delivery package is prepared." },
      { title: "Rights and buyer workflow", body: "Keep ownership evidence, legal review, licensing scope and buyer discussions in their respective approval stages." },
    ]}
    steps={["Request a verified Studio Workspace.", "Confirm organisation membership and access.", "Add or link authorised title records.", "Prepare assets and complete QC/evidence review.", "Progress approved licensing and delivery work."]}
  />
});
