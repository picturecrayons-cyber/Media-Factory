import { useEffect, useState } from "react";
import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";

export type BridgeRealtimeStatus = "connecting" | "connected" | "offline" | "error";

type Options = {
  channelName: string;
  queryKey: QueryKey;
};

/**
 * Invalidates server-backed Bridge queries when an authorized row changes.
 * Supabase Realtime applies the table's SELECT RLS policies; this hook never
 * treats the event payload as trusted application data.
 */
export function useBridgeRealtimeRefresh({ channelName, queryKey }: Options) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<BridgeRealtimeStatus>("connecting");

  useEffect(() => {
    let active = true;
    const channel = supabase
      .channel(channelName)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "bridge_titles" },
        () => {
          void queryClient.invalidateQueries({ queryKey });
        },
      )
      .subscribe((nextStatus) => {
        if (!active) return;
        if (nextStatus === "SUBSCRIBED") setStatus("connected");
        else if (nextStatus === "CHANNEL_ERROR" || nextStatus === "TIMED_OUT") setStatus("error");
        else if (nextStatus === "CLOSED") setStatus("offline");
        else setStatus("connecting");
      });

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [channelName, queryClient, queryKey]);

  return { status };
}
