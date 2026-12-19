import { useEffect, useState } from "react";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";

export type BridgeRealtimeStatus = "connecting" | "connected" | "offline" | "error";

const GLOBAL_TITLE_QUERY_ROOTS = new Set([
  "bridge-titles",
  "loop-publication-readiness",
  "admin-workstations",
  "bridge-audit",
  "bridge-owner-notifications",
]);

/**
 * Consume only the opaque, RLS-filtered invalidation projection. Private source
 * tables containing evidence, asset keys, rights terms and financial data are
 * never published to Realtime.
 */
export function useBridgeRealtimeRefresh() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<BridgeRealtimeStatus>("connecting");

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
    };

    const channel = supabase
      .channel("bridge-app-title-realtime")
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
          // Re-read committed server state after connect/reconnect.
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
  }, [queryClient]);

  return { status };
}
