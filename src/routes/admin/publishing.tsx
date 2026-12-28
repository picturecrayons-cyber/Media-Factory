import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { DeskHeader } from "@/components/bridge/ia-clarity";
import { ReleasePreflight, useProductionFilms } from "@/components/bridge/admin-desks";
export const Route = createFileRoute("/admin/publishing")({ component: Page });
function Page() {
  return <RequireBridge allow="super_admin">{(actor) => (
    <BridgeShell actor={actor} title="Publishing">
      <DeskHeader desk="Publishing" purpose="Publish to Loop only when rights, legal and QC gates all pass." whoNext="super_admin" />
      <PublishingBody />
    </BridgeShell>)}</RequireBridge>;
}

function PublishingBody() {
  const { titles, publications, requests, publicationsQ } = useProductionFilms({ live: true });
  // Fail closed: Publish is unavailable until the authoritative
  // publication-readiness query has loaded successfully.
  // A background refetch also counts as unknown: cached readiness may
  // be stale (e.g. another admin just published), so Publish stays
  // unavailable until the refetch settles.
  const publicationQueryState = publicationsQ.isPending || publicationsQ.isFetching ? "loading" : publicationsQ.isError ? "error" : "ready";
  const lastChecked = publicationsQ.dataUpdatedAt
    ? new Date(publicationsQ.dataUpdatedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : "Waiting for first check";
  return (
    <>
      <p role="status" aria-live="polite" className="mb-3 text-xs text-muted">
        Live gate verification · refreshes every 10 seconds while this page is open · last checked {lastChecked}
      </p>
    <ReleasePreflight
      titles={titles}
      publications={publications}
      requests={requests}
      publicationQueryState={publicationQueryState}
      onRetryPublicationStatus={() => void publicationsQ.refetch()}
    />
    </>
  );
}
