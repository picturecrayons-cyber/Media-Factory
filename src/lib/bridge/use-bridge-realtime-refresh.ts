import { useEffect, useState } from "react";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";

export type BridgeRealtimeStatus = "connecting" | "connected" | "offline" | "error";

type Options = {
  channelName?: string;
  queryKey?: QueryKey;
};

const GLOBAL_TITLE_QUERY_ROOTS = new Set([
  "bridge-titles",
  "loop-publication-readiness",
  "admin-workstations",
  "bridge-audit",
  "bridge-owner-notifications",
]);

/**
 * Subscribe only to the opaque, RLS-filtered invalidation projection.
 * Source tables containing private evidence, asset keys, rights terms and
 * financial data are never published to Realtime.
 */
export function useBridgeRealtimeRefresh(options: Options = {}) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<BridgeRealtimeStatus>("connecting");
  const channelName = options.channelName ?? "bridge-app-title-realtime";
  const queryKeySignature = JSON.stringify(options.queryKey ?? null);

  useEffect(() => {
    let active = true;
    const invalidate = (titleId?: string) => {
      void queryClient.invalidateQueries({
        predicate: (query) => {
          const root = query.queryKey[0];
          return (
            (typeof root === "string" && GLOBAL_TITLE_QUERY_ROOTS.has(root)) ||
            (Boolean(titleId) && query.queryKey.includes(titleId))
          );
        },
      });
      if (options.queryKey) {
        void queryClient.invalidateQueries({ queryKey: options.queryKey });
      }
      if (titleId) {
        void queryClient.invalidateQueries({ queryKey: ["title-workflow", titleId] });
        void queryClient.invalidateQueries({ queryKey: ["bridge-owner-licenses", titleId] });
        void queryClient.invalidateQueries({ queryKey: ["bridge-title", titleId] });
        void queryClient.invalidateQueries({ queryKey: ["bridge-assets", titleId] });
        void queryClient.invalidateQueries({ queryKey: ["bridge-production-assets", titleId] });
        void queryClient.invalidateQueries({ queryKey: ["loop-pub", titleId] });
      }
    };

    const channel = supabase
      .channel(channelName)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "bridge_title_realtime_state" },
        (payload) => {
          const row = payload.new as { title_id?: string } | null;
          const oldRow = payload.old as { title_id?: string } | null;
          invalidate(row?.title_id || oldRow?.title_id);
        },
      )
      .subscribe((nextStatus) => {
        if (!active) return;
        if (nextStatus === "SUBSCRIBED") {
          setStatus("connected");
          // Re-read committed server state after every connect/reconnect so
          // missed, duplicated or out-of-order events cannot leave stale UI.
          invalidate();
        } else if (nextStatus === "CHANNEL_ERROR" || nextStatus === "TIMED_OUT") {
          setStatus("error");
        } else if (nextStatus === "CLOSED") {
          setStatus("offline");
        } else {
          setStatus("connecting");
        }
      });

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [channelName, queryClient, queryKeySignature]);

  return { status };
}
