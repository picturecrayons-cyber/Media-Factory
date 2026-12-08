import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { RequireBridge } from "@/components/bridge/gate";
import { BridgeShell } from "@/components/bridge/shell";
import { TitlePosterGallery } from "@/components/bridge/title-desk";
import { Button } from "@/components/ui/button";
import { inviteInternalRole, listAdminProfiles, updateInternalRole } from "@/lib/bridge/profiles";
import { listAuditLogs, listTitles } from "@/lib/bridge/titles";
import {
  authorizeLoopPublication,
  listLoopPublicationReadiness,
  suspendLoopPublication,
  revokeLoopPublication,
  extendDistributionWindow,
  type ExploitationModel,
} from "@/lib/bridge/loop-publication";
import { INTERNAL_ROLES } from "@/lib/bridge/types";
import { hasPermission } from "@/lib/bridge/rbac";
import { listStudioMembers, updateStudioMembership, type StudioMember } from "@/lib/bridge/studio-members";
import { createFounderDeal, listFounderDeals, updateFounderDealStatus } from "@/lib/bridge/deals";
import { listFounderBuyerProspects, updateFounderBuyerProspect } from "@/lib/bridge/marketplace-admin";
import { listPendingStoryConcepts, updateStoryConceptCuration } from "@/lib/bridge/story-concept-api";
import { configureServiceRate, configureTaxRate, configureSettlementRule, listFinanceConfiguration } from "@/lib/bridge/commercial-admin";

export const Route = createFileRoute("/internal")({ component: Internal });

function Internal() {
  return (
    <RequireBridge allow="internal">
      {(actor) => (
        <BridgeShell actor={actor} title="Distribution & Operations Desk">
          <p className="mb-6 text-xs text-muted">
            {actor.internalRole?.replaceAll("_", " ")} · {actor.email}
          </p>
          <InternalBody
            canInvite={hasPermission(actor, "users.invite_internal")}
            canPublish={hasPermission(actor, "loop.publish")}
            canRevoke={hasPermission(actor, "loop.revoke")}
            canManageStudios={hasPermission(actor, "studios.manage")}
            canReadUsers={hasPermission(actor, "users.read")}
            canManageUsers={actor.internalRole === "super_admin" && hasPermission(actor, "users.manage")}
            canReadDeals={hasPermission(actor, "deals.read")}
            canManageDeals={actor.internalRole === "super_admin" && hasPermission(actor, "deals.manage")}
            canReadMarketplace={hasPermission(actor, "marketplace.read")}
            canManageMarketplace={actor.internalRole === "super_admin" && hasPermission(actor, "marketplace.manage")}
            canReadStoryConcepts={hasPermission(actor, "submissions.read") || hasPermission(actor, "title.rights_review")}
            canManageStoryConcepts={hasPermission(actor, "submissions.manage") || hasPermission(actor, "title.rights_review")}
            canReadFinance={hasPermission(actor, "finance.read")}
            canManageFinance={actor.internalRole === "super_admin" && hasPermission(actor, "finance.manage")}
          />
        </BridgeShell>
      )}
    </RequireBridge>
  );
}

function InternalBody({
  canInvite,
  canPublish,
  canRevoke,
  canManageStudios,
  canReadUsers,
  canManageUsers,
  canReadDeals,
  canManageDeals,
  canReadMarketplace,
  canManageMarketplace,
  canReadStoryConcepts,
  canManageStoryConcepts,
  canReadFinance,
  canManageFinance,
}: {
  canInvite: boolean;
  canPublish: boolean;
  canRevoke: boolean;
  canManageStudios: boolean;
  canReadUsers: boolean;
  canManageUsers: boolean;
  canReadDeals: boolean;
  canManageDeals: boolean;
  canReadMarketplace: boolean;
  canManageMarketplace: boolean;
  canReadStoryConcepts: boolean;
  canManageStoryConcepts: boolean;
  canReadFinance: boolean;
  canManageFinance: boolean;
}) {
  const titlesQ = useQuery({ queryKey: ["bridge-titles"], queryFn: () => listTitles() });
  const logsQ = useQuery({ queryKey: ["bridge-audit"], queryFn: () => listAuditLogs() });
  const titles = titlesQ.data?.titles ?? [];
  return (
    <div className="grid gap-12">
      {/* 1. Master Distribution Desk */}
      <DistributionDesk canPublish={canPublish} canRevoke={canRevoke} />

      {/* 2. Team Invitation Module */}
      {canInvite ? <InviteForm /> : null}
      {canReadUsers ? <UserGovernanceDesk canManageRoles={canManageUsers} /> : null}
      {canManageStudios ? <StudioManagementDesk /> : null}
      {canReadDeals ? <DealManagementDesk canManage={canManageDeals} titles={titles} /> : null}
      {canReadMarketplace ? <MarketplaceDesk canManage={canManageMarketplace} /> : null}
      {canReadStoryConcepts ? <StoryConceptDesk canManage={canManageStoryConcepts} /> : null}
      {canReadFinance ? <FinanceDesk canManage={canManageFinance} /> : null}

      {/* 3. Catalog Queue */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-2xl font-semibold text-fg">Catalog Titles</h2>
            <p className="text-xs text-muted">Master titles currently recorded in Crayons Bridge</p>
          </div>
          <span className="text-xs font-mono text-muted">
            {titles.length} title{titles.length === 1 ? "" : "s"}
          </span>
        </div>

        {titlesQ.isError ? <p role="alert" className="text-sm text-accent">Production catalog unavailable.</p> : titlesQ.isPending ? <p className="text-sm text-muted">Loading Production titles…</p> : <TitlePosterGallery titles={titles} />}
      </section>

      {/* 4. Immutable Audit Trail */}
      <section className="space-y-4">
        <div>
          <h2 className="font-display text-2xl font-semibold text-fg">Audit Ledger</h2>
          <p className="text-xs text-muted">Cryptographically auditable operational decisions</p>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4">
          <ul className="max-h-80 overflow-y-auto space-y-2 font-mono text-xs text-muted">
            {(logsQ.data?.logs ?? []).map((l) => (
              <li
                key={l.id}
                className="rounded-lg border border-line/60 bg-elevated/40 px-3 py-2 flex flex-wrap items-center justify-between gap-2"
              >
                <span>
                  {l.createdAt} · <strong>{l.action}</strong>
                </span>
                <span className="text-faint">
                  {l.entityType}:{l.entityId}
                </span>
              </li>
            ))}
          </ul>
          {logsQ.isError ? <p role="alert" className="mt-3 text-sm text-accent">Audit ledger unavailable.</p> : null}
        </div>
      </section>
    </div>
  );
}

const DISTRIBUTION_TABS = [
  "Ready for Distribution",
  "Destinations",
  "Authorizations",
  "Deliveries",
  "Live",
  "Suspended",
  "Expired",
  "Failed",
] as const;

type DistTab = (typeof DISTRIBUTION_TABS)[number];

function DistributionDesk({ canPublish, canRevoke }: { canPublish: boolean; canRevoke: boolean }) {
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState<DistTab>("Ready for Distribution");

  const q = useQuery({
    queryKey: ["loop-publication-readiness"],
    queryFn: () => listLoopPublicationReadiness(),
  });

  // Authorization Form State
  const [selectedTitleId, setSelectedTitleId] = useState<string>("");
  const [territories, setTerritories] = useState("WORLDWIDE");
  const [languages, setLanguages] = useState("Malayalam");
  const [model] = useState<ExploitationModel>("TVOD");
  const [windowStart, setWindowStart] = useState("");
  const [windowEnd, setWindowEnd] = useState("");
  const [rightsOwnerShare, setRightsOwnerShare] = useState<string>("80");
  const [distributorShare, setDistributorShare] = useState<string>("20");
  const [extendTitleId, setExtendTitleId] = useState<string | null>(null);
  const [newExtendEnd, setNewExtendEnd] = useState<string>("");

  const publishMut = useMutation({
    mutationFn: (bridgeTitleId: string) =>
      authorizeLoopPublication({
        data: {
          bridgeTitleId,
          destination: "CRAYONS_LOOP",
          territories: territories
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean),
          languages: languages
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean),
          exploitationModels: [model],
          accessTier: "TVOD",
          windowStart: windowStart ? new Date(windowStart).toISOString() : null,
          windowEnd: windowEnd ? new Date(windowEnd).toISOString() : null,
          commercialTerms: {
            rightsOwnerSharePct: Number(rightsOwnerShare) || 0,
            distributorSharePct: Number(distributorShare) || 0,
          },
        },
      }),
    onSuccess: () => {
      toast.success("Title authorized and published to Crayons Loop");
      setSelectedTitleId("");
      void qc.invalidateQueries({ queryKey: ["loop-publication-readiness"] });
      void qc.invalidateQueries({ queryKey: ["bridge-audit"] });
    },
    onError: (err) =>
      toast.error(err instanceof Error ? err.message : "Distribution authorization failed"),
  });

  const suspendMut = useMutation({
    mutationFn: (bridgeTitleId: string) =>
      suspendLoopPublication({ data: { bridgeTitleId, reason: "Operator suspension" } }),
    onSuccess: () => {
      toast.success("Publication suspended");
      void qc.invalidateQueries({ queryKey: ["loop-publication-readiness"] });
      void qc.invalidateQueries({ queryKey: ["bridge-audit"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Suspension failed"),
  });

  const revokeMut = useMutation({
    mutationFn: (bridgeTitleId: string) => revokeLoopPublication({ data: { bridgeTitleId } }),
    onSuccess: () => {
      toast.success("Distribution authorization revoked");
      void qc.invalidateQueries({ queryKey: ["loop-publication-readiness"] });
      void qc.invalidateQueries({ queryKey: ["bridge-audit"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Revocation failed"),
  });

  const extendMut = useMutation({
    mutationFn: ({
      bridgeTitleId,
      newWindowEnd,
    }: {
      bridgeTitleId: string;
      newWindowEnd: string;
    }) =>
      extendDistributionWindow({
        data: { bridgeTitleId, newWindowEnd: new Date(newWindowEnd).toISOString() },
      }),
    onSuccess: () => {
      toast.success("Distribution window extended");
      setExtendTitleId(null);
      void qc.invalidateQueries({ queryKey: ["loop-publication-readiness"] });
      void qc.invalidateQueries({ queryKey: ["bridge-audit"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Window extension failed"),
  });

  const allTitles = q.data?.titles ?? [];
  if (q.isPending) return <p>Loading distribution readiness…</p>;
  if (q.isError)
    return <p role="alert">Distribution readiness is unavailable. Refresh to retry.</p>;

  // Filter based on active tab
  const filteredTitles = allTitles.filter((t) => {
    const pubStatus = t.publication?.authorizationStatus?.toLowerCase();
    switch (activeTab) {
      case "Ready for Distribution":
        return t.ready && (!t.publication || pubStatus === "pending" || pubStatus === "draft");
      case "Destinations":
        return true; // shows destination overview
      case "Authorizations":
        return Boolean(t.publication);
      case "Deliveries":
        return Boolean(t.publication && t.hasMaster);
      case "Live":
        return pubStatus === "live" || pubStatus === "authorized";
      case "Suspended":
        return pubStatus === "suspended";
      case "Expired":
        return pubStatus === "expired";
      case "Failed":
        return pubStatus === "failed";
      default:
        return true;
    }
  });

  return (
    <section className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-accent">
            Master Control Plane
          </p>
          <h2 className="font-display text-3xl font-semibold tracking-tight text-fg">
            Distribution Desk
          </h2>
          <p className="mt-1 text-xs text-muted">
            Bridge authorizes master titles for consumer destinations and external distribution
            licenses.
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 overflow-x-auto border-b border-line pb-2.5 text-xs font-medium">
        {DISTRIBUTION_TABS.map((tab) => {
          const isActive = activeTab === tab;
          return (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={`rounded-full px-3.5 py-1.5 transition-colors whitespace-nowrap ${
                isActive
                  ? "bg-fg text-bg font-semibold"
                  : "bg-surface text-muted border border-line hover:text-fg hover:border-line-strong"
              }`}
            >
              {tab}
            </button>
          );
        })}
      </div>

      {/* Destination tab summary */}
      {activeTab === "Destinations" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-2xl border border-line bg-surface p-6 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-display text-lg font-semibold text-fg">Crayons Loop</span>
              <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-400">
                ACTIVE DESTINATION
              </span>
            </div>
            <p className="text-xs text-muted leading-relaxed">
              Consumer streaming OTT destination. Receives authorized titles via Bridge control
              plane.
            </p>
            <div className="text-xs text-muted space-y-1">
              <div>
                Destination URL: <strong className="text-fg">https://crayonsloop.in/</strong>
              </div>
              <div>
                Supported Model: <strong className="text-fg">TVOD rental only</strong>
              </div>
              <div>
                Active Authorized Titles:{" "}
                <strong className="text-fg">
                  {
                    allTitles.filter(
                      (t) =>
                        t.publication?.authorizationStatus?.toLowerCase() === "live" ||
                        t.publication?.authorizationStatus?.toLowerCase() === "authorized",
                    ).length
                  }
                </strong>
              </div>
            </div>
            <div className="pt-2">
              <a
                href="https://crayonsloop.in/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline"
              >
                <span>Open Crayons Loop Consumer OTT</span>
                <span>↗</span>
              </a>
            </div>
          </div>

          <div className="rounded-2xl border border-line/60 bg-surface/50 p-6 space-y-3 opacity-60">
            <div className="flex items-center justify-between">
              <span className="font-display text-lg font-semibold text-fg">
                External Buyers / Television
              </span>
              <span className="rounded-full bg-faint/20 px-2.5 py-0.5 text-[11px] font-semibold text-muted">
                PLANNED
              </span>
            </div>
            <p className="text-xs text-muted leading-relaxed">
              Secondary OTT and broadcast partner delivery desks will activate as commercial
              contracts are executed.
            </p>
          </div>
        </div>
      ) : null}

      {/* Authorization form modal/drawer if title selected */}
      {selectedTitleId ? (
        <div className="rounded-2xl border border-accent/30 bg-surface p-6 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-lg font-semibold text-fg">
              Authorize Distribution: {allTitles.find((t) => t.id === selectedTitleId)?.name}
            </h3>
            <button
              type="button"
              onClick={() => setSelectedTitleId("")}
              className="text-xs text-muted hover:text-fg"
            >
              Cancel
            </button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <label className="block space-y-1">
              <span className="font-semibold text-muted">Territories (comma-separated)</span>
              <input
                value={territories}
                onChange={(e) => setTerritories(e.target.value)}
                className="h-9 w-full rounded-xl border border-line bg-elevated px-3 text-fg focus:outline-none"
                placeholder="IN, AE, US"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-muted">Languages</span>
              <input
                value={languages}
                onChange={(e) => setLanguages(e.target.value)}
                className="h-9 w-full rounded-xl border border-line bg-elevated px-3 text-fg focus:outline-none"
                placeholder="Malayalam, Tamil"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-muted">Window Start</span>
              <input
                type="datetime-local"
                value={windowStart}
                onChange={(e) => setWindowStart(e.target.value)}
                className="h-9 w-full rounded-xl border border-line bg-elevated px-3 text-fg focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-muted">Window End</span>
              <input
                type="datetime-local"
                value={windowEnd}
                onChange={(e) => setWindowEnd(e.target.value)}
                className="h-9 w-full rounded-xl border border-line bg-elevated px-3 text-fg focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-muted">Rights-Owner Share (%)</span>
              <input
                type="number"
                min="0"
                max="100"
                value={rightsOwnerShare}
                onChange={(e) => setRightsOwnerShare(e.target.value)}
                className="h-9 w-full rounded-xl border border-line bg-elevated px-3 text-fg focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-muted">Distributor Share (%)</span>
              <input
                type="number"
                min="0"
                max="100"
                value={distributorShare}
                onChange={(e) => setDistributorShare(e.target.value)}
                className="h-9 w-full rounded-xl border border-line bg-elevated px-3 text-fg focus:outline-none"
              />
            </label>
          </div>

          <div className="flex items-center gap-3 pt-2">
            <Button
              type="button"
              disabled={publishMut.isPending}
              onClick={() => publishMut.mutate(selectedTitleId)}
              className="rounded-full px-5 text-xs font-semibold"
            >
              {publishMut.isPending
                ? "Validating & Authorizing…"
                : "Authorize & Publish to Crayons Loop"}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setSelectedTitleId("")}
              className="rounded-full border-line text-xs"
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {/* Extend Window Dialog */}
      {extendTitleId ? (
        <div className="rounded-2xl border border-line bg-surface p-5 space-y-3">
          <h4 className="font-semibold text-sm text-fg">Extend Distribution Window</h4>
          <p className="text-xs text-muted">
            Specify the new window end date for distribution entitlement.
          </p>
          <div className="flex items-center gap-3">
            <input
              type="datetime-local"
              value={newExtendEnd}
              onChange={(e) => setNewExtendEnd(e.target.value)}
              className="h-9 rounded-xl border border-line bg-elevated px-3 text-xs text-fg focus:outline-none"
            />
            <Button
              type="button"
              disabled={!newExtendEnd || extendMut.isPending}
              onClick={() =>
                extendMut.mutate({ bridgeTitleId: extendTitleId, newWindowEnd: newExtendEnd })
              }
              className="rounded-full text-xs font-semibold px-4"
            >
              Save Extended Window
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setExtendTitleId(null)}
              className="rounded-full border-line text-xs"
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {/* Main List */}
      <div className="space-y-4">
        {filteredTitles.map((t) => {
          const pub = t.publication;
          const statusDisplay = pub?.authorizationStatus || (t.ready ? "READY" : "HOLD");
          return (
            <article
              key={t.id}
              className="rounded-2xl border border-line bg-surface p-5 space-y-4 shadow-xs"
            >
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2.5">
                    <h3 className="font-display text-lg font-semibold text-fg">{t.name}</h3>
                    <span className="text-xs font-mono text-muted">{t.language}</span>
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    Bridge Status: <strong className="text-fg">{t.bridgeStatus}</strong> · QC
                    Master:{" "}
                    <strong className={t.hasMaster ? "text-emerald-400" : "text-amber-400"}>
                      {t.hasMaster ? "VERIFIED" : "MISSING"}
                    </strong>{" "}
                    · Artwork:{" "}
                    <strong className={t.hasPoster ? "text-emerald-400" : "text-amber-400"}>
                      {t.hasPoster ? "READY" : "MISSING"}
                    </strong>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-wider ${
                      statusDisplay === "LIVE" || statusDisplay === "AUTHORIZED"
                        ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                        : statusDisplay === "SUSPENDED"
                          ? "bg-amber-500/10 text-amber-400 border border-amber-500/20"
                          : statusDisplay === "REVOKED" || statusDisplay === "EXPIRED"
                            ? "bg-red-500/10 text-red-400 border border-red-500/20"
                            : "bg-elevated text-muted border border-line"
                    }`}
                  >
                    {statusDisplay}
                  </span>
                </div>
              </div>

              {/* Blockers or Readiness feedback */}
              {t.blockers.length ? (
                <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-3 text-xs text-amber-400">
                  <strong>Requirements Pending:</strong> {t.blockers.join(" · ")}
                </div>
              ) : (
                <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3 text-xs text-emerald-400">
                  Technical and legal readiness satisfied. Cleared for distribution authorization.
                </div>
              )}

              {/* Distribution Details if exists */}
              {pub ? (
                <div className="grid gap-2 sm:grid-cols-4 rounded-xl border border-line bg-elevated/40 p-3 text-xs text-muted">
                  <div>
                    Destination: <strong className="text-fg">Crayons Loop</strong>
                  </div>
                  <div>
                    Territories: <strong className="text-fg">{pub.territories.join(", ")}</strong>
                  </div>
                  <div>
                    Models: <strong className="text-fg">{pub.exploitationModels.join(", ")}</strong>
                  </div>
                  <div>
                    Window:{" "}
                    <strong className="text-fg">
                      {pub.windowEnd
                        ? `until ${new Date(pub.windowEnd).toLocaleDateString()}`
                        : "Perpetual / Open"}
                    </strong>
                  </div>
                </div>
              ) : null}

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                {canPublish &&
                (!pub ||
                  pub.authorizationStatus === "SUSPENDED" ||
                  pub.authorizationStatus === "EXPIRED" ||
                  pub.authorizationStatus === "DRAFT") ? (
                  <Button
                    type="button"
                    disabled={!t.ready}
                    onClick={() => setSelectedTitleId(t.id)}
                    className="rounded-full text-xs font-semibold px-4 h-9"
                  >
                    {pub ? "Re-authorize & Distribute" : "Distribute to Crayons Loop"}
                  </Button>
                ) : null}

                {canRevoke &&
                pub &&
                (pub.authorizationStatus === "LIVE" || pub.authorizationStatus === "AUTHORIZED") ? (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={suspendMut.isPending}
                      onClick={() => suspendMut.mutate(t.id)}
                      className="rounded-full border-line text-xs font-semibold h-9 hover:border-amber-500/40 hover:text-amber-400"
                    >
                      Suspend
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={revokeMut.isPending}
                      onClick={() => revokeMut.mutate(t.id)}
                      className="rounded-full border-line text-xs font-semibold h-9 hover:border-red-500/40 hover:text-red-400"
                    >
                      Revoke Authorization
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setExtendTitleId(t.id);
                        setNewExtendEnd(
                          pub.windowEnd ? new Date(pub.windowEnd).toISOString().slice(0, 16) : "",
                        );
                      }}
                      className="rounded-full border-line text-xs font-semibold h-9"
                    >
                      Extend Window
                    </Button>
                  </>
                ) : null}

                {pub?.published ? (
                  <a
                    href="https://crayonsloop.in/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-full border border-line bg-elevated px-3.5 py-1.5 text-xs font-semibold text-muted hover:text-accent transition-colors"
                  >
                    <span>View on Crayons Loop</span>
                    <span>↗</span>
                  </a>
                ) : null}

                <Link
                  to="/title/$id"
                  params={{ id: t.id }}
                  className="rounded-full border border-line px-3.5 py-1.5 text-xs font-medium text-muted hover:text-fg hover:border-line-strong transition-colors"
                >
                  Open Title Workspace →
                </Link>
              </div>
            </article>
          );
        })}

        {!filteredTitles.length ? (
          <div className="rounded-2xl border border-line bg-surface p-8 text-center text-sm text-muted">
            No records in the <strong>{activeTab}</strong> queue.
          </div>
        ) : null}
      </div>
    </section>
  );
}






function FinanceDesk({ canManage }: { canManage: boolean }) {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["founder-finance-config"], queryFn: () => listFinanceConfiguration() });
  const rateMutation = useMutation({
    mutationFn: (data: { serviceCode: string; basePricePaise: number; minimumPricePaise: number; costBasisPaise: number; targetMarginPercent: number; sourceNote: string; activate: boolean }) => configureServiceRate({ data }),
    onSuccess: () => { toast.success("Service rate version saved"); void qc.invalidateQueries({ queryKey: ["founder-finance-config"] }); void qc.invalidateQueries({ queryKey: ["bridge-audit"] }); },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Service rate update failed"),
  });
  const taxMutation = useMutation({
    mutationFn: (data: { ratePercent: number; activate: boolean }) => configureTaxRate({ data }),
    onSuccess: () => { toast.success("Tax rate version saved"); void qc.invalidateQueries({ queryKey: ["founder-finance-config"] }); void qc.invalidateQueries({ queryKey: ["bridge-audit"] }); },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Tax rate update failed"),
  });
  const settlementMutation = useMutation({
    mutationFn: (data: { titleId: string | null; beneficiaryType: "CREATOR" | "RIGHTS_HOLDER" | "INVESTOR" | "DISTRIBUTOR" | "PARTNER" | "BRIDGE"; basis: "REVENUE" | "NET_AFTER_TAX" | "NET_AFTER_COSTS"; percentageBps: number | null; fixedAmountPaise: number | null; activate: boolean }) => configureSettlementRule({ data }),
    onSuccess: () => { toast.success("Settlement rule version saved"); void qc.invalidateQueries({ queryKey: ["founder-finance-config"] }); void qc.invalidateQueries({ queryKey: ["bridge-audit"] }); },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Settlement rule update failed"),
  });
  const [serviceCode, setServiceCode] = useState("");
  const [basePrice, setBasePrice] = useState("");
  const [minimumPrice, setMinimumPrice] = useState("0");
  const [costBasis, setCostBasis] = useState("0");
  const [margin, setMargin] = useState("0");
  const [sourceNote, setSourceNote] = useState("");
  const [activateRate, setActivateRate] = useState(false);
  const [taxRate, setTaxRate] = useState("");
  const [activateTax, setActivateTax] = useState(false);
  const [beneficiaryType, setBeneficiaryType] = useState<"CREATOR" | "RIGHTS_HOLDER" | "INVESTOR" | "DISTRIBUTOR" | "PARTNER" | "BRIDGE">("CREATOR");
  const [basis, setBasis] = useState<"REVENUE" | "NET_AFTER_TAX" | "NET_AFTER_COSTS">("REVENUE");
  const [percentage, setPercentage] = useState("");
  const [fixedAmount, setFixedAmount] = useState("");
  const [settlementTitleId, setSettlementTitleId] = useState("");
  const [activateSettlement, setActivateSettlement] = useState(false);
  if (query.isPending) return <section><h2 className="font-display text-2xl font-semibold">Finance control</h2><p className="text-sm text-muted">Loading Production finance configuration…</p></section>;
  if (query.isError) return <section><h2 className="font-display text-2xl font-semibold">Finance control</h2><p role="alert" className="text-sm text-accent">Finance configuration unavailable.</p></section>;
  const config = query.data;
  return <section className="space-y-5">
    <div><h2 className="font-display text-2xl font-semibold">Finance control</h2><p className="text-xs text-muted">Versioned service pricing, tax and settlement rules. Each change is audited; activating a version closes the previous active version.</p></div>
    <div className="rounded-2xl border border-line bg-surface p-4 space-y-3">
      <h3 className="font-semibold">Service pricing</h3>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {config.services.map((service: any) => <div key={service.code} className="rounded-lg border border-line p-3 text-sm"><div className="font-medium">{service.name}</div><div className="text-xs text-muted">{service.code} · {service.category}</div><div className="mt-1">{service.rate_active ? "Active v" + service.version + ": ₹" + (Number(service.base_price_paise ?? 0)/100).toLocaleString("en-IN") : "No active rate"}</div></div>)}
      </div>
      {canManage ? <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <select aria-label="Service code" className="rounded border border-line bg-surface px-2 py-2" value={serviceCode} onChange={(event) => setServiceCode(event.target.value)}><option value="">Select service</option>{config.services.filter((service: any) => service.active).map((service: any) => <option key={service.code} value={service.code}>{service.name}</option>)}</select>
        <input aria-label="Base price rupees" type="number" min="0" step="0.01" value={basePrice} onChange={(event) => setBasePrice(event.target.value)} className="rounded border border-line bg-surface px-2 py-2" placeholder="Base price ₹" />
        <input aria-label="Minimum price rupees" type="number" min="0" step="0.01" value={minimumPrice} onChange={(event) => setMinimumPrice(event.target.value)} className="rounded border border-line bg-surface px-2 py-2" placeholder="Minimum ₹" />
        <input aria-label="Cost basis rupees" type="number" min="0" step="0.01" value={costBasis} onChange={(event) => setCostBasis(event.target.value)} className="rounded border border-line bg-surface px-2 py-2" placeholder="Cost basis ₹" />
        <input aria-label="Target margin percent" type="number" min="0" max="100" step="0.01" value={margin} onChange={(event) => setMargin(event.target.value)} className="rounded border border-line bg-surface px-2 py-2" placeholder="Target margin %" />
        <input aria-label="Pricing source note" value={sourceNote} onChange={(event) => setSourceNote(event.target.value)} className="rounded border border-line bg-surface px-2 py-2 sm:col-span-2" placeholder="Pricing source / rationale" />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={activateRate} onChange={(event) => setActivateRate(event.target.checked)} /> Activate new version</label>
        <Button size="sm" disabled={!serviceCode || !basePrice || !sourceNote.trim() || rateMutation.isPending} onClick={() => rateMutation.mutate({ serviceCode, basePricePaise: Math.round(Number(basePrice)*100), minimumPricePaise: Math.round(Number(minimumPrice)*100), costBasisPaise: Math.round(Number(costBasis)*100), targetMarginPercent: Number(margin), sourceNote, activate: activateRate })}>Save service rate</Button>
      </div> : <p className="text-xs text-muted">Read-only finance access.</p>}
    </div>
    {canManage ? <div className="grid gap-3 md:grid-cols-2">
      <div className="rounded-2xl border border-line bg-surface p-4 space-y-3"><h3 className="font-semibold">GST / tax rate</h3><input aria-label="Tax rate percent" type="number" min="0" max="100" step="0.01" value={taxRate} onChange={(event) => setTaxRate(event.target.value)} className="w-full rounded border border-line bg-surface px-2 py-2" placeholder="Tax rate %" /><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={activateTax} onChange={(event) => setActivateTax(event.target.checked)} /> Activate new tax rate</label><Button size="sm" disabled={!taxRate || taxMutation.isPending} onClick={() => taxMutation.mutate({ ratePercent: Number(taxRate), activate: activateTax })}>Save tax rate</Button><div className="text-xs text-muted">{config.taxes.map((tax: any) => tax.currency + " " + tax.rate_percent + "% · " + (tax.active ? "ACTIVE" : "INACTIVE")).join(" | ")}</div></div>
      <div className="rounded-2xl border border-line bg-surface p-4 space-y-3"><h3 className="font-semibold">Settlement rule</h3><div className="grid grid-cols-2 gap-2"><select aria-label="Beneficiary type" className="rounded border border-line bg-surface px-2 py-2" value={beneficiaryType} onChange={(event) => setBeneficiaryType(event.target.value as typeof beneficiaryType)}>{["CREATOR","RIGHTS_HOLDER","INVESTOR","DISTRIBUTOR","PARTNER","BRIDGE"].map((v) => <option key={v}>{v}</option>)}</select><select aria-label="Settlement basis" className="rounded border border-line bg-surface px-2 py-2" value={basis} onChange={(event) => setBasis(event.target.value as typeof basis)}>{["REVENUE","NET_AFTER_TAX","NET_AFTER_COSTS"].map((v) => <option key={v}>{v}</option>)}</select></div><input aria-label="Title ID optional" value={settlementTitleId} onChange={(event) => setSettlementTitleId(event.target.value)} className="w-full rounded border border-line bg-surface px-2 py-2" placeholder="Title ID (blank = global rule)" /><div className="grid grid-cols-2 gap-2"><input aria-label="Beneficiary percentage" type="number" min="0" max="100" step="0.01" value={percentage} onChange={(event) => setPercentage(event.target.value)} className="rounded border border-line bg-surface px-2 py-2" placeholder="Share %" /><input aria-label="Fixed amount rupees" type="number" min="0" step="0.01" value={fixedAmount} onChange={(event) => setFixedAmount(event.target.value)} className="rounded border border-line bg-surface px-2 py-2" placeholder="Fixed ₹" /></div><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={activateSettlement} onChange={(event) => setActivateSettlement(event.target.checked)} /> Activate new version</label><Button size="sm" disabled={(!percentage && !fixedAmount) || settlementMutation.isPending} onClick={() => settlementMutation.mutate({ titleId: settlementTitleId.trim() || null, beneficiaryType, basis, percentageBps: percentage ? Math.round(Number(percentage)*100) : null, fixedAmountPaise: fixedAmount ? Math.round(Number(fixedAmount)*100) : null, activate: activateSettlement })}>Save settlement rule</Button></div>
    </div> : null}
    <div className="rounded-2xl border border-line bg-surface p-4"><h3 className="font-semibold">Active settlement rules</h3><ul className="mt-2 space-y-1 text-xs text-muted">{config.settlementRules.filter((rule: any) => rule.active).map((rule: any) => <li key={rule.id}>{rule.title_id ?? "GLOBAL"} · {rule.beneficiary_type} · {rule.basis} · {rule.percentage_bps != null ? Number(rule.percentage_bps)/100 + "%" : "₹" + (Number(rule.fixed_amount_paise)/100).toLocaleString("en-IN")}</li>)}</ul></div>
  </section>;
}

function StoryConceptDesk({ canManage }: { canManage: boolean }) {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["founder-story-concepts"], queryFn: () => listPendingStoryConcepts() });
  const mutation = useMutation({
    mutationFn: (data: { id: string; status: "PENDING" | "UNDER_REVIEW" | "APPROVED" | "REJECTED" | "INTRODUCED_TO_BUYERS"; adminNotes: string }) => updateStoryConceptCuration({ data }),
    onSuccess: () => { toast.success("Story / Concept decision recorded"); void qc.invalidateQueries({ queryKey: ["founder-story-concepts"] }); void qc.invalidateQueries({ queryKey: ["bridge-audit"] }); },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Curation update failed"),
  });
  if (query.isPending) return <section><h2 className="font-display text-2xl font-semibold">Story & Concept Sales</h2><p className="text-sm text-muted">Loading Production submissions…</p></section>;
  if (query.isError) return <section><h2 className="font-display text-2xl font-semibold">Story & Concept Sales</h2><p role="alert" className="text-sm text-accent">Story / Concept submissions unavailable.</p></section>;
  const concepts = query.data?.concepts ?? [];
  return <section className="space-y-4">
    <div><h2 className="font-display text-2xl font-semibold">Story & Concept Sales</h2><p className="text-xs text-muted">Curation decisions require a written note and are recorded in the audit ledger.</p></div>
    <div className="space-y-3">
      {concepts.map((concept: any) => <StoryConceptRow key={concept.id} concept={concept} canManage={canManage} busy={mutation.isPending} onSave={(status, adminNotes) => mutation.mutate({ id: concept.id, status, adminNotes })} />)}
      {!concepts.length ? <p className="rounded-xl border border-line p-4 text-sm text-muted">No Story / Concept submissions returned from Production.</p> : null}
    </div>
  </section>;
}

function StoryConceptRow({ concept, canManage, busy, onSave }: {
  concept: any;
  canManage: boolean;
  busy: boolean;
  onSave: (status: "PENDING" | "UNDER_REVIEW" | "APPROVED" | "REJECTED" | "INTRODUCED_TO_BUYERS", note: string) => void;
}) {
  const options: Record<string, string[]> = {
    PENDING: ["UNDER_REVIEW", "APPROVED", "REJECTED"],
    UNDER_REVIEW: ["APPROVED", "REJECTED", "PENDING"],
    APPROVED: ["INTRODUCED_TO_BUYERS", "UNDER_REVIEW"],
    REJECTED: ["UNDER_REVIEW", "PENDING"],
    INTRODUCED_TO_BUYERS: [],
  };
  const [status, setStatus] = useState("");
  const [note, setNote] = useState(concept.admin_notes ?? "");
  const allowed = options[concept.curation_status] ?? [];
  return <article className="rounded-2xl border border-line bg-surface p-4 space-y-3">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs text-muted">{concept.titleName} · {concept.curation_status}</p><h3 className="font-semibold">{concept.logline ?? "Untitled concept"}</h3></div><span className="text-xs text-muted">{new Date(concept.created_at).toLocaleDateString("en-IN")}</span></div>
    {concept.synopsis ? <p className="whitespace-pre-wrap text-sm text-muted">{concept.synopsis}</p> : null}
    <div className="flex flex-wrap gap-3 text-xs">{concept.treatment_url ? <a className="text-accent underline" href={concept.treatment_url} target="_blank" rel="noreferrer">Treatment document</a> : null}{concept.screenplay_url ? <a className="text-accent underline" href={concept.screenplay_url} target="_blank" rel="noreferrer">Screenplay</a> : null}</div>
    {canManage && allowed.length ? <div className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]"><select aria-label="Curation status" className="rounded border border-line bg-surface px-2 py-2" value={status} onChange={(event) => setStatus(event.target.value)}><option value="">Select decision</option>{allowed.map((value) => <option key={value} value={value}>{value}</option>)}</select><input aria-label="Curation decision note" value={note} onChange={(event) => setNote(event.target.value)} minLength={8} maxLength={2000} className="rounded border border-line bg-surface px-2 py-2" placeholder="Decision note (8+ chars)" /><Button size="sm" disabled={!status || note.trim().length < 8 || busy} onClick={() => onSave(status as "PENDING" | "UNDER_REVIEW" | "APPROVED" | "REJECTED" | "INTRODUCED_TO_BUYERS", note)}>Save decision</Button></div> : null}
    {!canManage ? <p className="text-xs text-muted">Read-only curation access.</p> : null}
  </article>;
}

function DealManagementDesk({ canManage, titles }: { canManage: boolean; titles: Array<{ id: string; name: string; status: string }> }) {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["founder-deals"], queryFn: () => listFounderDeals({ data: undefined }) });
  const buyersQuery = useQuery({ queryKey: ["founder-deal-buyers"], queryFn: () => listAdminProfiles({ data: { page: 1 } }), enabled: canManage });
  const [newDealTitleId, setNewDealTitleId] = useState("");
  const [newDealBuyerId, setNewDealBuyerId] = useState("");
  const [newDealTerritories, setNewDealTerritories] = useState("WORLDWIDE");
  const [newDealMediaRights, setNewDealMediaRights] = useState("SVOD, TVOD");
  const [newDealLanguages, setNewDealLanguages] = useState("Malayalam");
  const [newDealWindowStart, setNewDealWindowStart] = useState("");
  const [newDealWindowEnd, setNewDealWindowEnd] = useState("");
  const [newDealExclusive, setNewDealExclusive] = useState(false);
  const [newDealFee, setNewDealFee] = useState("");
  const [newDealTerms, setNewDealTerms] = useState("");
  const createMutation = useMutation({
    mutationFn: (data: { titleId: string; buyerId: string; territories: string[]; mediaRights: string[]; languages: string[]; windowStart: string; windowEnd: string; isExclusive: boolean; licenseFeeRupees: number; termsNote: string }) => createFounderDeal({ data }),
    onSuccess: () => { toast.success("Commercial deal created"); void qc.invalidateQueries({ queryKey: ["founder-deals"] }); void qc.invalidateQueries({ queryKey: ["bridge-founder-business-overview"] }); void qc.invalidateQueries({ queryKey: ["bridge-audit"] }); },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Deal creation failed"),
  });
  const mutation = useMutation({
    mutationFn: (data: { dealId: string; status: "IN_REVIEW" | "NEGOTIATING" | "TERMS_AGREED" | "PAYMENT_PENDING" | "REJECTED"; note: string }) => updateFounderDealStatus({ data }),
    onSuccess: () => { toast.success("Deal status updated"); void qc.invalidateQueries({ queryKey: ["founder-deals"] }); void qc.invalidateQueries({ queryKey: ["bridge-audit"] }); },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Deal update failed"),
  });
  if (query.isPending) return <section><h2 className="font-display text-2xl font-semibold">Licensing & deals</h2><p className="text-sm text-muted">Loading Production deals…</p></section>;
  if (query.isError) return <section><h2 className="font-display text-2xl font-semibold">Licensing & deals</h2><p role="alert" className="text-sm text-accent">Deal ledger unavailable.</p></section>;
  const deals = query.data?.deals ?? [];
  return <section className="space-y-4">
    <div><h2 className="font-display text-2xl font-semibold">Licensing & deals</h2><p className="text-xs text-muted">Paid and licensed states are controlled by verified payment and rights workflows, not manual status edits.</p></div>
    {canManage ? <form className="grid gap-3 rounded-2xl border border-line bg-surface p-4 md:grid-cols-2" onSubmit={(event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      createMutation.mutate({
        titleId: newDealTitleId,
        buyerId: newDealBuyerId,
        territories: newDealTerritories.split(",").map((value) => value.trim()).filter(Boolean),
        mediaRights: newDealMediaRights.split(",").map((value) => value.trim()).filter(Boolean),
        languages: newDealLanguages.split(",").map((value) => value.trim()).filter(Boolean),
        windowStart: newDealWindowStart,
        windowEnd: newDealWindowEnd,
        isExclusive: newDealExclusive,
        licenseFeeRupees: Number(newDealFee),
        termsNote: newDealTerms.trim(),
      });
    }}>
      <div className="md:col-span-2"><h3 className="font-semibold">Create commercial deal</h3><p className="text-xs text-muted">Only verified Buyer accounts and buyer-publishable titles can be selected. Creation records an audit event; payment and licence approval remain separate.</p></div>
      <label className="grid gap-1 text-xs text-muted">Title
        <select required aria-label="Deal title" className="rounded border border-line bg-surface px-2 py-2 text-sm text-fg" value={newDealTitleId} onChange={(event) => setNewDealTitleId(event.target.value)}>
          <option value="">Select buyer-publishable title</option>
          {titles.filter((title) => ["LIVE_FOR_BUYERS", "IN_NEGOTIATION"].includes(title.status)).map((title) => <option key={title.id} value={title.id}>{title.name}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-xs text-muted">Verified Buyer
        <select required aria-label="Deal buyer" className="rounded border border-line bg-surface px-2 py-2 text-sm text-fg" value={newDealBuyerId} onChange={(event) => setNewDealBuyerId(event.target.value)}>
          <option value="">Select verified Buyer</option>
          {(buyersQuery.data?.profiles ?? []).filter((profile: any) => profile.accountType === "buyer" && profile.emailVerified).map((profile: any) => <option key={profile.userId} value={profile.userId}>{profile.displayName || profile.email} · {profile.email}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-xs text-muted">Territories (comma-separated)<input required value={newDealTerritories} onChange={(event) => setNewDealTerritories(event.target.value)} className="rounded border border-line bg-surface px-2 py-2 text-sm text-fg" /></label>
      <label className="grid gap-1 text-xs text-muted">Media rights (comma-separated)<input required value={newDealMediaRights} onChange={(event) => setNewDealMediaRights(event.target.value)} className="rounded border border-line bg-surface px-2 py-2 text-sm text-fg" /></label>
      <label className="grid gap-1 text-xs text-muted">Languages (comma-separated)<input required value={newDealLanguages} onChange={(event) => setNewDealLanguages(event.target.value)} className="rounded border border-line bg-surface px-2 py-2 text-sm text-fg" /></label>
      <label className="grid gap-1 text-xs text-muted">Licence fee (₹)<input required type="number" min="0.01" step="0.01" value={newDealFee} onChange={(event) => setNewDealFee(event.target.value)} className="rounded border border-line bg-surface px-2 py-2 text-sm text-fg" /></label>
      <label className="grid gap-1 text-xs text-muted">Window start<input required type="date" value={newDealWindowStart} onChange={(event) => setNewDealWindowStart(event.target.value)} className="rounded border border-line bg-surface px-2 py-2 text-sm text-fg" /></label>
      <label className="grid gap-1 text-xs text-muted">Window end<input required type="date" min={newDealWindowStart || undefined} value={newDealWindowEnd} onChange={(event) => setNewDealWindowEnd(event.target.value)} className="rounded border border-line bg-surface px-2 py-2 text-sm text-fg" /></label>
      <label className="flex items-center gap-2 text-sm text-muted"><input type="checkbox" checked={newDealExclusive} onChange={(event) => setNewDealExclusive(event.target.checked)} /> Exclusive licence</label>
      <label className="grid gap-1 text-xs text-muted md:col-span-2">Commercial terms note (8+ characters)<textarea required minLength={8} maxLength={4000} value={newDealTerms} onChange={(event) => setNewDealTerms(event.target.value)} className="rounded border border-line bg-surface px-2 py-2 text-sm text-fg" rows={3} /></label>
      {buyersQuery.isError ? <p role="alert" className="text-sm text-accent md:col-span-2">Verified Buyer roster unavailable; deal creation is disabled until it loads.</p> : null}
      <div className="md:col-span-2"><Button type="submit" disabled={!newDealTitleId || !newDealBuyerId || !newDealWindowStart || !newDealWindowEnd || newDealWindowEnd <= newDealWindowStart || Number(newDealFee) <= 0 || newDealTerms.trim().length < 8 || createMutation.isPending || buyersQuery.isPending}>{createMutation.isPending ? "Creating…" : "Create deal"}</Button></div>
    </form> : null}
    <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
      <table className="w-full min-w-[900px] text-left text-sm"><thead><tr className="border-b border-line text-xs text-muted"><th className="p-3">Title</th><th className="p-3">Buyer</th><th className="p-3">Status</th><th className="p-3">Fee</th><th className="p-3">Update</th></tr></thead>
        <tbody>{deals.map((deal: any) => <DealRow key={deal.id} deal={deal} canManage={canManage} busy={mutation.isPending} onSave={(status, note) => mutation.mutate({ dealId: deal.id, status, note })} />)}
        {!deals.length ? <tr><td colSpan={5} className="p-4 text-muted">No deal records returned from Production.</td></tr> : null}</tbody>
      </table>
    </div>
  </section>;
}

function DealRow({ deal, canManage, busy, onSave }: { deal: any; canManage: boolean; busy: boolean; onSave: (status: "IN_REVIEW" | "NEGOTIATING" | "TERMS_AGREED" | "PAYMENT_PENDING" | "REJECTED", note: string) => void }) {
  const options: Record<string, string[]> = { REQUESTED: ["IN_REVIEW","REJECTED"], IN_REVIEW: ["NEGOTIATING","REJECTED"], NEGOTIATING: ["TERMS_AGREED","REJECTED"], TERMS_AGREED: ["NEGOTIATING","PAYMENT_PENDING","REJECTED"], PAYMENT_PENDING: ["REJECTED"] };
  const [status, setStatus] = useState("");
  const [note, setNote] = useState("");
  const allowed = options[deal.status] ?? [];
  return <tr className="border-b border-line last:border-0"><td className="p-3 font-medium">{deal.title_name}</td><td className="p-3"><div>{deal.buyer_name}</div><div className="text-xs text-muted">{deal.buyer_email}</div></td><td className="p-3">{deal.status}</td><td className="p-3 tabular-nums">{deal.currency ?? "INR"} {Number(deal.license_fee).toLocaleString("en-IN")}</td><td className="p-3">{canManage && allowed.length ? <div className="flex min-w-64 flex-col gap-2"><select aria-label="Deal status" className="rounded border border-line bg-surface px-2 py-1" value={status} onChange={(event) => setStatus(event.target.value)}><option value="">Select next status</option>{allowed.map((v) => <option key={v} value={v}>{v}</option>)}</select><input aria-label="Deal decision note" value={note} onChange={(event) => setNote(event.target.value)} minLength={8} maxLength={2000} className="rounded border border-line bg-surface px-2 py-1" placeholder="Decision note (8+ chars)" /><Button size="sm" disabled={!status || note.trim().length < 8 || busy} onClick={() => onSave(status as "IN_REVIEW" | "NEGOTIATING" | "TERMS_AGREED" | "PAYMENT_PENDING" | "REJECTED", note)}>Save</Button></div> : <span className="text-xs text-muted">No manual payment / licence override</span>}</td></tr>;
}

function MarketplaceDesk({ canManage }: { canManage: boolean }) {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["founder-buyer-prospects"], queryFn: () => listFounderBuyerProspects() });
  const mutation = useMutation({
    mutationFn: (data: { id: string; verificationStatus: "UNVERIFIED" | "RESEARCHING" | "VERIFIED" | "REJECTED"; prospectStatus: "IMPORTED" | "RESEARCHING" | "CONTACTED" | "APPLIED" | "ACTIVE" | "INACTIVE" | "REJECTED"; notes: string }) => updateFounderBuyerProspect({ data }),
    onSuccess: () => { toast.success("Buyer prospect updated"); void qc.invalidateQueries({ queryKey: ["founder-buyer-prospects"] }); void qc.invalidateQueries({ queryKey: ["bridge-audit"] }); },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Buyer prospect update failed"),
  });
  if (query.isPending) return <section><h2 className="font-display text-2xl font-semibold">Marketplace & buyers</h2><p className="text-sm text-muted">Loading Production buyer prospects…</p></section>;
  if (query.isError) return <section><h2 className="font-display text-2xl font-semibold">Marketplace & buyers</h2><p role="alert" className="text-sm text-accent">Buyer prospect ledger unavailable.</p></section>;
  const prospects = query.data?.prospects ?? [];
  return <section className="space-y-4">
    <div><h2 className="font-display text-2xl font-semibold">Marketplace & buyers</h2><p className="text-xs text-muted">Verification requires a public source/contact and a recorded decision note. ACTIVE requires VERIFIED.</p></div>
    <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
      <table className="w-full min-w-[1000px] text-left text-sm"><thead><tr className="border-b border-line text-xs text-muted"><th className="p-3">Buyer</th><th className="p-3">Country / type</th><th className="p-3">Public source</th><th className="p-3">Verification</th><th className="p-3">Prospect status</th><th className="p-3">Decision</th></tr></thead>
        <tbody>{prospects.map((prospect: any) => <BuyerProspectRow key={prospect.id} prospect={prospect} canManage={canManage} busy={mutation.isPending} onSave={(verificationStatus, prospectStatus, notes) => mutation.mutate({ id: prospect.id, verificationStatus, prospectStatus, notes })} />)}
        {!prospects.length ? <tr><td colSpan={6} className="p-4 text-muted">No buyer prospects returned from Production.</td></tr> : null}</tbody>
      </table>
    </div>
  </section>;
}

function BuyerProspectRow({ prospect, canManage, busy, onSave }: { prospect: any; canManage: boolean; busy: boolean; onSave: (verificationStatus: "UNVERIFIED" | "RESEARCHING" | "VERIFIED" | "REJECTED", prospectStatus: "IMPORTED" | "RESEARCHING" | "CONTACTED" | "APPLIED" | "ACTIVE" | "INACTIVE" | "REJECTED", notes: string) => void }) {
  const [verificationStatus, setVerificationStatus] = useState(prospect.verification_status as "UNVERIFIED" | "RESEARCHING" | "VERIFIED" | "REJECTED");
  const [prospectStatus, setProspectStatus] = useState(prospect.prospect_status as "IMPORTED" | "RESEARCHING" | "CONTACTED" | "APPLIED" | "ACTIVE" | "INACTIVE" | "REJECTED");
  const [notes, setNotes] = useState(prospect.verification_notes ?? "");
  return <tr className="border-b border-line last:border-0"><td className="p-3 font-medium">{prospect.name}</td><td className="p-3">{prospect.headquarters_country ?? "—"} · {prospect.buyer_type ?? "—"}</td><td className="p-3"><div>{prospect.official_website ?? prospect.public_contact_url ?? "—"}</div><div className="text-xs text-muted">{prospect.public_contact_email ?? ""}</div></td><td className="p-3">{canManage ? <select aria-label="Buyer verification" className="rounded border border-line bg-surface px-2 py-1" value={verificationStatus} onChange={(event) => setVerificationStatus(event.target.value as typeof verificationStatus)}>{["UNVERIFIED","RESEARCHING","VERIFIED","REJECTED"].map((v) => <option key={v} value={v}>{v}</option>)}</select> : prospect.verification_status}</td><td className="p-3">{canManage ? <select aria-label="Buyer prospect status" className="rounded border border-line bg-surface px-2 py-1" value={prospectStatus} onChange={(event) => setProspectStatus(event.target.value as typeof prospectStatus)}>{["IMPORTED","RESEARCHING","CONTACTED","APPLIED","ACTIVE","INACTIVE","REJECTED"].map((v) => <option key={v} value={v}>{v}</option>)}</select> : prospect.prospect_status}</td><td className="p-3">{canManage ? <div className="flex min-w-64 flex-col gap-2"><input aria-label="Verification notes" value={notes} onChange={(event) => setNotes(event.target.value)} minLength={8} maxLength={2000} className="rounded border border-line bg-surface px-2 py-1" placeholder="Verification note (8+ chars)" /><Button size="sm" disabled={notes.trim().length < 8 || busy} onClick={() => onSave(verificationStatus, prospectStatus, notes)}>Save</Button></div> : <span className="text-xs text-muted">Read only</span>}</td></tr>;
}

function UserGovernanceDesk({ canManageRoles }: { canManageRoles: boolean }) {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const query = useQuery({ queryKey: ["founder-user-profiles", page], queryFn: () => listAdminProfiles({ data: { page } }) });
  const mutation = useMutation({
    mutationFn: (data: { userId: string; internalRole: (typeof INTERNAL_ROLES)[number] | null }) => updateInternalRole({ data }),
    onSuccess: () => {
      toast.success("Internal role updated");
      void qc.invalidateQueries({ queryKey: ["founder-user-profiles"] });
      void qc.invalidateQueries({ queryKey: ["bridge-audit"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Role update failed"),
  });
  if (query.isPending) return <section className="space-y-3"><h2 className="font-display text-2xl font-semibold">User governance</h2><p className="text-sm text-muted">Loading Production user profiles…</p></section>;
  if (query.isError) return <section className="space-y-3"><h2 className="font-display text-2xl font-semibold">User governance</h2><p role="alert" className="text-sm text-accent">User profiles unavailable. No empty roster is assumed.</p></section>;
  const profiles = query.data?.profiles ?? [];
  return (
    <section className="space-y-4">
      <div><h2 className="font-display text-2xl font-semibold text-fg">User governance</h2><p className="text-xs text-muted">Production account identities and staff roles. Changing an internal role never changes account type or Studio membership.</p></div>
      <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
        <table className="w-full min-w-[800px] text-left text-sm">
          <thead><tr className="border-b border-line text-xs text-muted"><th className="p-3">User</th><th className="p-3">Account type</th><th className="p-3">Organization</th><th className="p-3">Verified</th><th className="p-3">Internal role</th><th className="p-3">Action</th></tr></thead>
          <tbody>
            {profiles.map((profile: any) => <UserRoleRow key={profile.userId} profile={profile} canEdit={canManageRoles} busy={mutation.isPending} onSave={(internalRole) => mutation.mutate({ userId: profile.userId, internalRole })} />)}
            {!profiles.length ? <tr><td className="p-4 text-muted" colSpan={6}>No user profiles returned from Production.</td></tr> : null}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between text-sm">
        <span className="text-muted">Page {page} · 200 profiles per page</span>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1 || query.isFetching} onClick={() => setPage((value) => Math.max(1, value - 1))}>Previous</Button>
          <Button size="sm" variant="outline" disabled={!query.data?.hasMore || query.isFetching} onClick={() => setPage((value) => value + 1)}>Next</Button>
        </div>
      </div>
    </section>
  );
}

function UserRoleRow({ profile, canEdit, busy, onSave }: {
  profile: any;
  canEdit: boolean;
  busy: boolean;
  onSave: (role: (typeof INTERNAL_ROLES)[number] | null) => void;
}) {
  const [role, setRole] = useState(profile.internalRole ?? "");
  const dirty = role !== (profile.internalRole ?? "");
  return (
    <tr className="border-b border-line last:border-0">
      <td className="p-3"><div className="font-medium">{profile.displayName}</div><div className="text-xs text-muted">{profile.email}</div></td>
      <td className="p-3">{profile.accountType}</td>
      <td className="p-3">{profile.organizationName ?? "—"}</td>
      <td className="p-3">{profile.emailVerified ? "Verified" : "Unverified"}</td>
      <td className="p-3"><select aria-label="Internal role" disabled={!canEdit} className="rounded border border-line bg-surface px-2 py-1" value={role} onChange={(event) => setRole(event.target.value)}><option value="">No internal role</option>{INTERNAL_ROLES.map((value) => <option key={value} value={value}>{value}</option>)}</select></td>
      <td className="p-3">{canEdit ? <Button size="sm" disabled={!dirty || busy} onClick={() => onSave(role ? role as (typeof INTERNAL_ROLES)[number] : null)}>Save</Button> : <span className="text-xs text-muted">Read only</span>}</td>
    </tr>
  );
}

function StudioManagementDesk() {
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["founder-studio-members"], queryFn: () => listStudioMembers() });
  const mutation = useMutation({
    mutationFn: (data: { organizationId: string; userId: string; membershipRole: "owner" | "admin" | "member" | "producer" | "dit"; status: "active" | "suspended" }) =>
      updateStudioMembership({ data }),
    onSuccess: () => {
      toast.success("Studio membership updated");
      void qc.invalidateQueries({ queryKey: ["founder-studio-members"] });
      void qc.invalidateQueries({ queryKey: ["bridge-audit"] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "Studio membership update failed"),
  });
  if (query.isPending) return <section className="space-y-3"><h2 className="font-display text-2xl font-semibold">Studio governance</h2><p className="text-sm text-muted">Loading Production Studio memberships…</p></section>;
  if (query.isError) return <section className="space-y-3"><h2 className="font-display text-2xl font-semibold">Studio governance</h2><p role="alert" className="text-sm text-accent">Studio memberships unavailable. No empty roster is assumed.</p></section>;
  const members = query.data?.members ?? [];
  return (
    <section className="space-y-4">
      <div>
        <h2 className="font-display text-2xl font-semibold text-fg">Studio governance</h2>
        <p className="text-xs text-muted">Founder-only organization membership administration. Last active owner protection is enforced server-side.</p>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead><tr className="border-b border-line text-xs text-muted"><th className="p-3">Studio</th><th className="p-3">Member</th><th className="p-3">Role</th><th className="p-3">Status</th><th className="p-3">Action</th></tr></thead>
          <tbody>
            {members.map((member) => <StudioMembershipRow key={member.userId + member.organizationId} member={member} busy={mutation.isPending} onSave={(data) => mutation.mutate(data)} />)}
            {!members.length ? <tr><td className="p-4 text-muted" colSpan={5}>No Studio memberships returned from Production.</td></tr> : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function StudioMembershipRow({ member, busy, onSave }: {
  member: StudioMember;
  busy: boolean;
  onSave: (data: { organizationId: string; userId: string; membershipRole: "owner" | "admin" | "member" | "producer" | "dit"; status: "active" | "suspended" }) => void;
}) {
  const [role, setRole] = useState(member.membershipRole as "owner" | "admin" | "member" | "producer" | "dit");
  const [status, setStatus] = useState(member.status as "active" | "suspended");
  const dirty = role !== member.membershipRole || status !== member.status;
  return (
    <tr className="border-b border-line last:border-0">
      <td className="p-3">{member.organizationName ?? "Studio"}</td>
      <td className="p-3"><div className="font-medium">{member.displayName}</div><div className="text-xs text-muted">{member.email}</div></td>
      <td className="p-3"><select aria-label="Membership role" className="rounded border border-line bg-surface px-2 py-1" value={role} onChange={(event) => setRole(event.target.value as typeof role)}>{["owner","admin","member","producer","dit"].map((value) => <option key={value} value={value}>{value}</option>)}</select></td>
      <td className="p-3"><select aria-label="Membership status" className="rounded border border-line bg-surface px-2 py-1" value={status} onChange={(event) => setStatus(event.target.value as typeof status)}>{["active","suspended"].map((value) => <option key={value} value={value}>{value}</option>)}</select></td>
      <td className="p-3"><Button size="sm" disabled={!dirty || busy || !member.organizationId} onClick={() => member.organizationId && onSave({ organizationId: member.organizationId, userId: member.userId, membershipRole: role, status })}>Save</Button></td>
    </tr>
  );
}

function InviteForm() {
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<(typeof INTERNAL_ROLES)[number]>("viewer");

  const mut = useMutation({
    mutationFn: () => inviteInternalRole({ data: { email, role } }),
    onSuccess: () => {
      toast.success("Internal role invite sent");
      setEmail("");
      void qc.invalidateQueries({ queryKey: ["bridge-audit"] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : "Invite failed"),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    mut.mutate();
  }

  return (
    <form
      onSubmit={onSubmit}
      className="grid gap-4 rounded-2xl border border-line bg-surface p-5 sm:grid-cols-3"
    >
      <div className="sm:col-span-3">
        <h3 className="font-display text-lg font-semibold text-fg">Team & Permissions</h3>
        <p className="text-xs text-muted">
          Invite internal team reviewers for QC, Legal, Licensing or Operations.
        </p>
      </div>

      <label className="text-xs font-semibold text-muted sm:col-span-2">
        Team member email
        <input
          required
          type="email"
          placeholder="colleague@crayonspictures.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="mt-1 h-10 w-full rounded-xl border border-line bg-elevated px-3 text-sm text-fg placeholder:text-faint focus:border-accent focus:outline-none"
        />
      </label>

      <label className="text-xs font-semibold text-muted">
        Internal Role
        <select
          value={role}
          onChange={(e) => setRole(e.target.value as (typeof INTERNAL_ROLES)[number])}
          className="mt-1 h-10 w-full rounded-xl border border-line bg-elevated px-3 text-sm text-fg focus:border-accent focus:outline-none"
        >
          {INTERNAL_ROLES.map((r) => (
            <option key={r} value={r}>
              {r.replaceAll("_", " ")}
            </option>
          ))}
        </select>
      </label>

      <div className="sm:col-span-3">
        <Button
          type="submit"
          disabled={mut.isPending}
          className="rounded-full px-5 text-xs font-semibold"
        >
          {mut.isPending ? "Sending invite…" : "Send internal invitation"}
        </Button>
      </div>
    </form>
  );
}
