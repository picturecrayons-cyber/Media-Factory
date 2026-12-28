import { createFileRoute } from "@tanstack/react-router";
import { PublicShell, ServiceGroups } from "@/components/bridge/public-catalogue";

export const Route = createFileRoute("/services")({
  head: () => ({ meta: [
    { title: "Media Services | Crayons Bridge" },
    { name: "description", content: "Story / Concept submission ₹999, Finished Film submission free, and six service categories covering equipment rentals, DIT, cloud storage, post-production, QC and delivery, and production support." },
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
