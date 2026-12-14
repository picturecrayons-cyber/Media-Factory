import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { authorizeLoopPublication } from "@/lib/bridge/loop-publication";
import { listOnBridgeMarketplace, prepareLoopSublicense } from "@/lib/bridge/release-ctas";

const LISTED = new Set(["LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED"]);

function message(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export function FilmReleaseActions({
  titleId,
  status,
  loopLive,
}: {
  titleId: string;
  status: string;
  loopLive: boolean;
}) {
  const qc = useQueryClient();
  const listed = LISTED.has(status);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["bridge-titles"] });
    void qc.invalidateQueries({ queryKey: ["loop-publication-readiness"] });
    void qc.invalidateQueries({ queryKey: ["bridge-title", titleId] });
  };
  const list = useMutation({
    mutationFn: () => listOnBridgeMarketplace({ data: { titleId } }),
    onSuccess: () => {
      toast.success("Listed on the Bridge marketplace");
      refresh();
    },
    onError: (error) => toast.error(message(error, "Marketplace listing failed")),
  });
  const publish = useMutation({
    mutationFn: async () => {
      const prepared = await prepareLoopSublicense({ data: { titleId } });
      await authorizeLoopPublication({ data: prepared });
    },
    onSuccess: () => {
      toast.success("Published to Crayons Loop");
      refresh();
    },
    onError: (error) => toast.error(message(error, "Loop publish failed")),
  });
  const busy = list.isPending || publish.isPending;

  return (
    <div className="mt-3 flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant={listed ? "outline" : "primary"}
          disabled={busy || listed}
          onClick={() => list.mutate()}
        >
          {listed ? "Listed on marketplace" : list.isPending ? "Listing…" : "List on Bridge marketplace"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant={loopLive ? "outline" : "primary"}
          disabled={busy || loopLive}
          onClick={() => publish.mutate()}
        >
          {loopLive ? "Live on Loop" : publish.isPending ? "Publishing…" : "Publish Loop sub-license"}
        </Button>
      </div>
      <p className="text-[11px] leading-5 text-muted">
        Marketplace lists a licensing-ready title for Bridge buyers. Loop publishes the 80/20 TVOD sub-license.
        Neither button invents QC, legal approval, or the owner-accepted licence.
      </p>
    </div>
  );
}
