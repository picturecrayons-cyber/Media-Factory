import { createFileRoute } from "@tanstack/react-router";
import { PublicShell, ServiceGroups } from "@/components/bridge/public-catalogue";

export const Route = createFileRoute("/services")({
  head: () => ({ meta: [
    { title: "Media Services | Crayons Bridge" },
    { name: "description", content: "Story submission ₹999, finished film submission free, media services quoted before you pay. Poster, QC, subtitles, mastering, storage, DIT, post-production and delivery." },
  ] }),
  component: Services,
});

function Services() {
  return (
    <PublicShell
      eyebrow="Crayons Bridge · Services"
      title="Services for your film."
      intro="Prices up front. Enquiring is free — you approve the quote before paying anything."
    >
      <ServiceGroups />
    </PublicShell>
  );
}
