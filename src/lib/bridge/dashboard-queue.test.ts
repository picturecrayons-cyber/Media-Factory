import { describe, expect, it } from "vitest";
import { needsSuperAdminAttention, SUPER_ADMIN_ACTION_GUIDANCE } from "./dashboard-queue";

describe("Founder Centre attention queue", () => {
  it("counts draft and active preparation states as pending work", () => {
    for (const status of ["DRAFT", "UPLOADING", "PREPARING"]) {
      expect(needsSuperAdminAttention(status)).toBe(true);
      expect(SUPER_ADMIN_ACTION_GUIDANCE[status]).toBeTruthy();
    }
  });

  it("counts QC, rights and licensing review states as pending decisions", () => {
    for (const status of ["QC_REVIEW", "RIGHTS_REVIEW", "LICENSING_READY"]) {
      expect(needsSuperAdminAttention(status)).toBe(true);
      expect(SUPER_ADMIN_ACTION_GUIDANCE[status]).toBeTruthy();
    }
  });

  it("does not count live/completed or commercial states as operational blockers", () => {
    for (const status of ["LIVE_FOR_BUYERS", "IN_NEGOTIATION", "LICENSED", "DELIVERED", "ARCHIVED"]) {
      expect(needsSuperAdminAttention(status)).toBe(false);
    }
  });
});
