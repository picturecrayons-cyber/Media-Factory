import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";

/**
 * Subscribe only to title rows the current Supabase Auth session is allowed to
 * read. Sensitive rights, agreement and legal-evidence tables remain server-only;
 * their workflows touch bridge_titles.updated_at to publish an invalidation event.
 */
export function useBridgeTitleRealtime(titleIds: readonly string[]) {
  const queryClient = useQueryClient();
  const titleKey = [...new Set(titleIds.filter(Boolean))].sort().join(",");

  useEffect(() => {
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
          () => {
            void queryClient.invalidateQueries({ queryKey: ["bridge-titles"] });
            void queryClient.invalidateQueries({ queryKey: ["loop-publication-readiness"] });
            void queryClient.invalidateQueries({ queryKey: ["title-workflow", titleId] });
            void queryClient.invalidateQueries({ queryKey: ["bridge-owner-licenses", titleId] });
            void queryClient.invalidateQueries({ queryKey: ["bridge-owner-notifications"] });
          },
        )
        .subscribe(),
    );

    return () => {
      for (const channel of channels) void supabase.removeChannel(channel);
    };
  }, [queryClient, titleKey]);
}
