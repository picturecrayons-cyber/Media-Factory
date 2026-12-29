export type BridgeNotificationItem = {
  id: string;
  category: string;
  title: string;
  message: string;
  target_path: string;
  read_at: string | Date | null;
  created_at: string | Date;
  // Internal queue items are not markable and carry an explicit flag.
  markable?: boolean;
  actionNeeded?: boolean;
  ctaLabel?: string;
};

// Notifications whose title means the recipient must do something (accept a
// licence, fix a rejected publish request, react to a suspension) rank above
// purely informational updates while they are still unread.
const ACTION_TITLE_PATTERNS = [
  /proposed/i,
  /needs changes/i,
  /action required/i,
  /suspended/i,
  /revoked/i,
  /rejected/i,
  /(agreement|licen[cs]e).*(ready to sign|review and sign|accept)/i,
];

// A rejected Story / Concept is a final informational outcome, not a
// dashboard action. Keep it in the owner's submission history, but don't
// repeat it in the prominent notification feed.
export function isTerminalStoryConceptNotice(item: BridgeNotificationItem): boolean {
  return /story\s*\/\s*concept not taken forward/i.test(item.title);
}

/** Hide terminal Story / Concept outcomes only in the compact Studio next-step feed. */
export function filterCompactNotifications<T extends BridgeNotificationItem>(items: T[], compact: boolean): T[] {
  return compact ? items.filter((item) => !isTerminalStoryConceptNotice(item)) : items;
}

export function isActionNeeded(item: BridgeNotificationItem): boolean {
  if (item.markable === false) return Boolean(item.actionNeeded);
  return !item.read_at && ACTION_TITLE_PATTERNS.some((pattern) => pattern.test(item.title));
}

function rank(item: BridgeNotificationItem): number {
  if (isActionNeeded(item)) return 0;
  if (!item.read_at) return 1;
  return 2;
}

export function sortNotifications<T extends BridgeNotificationItem>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const byRank = rank(a) - rank(b);
    if (byRank !== 0) return byRank;
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });
}

export function unreadCount(items: BridgeNotificationItem[]): number {
  return items.filter((item) => !item.read_at).length;
}

// Notification targets are written by Bridge itself, but never render an
// off-site or protocol-relative URL from a stored row.
export function safeTargetPath(path: string): string {
  return path.startsWith("/") && !path.startsWith("//") ? path : "/";
}

export function formatNotificationTime(value: string | Date, now: Date = new Date()): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}
