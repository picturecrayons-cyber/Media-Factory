import { createFileRoute } from "@tanstack/react-router";
import { PublicShell, ServiceGroups } from "@/components/bridge/public-catalogue";

export const Route = createFileRoute("/services")({
  head: () => ({ meta: [
    { title: "Media Services | Crayons Bridge" },
    { name: "description", content: "Cloud storage, DIT Agent, mastering & streaming copy, post-production, QC, subtitles and delivery — scoped and priced per project. Request a quote in one click." },
  ] }),
  component: Services,
});

function Services() {
  return (
    <PublicShell
      eyebrow="Crayons Bridge · Media services"
      title="Services, priced honestly."
      intro="Every service is scoped to your film and quoted before you pay anything — no surprises. One click sends a scoped quote request to the Bridge team."
    >
      <ServiceGroups />
    </PublicShell>
  );
}
