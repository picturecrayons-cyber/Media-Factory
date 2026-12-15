import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { detectRequiredWork } from "./service-pricing.ts";

test("every generated service code exists in the canonical SQL service catalogue", () => {
  const migration = readFileSync(
    new URL("../../../supabase/migrations/20261006185556_bridge_commercial_engine_20261006230000.sql", import.meta.url),
    "utf8",
  );
  const plan = detectRequiredWork({
    runtimeMinutes: 120,
    destinations: [
      { kind: "OTT", name: "OTT" },
      { kind: "APP", name: "APP" },
      { kind: "BUYER", name: "Buyer" },
      { kind: "BROADCASTER", name: "Broadcaster" },
      { kind: "STORE", name: "Store" },
      { kind: "DIGITAL_THEATRICAL", name: "Theatrical" },
    ],
    assets: [],
    subtitleLanguages: ["Hindi"],
    requestedDubbingLanguages: ["Tamil"],
    qcPassed: false,
  });
  const codes = [...new Set(plan.requiredWork.map((item) => item.serviceCode))];
  const missing = codes.filter((code) => !migration.includes(`('${code}'`));
  assert.deepEqual(missing, [], `Missing service catalogue codes: ${missing.join(", ")}`);
});
