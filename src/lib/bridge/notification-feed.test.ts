import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  filterCompactNotifications,
  formatNotificationTime,
  isActionNeeded,
  isTerminalStoryConceptNotice,
  safeTargetPath,
  sortNotifications,
  unreadCount,
  type BridgeNotificationItem,
} from "./notification-feed.ts";

function item(partial: Partial<BridgeNotificationItem>): BridgeNotificationItem {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    category: "LICENSING",
    title: "Licence acceptance recorded",
    message: "Recorded.",
    target_path: "/title/abc?tab=licensing",
    read_at: null,
    created_at: "2026-12-19T04:00:00.000Z",
    ...partial,
  };
}

describe("notification feed", () => {
  it("puts unread action-needed items first, then unread, then read", () => {
    const read = item({ id: "read", read_at: "2026-12-19T05:00:00.000Z", created_at: "2026-12-19T05:00:00.000Z" });
    const info = item({ id: "info", created_at: "2026-12-19T04:30:00.000Z" });
    const action = item({ id: "action", title: "Digital licence proposed", created_at: "2026-12-19T03:00:00.000Z" });
    assert.deepEqual(sortNotifications([read, info, action]).map((entry) => entry.id), ["action", "info", "read"]);
    assert.equal(isActionNeeded(action), true);
    assert.equal(isActionNeeded({ ...action, read_at: "2026-12-19T06:00:00.000Z" }), false);
    assert.equal(unreadCount([read, info, action]), 2);
  });

  it("keeps terminal Story / Concept outcomes out of the dashboard notification feed", () => {
    const rejected = item({ title: "Story / Concept not taken forward", message: '"hgujlh" was not taken forward.' });
    const legal = item({ title: "Chain-of-title document needed: പ്രണയം 1947" });
    assert.equal(isTerminalStoryConceptNotice(rejected), true);
    assert.equal(isTerminalStoryConceptNotice(legal), false);
    assert.deepEqual(filterCompactNotifications([rejected, legal], true).map((entry) => entry.id), [legal.id]);
    assert.deepEqual(filterCompactNotifications([rejected, legal], false).map((entry) => entry.id), [rejected.id, legal.id]);
  });

  it("only allows on-site target paths", () => {
    assert.equal(safeTargetPath("/title/abc?tab=licensing"), "/title/abc?tab=licensing");
    assert.equal(safeTargetPath("//evil.example/title"), "/");
    assert.equal(safeTargetPath("https://evil.example"), "/");
  });

  it("formats recent times relatively", () => {
    const now = new Date("2026-12-19T10:00:00.000Z");
    assert.equal(formatNotificationTime("2026-12-19T09:59:30.000Z", now), "Just now");
    assert.equal(formatNotificationTime("2026-12-19T08:00:00.000Z", now), "2h ago");
    assert.equal(formatNotificationTime("not-a-date", now), "");
  });
});
