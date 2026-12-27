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
    cta="Discuss a studio workspace"
    ctaSearch={{ audience: "studio" }}
    sections={[
      { title: "Studio-scoped catalogue", body: "Organise titles under the verified studio organisation and keep ownership records distinct from individual accounts." },
      { title: "Production and submission flow", body: "Coordinate title submissions, team responsibilities and supporting production information." },
      { title: "Film preparation", body: "Bridge prepares your films, artwork and materials for their audience." },
      { title: "Handled for you", body: "Bridge handles review, agreements and audience placement, notifying you at each step." },
    ]}
    steps={["Request a Studio Workspace.", "Confirm your studio details.", "Add your films.", "Bridge reviews and notifies you.", "Sign agreements and reach your audience."]}
  />
});
