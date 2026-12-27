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
    description="Submit your film once. Bridge handles the review and takes it to the right audience, notifying you at each step."
    audience="For independent filmmakers, producers and film owners. Submitting does not publish your film — Bridge reviews it first and notifies you."
    cta="Discuss a film submission"
    ctaSearch={{ product: "finished_film_submission" }}
    sections={[
      { title: "One organised title record", body: "Keep title information, language, release details and supporting assets together through the review workflow." },
      { title: "Your documents stay private", body: "Share the documents Bridge asks for in your private workspace. They are never shown publicly." },
      { title: "We prepare your film", body: "Bridge prepares your film, artwork and materials for its audience." },
      { title: "The right audience", body: "After review and agreement, Bridge takes your film to the right audience for you." },
    ]}
    steps={["Create your account.", "Submit your film and the documents Bridge asks for.", "Bridge reviews it and notifies you.", "Review and sign your agreement.", "Your film reaches its audience."]}
  />
});
