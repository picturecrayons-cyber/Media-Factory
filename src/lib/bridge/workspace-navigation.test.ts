import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { navigationFor } from "./workspace-navigation.ts";

describe("workspace navigation role separation", () => {
  it("keeps Studio navigation focused on Production & DIT and Account", () => {
    assert.deepEqual(
      navigationFor({ accountType: "studio", internalRole: null }),
      [
        { to: "/studio", label: "Production & DIT" },
        { to: "/account", label: "Account" },
      ],
    );
  });

  it("never exposes internal or Super Admin routes to Creator, Studio, Buyer or Investor accounts", () => {
    for (const accountType of ["independent_creator", "studio", "buyer", "investor"] as const) {
      const routes = navigationFor({ accountType, internalRole: null }).map((item) => item.to);
      assert.equal(routes.some((route) => ["/dashboard", "/cms", "/admin", "/admin-cms", "/internal"].includes(route)), false);
    }
  });

  it("shows Founder Centre only for an explicitly assigned Super Admin", () => {
    const adminRoutes = navigationFor({ accountType: "studio", internalRole: "admin" }).map((item) => item.to);
    const superAdminRoutes = navigationFor({ accountType: "independent_creator", internalRole: "super_admin" }).map((item) => item.to);
    assert.equal(adminRoutes.includes("/dashboard"), false);
    assert.equal(superAdminRoutes.includes("/dashboard"), true);
  });
});
