import type { TitleStatus } from "@/lib/bridge/types";
import { cn } from "@/lib/cn";

const LABELS: Record<TitleStatus, string> = {
  DRAFT: "Draft",
  UPLOADING: "Uploading",
  PREPARING: "Preparing",
  QC_REVIEW: "QC",
  RIGHTS_REVIEW: "Rights",
  LICENSING_READY: "Ready",
  LIVE_FOR_BUYERS: "Live",
  IN_NEGOTIATION: "Deal",
  LICENSED: "Licensed",
  DELIVERED: "Delivered",
};

export function StatusChip({ status }: { status: TitleStatus }) {
  return (
    <span className="inline-flex items-center rounded-sm border border-line-strong px-2 py-1 font-mono text-[11px] uppercase tracking-[0.16em] text-accent">
      {status.replaceAll("_", " ")}
    </span>
  );
}
