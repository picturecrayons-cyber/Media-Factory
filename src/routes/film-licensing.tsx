import { createFileRoute } from "@tanstack/react-router";
import { SeoLandingPage } from "@/components/bridge/seo-landing";
export const Route = createFileRoute("/film-licensing")({
  head: () => ({ meta: [
    { title: "Film Rights & Licensing | Crayons Bridge" },
    { name: "description", content: "Structure film licensing discussions around platform, territory, language, term, exclusivity and commercial terms with Crayons Bridge." },
  ] }),
  component: () => <SeoLandingPage
    eyebrow="Film rights & licensing"
    title="Your film, licensed with clarity."
    description="Bridge handles licensing discussions for your film and confirms every term with you in writing before anything is final."
    audience="Nothing is licensed until you have reviewed and signed a written agreement. Bridge notifies you at each step."
    cta="Discuss film licensing"
    ctaSearch={{ product: "finished_film_submission" }}
    sections={[
      { title: "Clear permitted use", body: "Every agreement states exactly how your film may be shown." },
      { title: "Territory and language", body: "Specify each territory and language covered. Do not infer rights from a title's original language or previous distribution." },
      { title: "Clear period", body: "Every agreement states the start and end dates in writing." },
      { title: "Clear commercial terms", body: "Payment terms are confirmed with you in writing before you sign." },
    ]}
    steps={["Submit your film.", "Bridge reviews it and notifies you.", "Review the proposed terms.", "Sign the written agreement.", "Your film reaches its audience."]}
  />
});
