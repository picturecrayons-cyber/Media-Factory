const serviceGroups = [
  ["Production & DIT", "Production planning and coordination"],
  ["Editing & Post-production", "Editing, media preparation and delivery"],
  ["Film Quality Check", "Picture, sound, subtitle and delivery checks"],
  ["Rights & Legal", "Ownership records, agreements and rights evidence"],
  ["OTT & Distribution", "Explore suitable distribution opportunities"],
  ["Subtitles & Translation", "Subtitles, translation and dubbing coordination"],
  ["Accessibility", "Captions and accessibility preparation"],
  ["Colour & Sound", "Final picture and sound finishing"],
  ["Marketing", "Posters, stills and promotional materials"],
  ["Backup & Archive", "Secure backup and long-term media storage"],
];

export function ProductsServicesCatalogue({ audience }: { audience: "Creator" | "Studio" }) {
  return (
    <section id="products-services" className="scroll-mt-24 space-y-3">
      <details className="rounded-xl border border-line bg-surface p-4">
        <summary className="cursor-pointer font-semibold">What can Bridge help with?</summary>
        <p className="mt-2 text-sm text-muted">{audience}s can request support for their own authorised films. The team confirms availability, scope, price and timeline before any work begins.</p>
        <ul className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          {serviceGroups.map(([name, description]) => (
            <li key={name} className="rounded-lg border border-line p-3">
              <p className="font-medium">{name}</p>
              <p className="mt-1 text-xs text-muted">{description}</p>
            </li>
          ))}
        </ul>
      </details>
      <p className="text-xs text-muted">No service is booked or charged until you review and accept an approved quote.</p>
    </section>
  );
}
