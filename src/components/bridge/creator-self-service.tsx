import { Link } from "@tanstack/react-router";

type CreatorSelfServiceProps = {
  onOpenLibrary: () => void;
  onOpenSubmissions: () => void;
  onOpenDit?: () => void;
  studio?: boolean;
};

function EntryCard({
  title,
  description,
  to,
}: {
  title: string;
  description: string;
  to: "/submit-film" | "/submit-concept" | "/services";
}) {
  return (
    <Link
      to={to}
      className="group flex min-h-36 flex-col justify-between rounded-2xl border border-line bg-surface p-5 transition hover:border-accent hover:bg-elevated focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      <span>
        <span className="block font-display text-base font-semibold">{title}</span>
        <span className="mt-2 block text-sm leading-6 text-muted">{description}</span>
      </span>
      <span className="mt-4 text-sm font-semibold text-accent">Open workspace →</span>
    </Link>
  );
}

function UnavailableCard({
  title,
  description,
  status = "Coming soon",
}: {
  title: string;
  description: string;
  status?: string;
}) {
  return (
    <div className="flex min-h-36 flex-col justify-between rounded-2xl border border-dashed border-line bg-surface/60 p-5">
      <span>
        <span className="block font-display text-base font-semibold">{title}</span>
        <span className="mt-2 block text-sm leading-6 text-muted">{description}</span>
      </span>
      <span className="mt-4 inline-flex w-fit rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted">
        {status}
      </span>
    </div>
  );
}

export function CreatorSelfService({
  onOpenLibrary,
  onOpenSubmissions,
  onOpenDit,
  studio = false,
}: CreatorSelfServiceProps) {
  return (
    <div className="space-y-7">
      <section aria-labelledby="self-service-entry">
        <div className="mb-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-accent">Self-Service</p>
          <h2 id="self-service-entry" className="mt-1 font-display text-xl font-semibold">
            What do you want to do?
          </h2>
          <p className="mt-1 text-sm text-muted">
            Choose a task to open its workspace. You can manage available work without waiting for Bridge staff.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <EntryCard
            title="Submit Finished Film"
            description="Submit film details, master and artwork through the existing submission workflow. Submission is free."
            to="/submit-film"
          />
          <EntryCard
            title="Story & Script"
            description="Submit a story or script. The submission fee remains ₹999."
            to="/submit-concept"
          />
          <UnavailableCard
            title="Film Distribution"
            description="Territory selection, licensing enquiries, buyer access and deal tracking are not yet connected as one self-service workflow."
            status="Not available yet"
          />
          <EntryCard
            title="Film Production Services"
            description="Explore equipment, DIT, post-production, QC and delivery services. Request a quotation before any payment."
            to="/services"
          />
          <UnavailableCard
            title="Cloud Storage"
            description="Storage Manager, Primary Vault, Recovery Vault, proxy storage and usage controls are not yet available as a verified self-service module."
          />
          <UnavailableCard
            title="Release on Crayons Loop"
            description="Delivery package, subtitle, artwork and playback-readiness tracking are not yet exposed as a complete owner workflow. Release remains independently gated."
            status="Not available yet"
          />
        </div>
      </section>

      <section aria-labelledby="self-service-workspace">
        <div className="mb-3">
          <h2 id="self-service-workspace" className="font-display text-lg font-semibold">
            Your workspace
          </h2>
          <p className="mt-1 text-sm text-muted">One place to return to your work and account.</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          <button type="button" onClick={onOpenLibrary} className="rounded-xl border border-line bg-surface p-4 text-left transition hover:border-accent">
            <span className="block text-sm font-semibold">My Library</span>
            <span className="mt-1 block text-xs text-muted">Your titles and submissions</span>
          </button>
          <button type="button" onClick={onOpenSubmissions} className="rounded-xl border border-line bg-surface p-4 text-left transition hover:border-accent">
            <span className="block text-sm font-semibold">My Submissions</span>
            <span className="mt-1 block text-xs text-muted">Finished films and stories</span>
          </button>
          {studio && onOpenDit ? (
            <button type="button" onClick={onOpenDit} className="rounded-xl border border-line bg-surface p-4 text-left transition hover:border-accent">
              <span className="block text-sm font-semibold">DIT Agent</span>
              <span className="mt-1 block text-xs text-muted">Open existing Studio ingest and verification tools</span>
            </button>
          ) : null}
          <UnavailableCard
            title="My Orders"
            description="A consolidated quotation, order, payment and invoice history is not yet available."
            status="Coming soon"
          />
          <Link to="/deliveries" className="rounded-xl border border-line bg-surface p-4 transition hover:border-accent">
            <span className="block text-sm font-semibold">My Deliveries</span>
            <span className="mt-1 block text-xs text-muted">Open existing delivery tracking →</span>
          </Link>
          <UnavailableCard
            title="Billing & Invoices"
            description="A unified receipt, invoice, payment and refund history is not yet available."
            status="Coming soon"
          />
          <Link to="/account" className="rounded-xl border border-line bg-surface p-4 transition hover:border-accent">
            <span className="block text-sm font-semibold">Account & Organisation</span>
            <span className="mt-1 block text-xs text-muted">Profile and organisation details →</span>
          </Link>
        </div>
        <p className="mt-3 text-xs text-muted">
          Notifications remain available from the notification bell. Only persisted workflow updates are shown as completed.
        </p>
      </section>
    </div>
  );
}
