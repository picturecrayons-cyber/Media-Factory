import { createFileRoute } from "@tanstack/react-router";
import { SeoLandingPage } from "@/components/bridge/seo-landing";
export const Route = createFileRoute("/film-licensing")({
  head: () => ({ meta: [
    { title: "Film Rights & Licensing | Crayons Bridge" },
    { name: "description", content: "Structure film licensing discussions around platform, territory, language, term, exclusivity and commercial terms with Crayons Bridge." },
  ] }),
  component: () => <SeoLandingPage
    eyebrow="Film rights & licensing"
    title="Define the rights before you define the deal."
    description="Crayons Bridge organises title-specific licensing discussions so rights owners and buyers can identify the exact use being considered before an agreement is finalised."
    audience="A listing, screener, expression of interest or draft proposal is not a licence. Rights remain subject to ownership verification, legal review, authorised approval and an executed agreement."
    cta="Discuss Film Licensing"
    sections={[
      { title: "Content and exploitation", body: "Identify the title/version and permitted use, such as SVOD, TVOD, AVOD, FAST, broadcast, theatrical or another agreed mode." },
      { title: "Territory and language", body: "Specify each territory and language covered. Do not infer rights from a title's original language or previous distribution." },
      { title: "Window and exclusivity", body: "Record start/end dates, exclusive or non-exclusive scope, permitted promotion and any sublicensing terms." },
      { title: "Commercial agreement", body: "Document fixed fee, minimum guarantee or revenue share, payment milestones, reporting and settlement obligations." },
    ]}
    steps={["Identify the title, owner and buyer.", "Define platform, territory, language and permitted use.", "Agree the term, exclusivity and commercial model.", "Complete evidence and legal review.", "Execute the agreement and authorise eligible delivery."]}
  />
});
