import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";

/**
 * Subscribe to Bridge title changes through Supabase Realtime.
 *
 * With no IDs, the subscription is table-wide; Postgres RLS determines which
 * rows the authenticated session may observe. Events are invalidation signals
 * only. Sensitive evidence and authorization data are never sent to clients.
 */
export type BridgeRealtimeState = "connecting" | "connected" | "degraded";

export function useBridgeTitleRealtime(titleIds?: readonly string[]) {
  const queryClient = useQueryClient();
  const [connectionState, setConnectionState] = useState<BridgeRealtimeState>("connecting");
  const titleKey = titleIds
    ? [...new Set(titleIds.filter(Boolean))].sort().join(",")
    : "*";

  useEffect(() => {
    const invalidate = (titleId?: string) => {
      void queryClient.invalidateQueries({ queryKey: ["bridge-titles"] });
      void queryClient.invalidateQueries({ queryKey: ["loop-publication-readiness"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-workstations"] });
      void queryClient.invalidateQueries({ queryKey: ["bridge-audit"] });
      void queryClient.invalidateQueries({ queryKey: ["bridge-owner-notifications"] });

      if (!titleId) return;
      void queryClient.invalidateQueries({ queryKey: ["title-workflow", titleId] });
      void queryClient.invalidateQueries({ queryKey: ["bridge-owner-licenses", titleId] });
      void queryClient.invalidateQueries({ queryKey: ["bridge-title", titleId] });
      void queryClient.invalidateQueries({ queryKey: ["bridge-assets", titleId] });
      void queryClient.invalidateQueries({ queryKey: ["bridge-production-assets", titleId] });
      void queryClient.invalidateQueries({ queryKey: ["loop-pub", titleId] });
    };

    if (titleKey === "*") {
      const channel = supabase
        .channel("bridge-title-updates:authorized-session")
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "bridge_titles" },
          (payload) => {
            const row = payload.new as { id?: string } | null;
            const oldRow = payload.old as { id?: string } | null;
            invalidate(row?.id || oldRow?.id);
          },
        )
        .subscribe((status) => {
          if (status === "SUBSCRIBED") invalidate();
          setConnectionState(status === "SUBSCRIBED" ? "connected" : "degraded");
        });

      return () => {
        void supabase.removeChannel(channel);
      };
    }

    if (!titleKey) return;

    const channels = titleKey.split(",").map((titleId) =>
      supabase
        .channel(`bridge-title-updates:${titleId}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "bridge_titles",
            filter: `id=eq.${titleId}`,
          },
          () => invalidate(titleId),
        )
        .subscribe((status) => {
          if (status === "SUBSCRIBED") invalidate(titleId);
          setConnectionState(status === "SUBSCRIBED" ? "connected" : "degraded");
        }),
    );

    return () => {
      for (const channel of channels) void supabase.removeChannel(channel);
    };
  }, [queryClient, titleKey]);

  return connectionState;
}
