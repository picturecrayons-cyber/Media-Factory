export function ProductsServicesCatalogue({ audience }: { audience: "Creator" | "Studio" }) {
  const cards = [
    {
      title: "Finished Film · Ullu",
      description: "Submit completed films for buyer consideration. This is a channel selection, not a claim of Ullu integration or acceptance.",
      href: audience === "Creator" ? "#add-film" : "#studio-add-title",
    },
    {
      title: "Story & Concept · Originals",
      description: "Submit original stories and concepts for curation and potential development. Pitching does not guarantee selection or funding.",
      href: audience === "Creator" ? "#story" : "#studio-story-concepts",
    },
    ...(audience === "Studio"
      ? [{
          title: "Production & DIT",
          description: "Studio-only production operations, camera-card manifests, checksum verification and Primary / Recovery evidence.",
          href: "#studio-operations",
        }]
      : []),
  ];
  return (
    <section id="products-services" className="scroll-mt-24 space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {cards.map((card) => (
          <a key={card.title} href={card.href} className="rounded-xl border border-line bg-surface p-4 transition hover:border-accent">
            <p className="font-semibold">{card.title}</p>
            <p className="mt-2 text-sm text-muted">{card.description}</p>
          </a>
        ))}
      </div>
      <p className="text-xs text-muted">No service is booked or charged until you review and accept an approved quote.</p>
    </section>
  );
}
