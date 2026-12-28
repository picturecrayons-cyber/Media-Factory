import { createFileRoute } from "@tanstack/react-router";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { DeskHeader } from "@/components/bridge/ia-clarity";
import { ReleasePreflight, useProductionFilms } from "@/components/bridge/admin-desks";
export const Route = createFileRoute("/admin/publishing")({ component: Page });
function Page() {
  return <RequireBridge allow="super_admin">{(actor) => (
    <BridgeShell actor={actor} title="Publishing">
      <DeskHeader desk="Publishing" purpose="One tap per film: Review & Publish. Your tap is the approval — no separate approval step." whoNext="super_admin" />
      <PublishingBody />
    </BridgeShell>)}</RequireBridge>;
}

function PublishingBody() {
  const { titles, publications, requests, owners, publicationsQ } = useProductionFilms();
  // Fail closed: Publish is unavailable until the authoritative
  // publication-readiness query has loaded successfully.
  // A background refetch also counts as unknown: cached readiness may
  // be stale (e.g. another admin just published), so Publish stays
  // unavailable until the refetch settles.
  const publicationQueryState = publicationsQ.isPending || publicationsQ.isFetching ? "loading" : publicationsQ.isError ? "error" : "ready";
  return (
    <ReleasePreflight
      titles={titles}
      publications={publications}
      requests={requests}
      owners={owners}
      publicationQueryState={publicationQueryState}
      onRetryPublicationStatus={() => void publicationsQ.refetch()}
    />
  );
}
