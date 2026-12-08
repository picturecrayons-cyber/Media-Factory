import { Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { AssetPosterSlot } from "@/components/bridge/asset-preview-gallery";
import { createTitle, listTitles } from "@/lib/bridge/titles";
import { listTitleAssets } from "@/lib/bridge/assets";
import { withRequestTimeout } from "@/lib/bridge/request-timeout";
import type { BridgeTitle } from "@/lib/bridge/types";
import { BRIDGE_LOOP_LANES } from "@/lib/bridge/loop-lanes";

export function TitleList({ empty, query = "" }: { empty: string; query?: string }) {
  const titlesQ = useQuery({
    queryKey: ["bridge-titles"],
    queryFn: () => withRequestTimeout(() => listTitles(), 12_000, "Title gallery"),
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });
  const titles = (titlesQ.data?.titles ?? []).filter((t) =>
    !query || `${t.name} ${t.language} ${t.year ?? ""}`.toLowerCase().includes(query.toLowerCase())
  );
  if (titlesQ.isPending) return <p role="status" className="text-sm text-muted">Loading galleryâ€¦ (12-second limit)</p>;
  if (titlesQ.isError) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-accent">
        <p>Could not load the title gallery. The request failed or timed out; this is not an empty cata¶»§q«^