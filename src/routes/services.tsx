import { createFileRoute } from "@tanstack/react-router";
import { PublicShell, ServiceGroups } from "@/components/bridge/public-catalogue";

export const Route = createFileRoute("/services")({
  head: () => ({ meta: [
    { title: "Media Services | Crayons Bridge" },
    { name: "description", content: "Story submission ₹999, finished film free, media services quote on enquiry, buyers reviewed access with no access fee. Cloud storage, DIT Agent, mastering, post-production, QC, subtitles and delivery." },
  ] }),
  component: Services,
});

function Services() {
  return (
    <PublicShell
      eyebrow="Crayons Bridge · Media services"
      title="Services, priced honestly."
      intro="Every service is scoped to your film and quoted before you pay anything — no surprises. Enquiring is free; you approve the quote before any payment."
    >
      <ServiceGroups />
    </PublicShell>
  );
}
