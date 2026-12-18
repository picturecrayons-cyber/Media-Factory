import { Link } from "@tanstack/react-router";

type ProductRoute = "/submit-film" | "/submit-concept" | "/dit-agent" | "/media-storage/workspace";

export type ProductLaunchpadItem = {
  title: string;
  description: string;
  to: ProductRoute;
  disabled?: boolean;
};

export function ProductLaunchpad({ items, label = "Products" }: { items: ProductLaunchpadItem[]; label?: string }) {
  return (
    <section aria-label={label} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((item) => item.disabled ? (
        <article key={item.title} aria-disabled="true" className="min-h-32 rounded-xl border border-dashed border-line bg-surface p-4 opacity-75">
          <strong>{item.title}</strong>
          <p className="mt-1 text-sm text-muted">{item.description}</p>
          <span className="mt-3 inline-flex rounded-full border border-line px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted">Restricted</span>
        </article>
      ) : (
        <Link key={item.title} to={item.to} className="group flex min-h-32 flex-col rounded-xl border border-line bg-surface p-4 transition hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
          <strong>{item.title}</strong>
          <p className="mt-1 flex-1 text-sm text-muted">{item.description}</p>
          <span className="mt-3 text-sm font-semibold text-accent">Open workspace →</span>
        </Link>
      ))}
    </section>
  );
}
