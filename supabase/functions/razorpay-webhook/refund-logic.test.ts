import { assertEquals } from "jsr:@std/assert@1";
import { reconcileProcessedRefunds } from "./refund-logic.ts";

Deno.test("full processed refund revokes rental eligibility", () => {
  assertEquals(
    reconcileProcessedRefunds(
      [{ id: "rfnd_full1", status: "processed", amount: 9900 }],
      "rfnd_full1",
      9900,
      9900,
    ),
    { valid: true, processedTotal: 9900, fullyRefunded: true },
  );
});

Deno.test("partial refund does not revoke rental eligibility", () => {
  assertEquals(
    reconcileProcessedRefunds(
      [{ id: "rfnd_part1", status: "processed", amount: 2500 }],
      "rfnd_part1",
      2500,
      9900,
    ),
    { valid: true, processedTotal: 2500, fullyRefunded: false },
  );
});

Deno.test("multiple partial refunds are accumulated and deduplicated by refund ID", () => {
  assertEquals(
    reconcileProcessedRefunds(
      [
        { id: "rfnd_part1", status: "processed", amount: 4000 },
        { id: "rfnd_part1", status: "processed", amount: 4000 },
        { id: "rfnd_part2", status: "processed", amount: 5900 },
        { id: "rfnd_pending", status: "pending", amount: 1000 },
      ],
      "rfnd_part2",
      5900,
      9900,
    ),
    { valid: true, processedTotal: 9900, fullyRefunded: true },
  );
});

Deno.test("refund total above captured amount is rejected", () => {
  assertEquals(
    reconcileProcessedRefunds(
      [
        { id: "rfnd_part1", status: "processed", amount: 7000 },
        { id: "rfnd_part2", status: "processed", amount: 4000 },
      ],
      "rfnd_part2",
      4000,
      9900,
    ),
    {
      valid: false,
      processedTotal: 11000,
      fullyRefunded: false,
      reason: "refund_total_exceeds_payment",
    },
  );
});

Deno.test("a refund absent from Razorpay's processed list is rejected", () => {
  assertEquals(
    reconcileProcessedRefunds(
      [{ id: "rfnd_other", status: "processed", amount: 9900 }],
      "rfnd_current",
      9900,
      9900,
    ),
    {
      valid: false,
      processedTotal: 0,
      fullyRefunded: false,
      reason: "current_refund_not_confirmed",
    },
  );
});


Deno.test("current webhook refund amount must match Razorpay processed refund history", () => {
  assertEquals(
    reconcileProcessedRefunds(
      [{ id: "rfnd_current", status: "processed", amount: 2500 }],
      "rfnd_current",
      3000,
      9900,
    ),
    {
      valid: false,
      processedTotal: 0,
      fullyRefunded: false,
      reason: "current_refund_amount_mismatch",
    },
  );
});
