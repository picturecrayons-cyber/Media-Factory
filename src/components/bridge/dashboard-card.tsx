import { Link } from "@tanstack/react-router";

type BridgeDashboardCardProps = {
  title: string;
  description: string;
  to?: string;
  onClick?: () => void;
  disabled?: boolean;
};

const cardClass = "min-h-28 rounded-xl border border-line bg-surface p-4 transition hover:border-accent";

export function BridgeDashboardCard({ title, description, to, onClick, disabled = false }: BridgeDashboardCardProps) {
  if (to) {
    return (
      <Link to={to as any} className={cardClass}>
        <strong>{title}</strong>
        <p className="mt-1 text-sm text-muted">{description}</p>
      </Link>
    );
  }

  if (disabled) {
    return (
      <article aria-disabled="true" className={`${cardClass} border-dashed opacity-75`}>
        <strong>{title}</strong>
        <p className="mt-1 text-sm text-muted">{description}</p>
      </article>
    );
  }

  return (
    <button type="button" onClick={onClick} className={`${cardClass} text-left`}>
      <strong>{title}</strong>
      <p className="mt-1 text-sm text-muted">{description}</p>
    </button>
  );
}
