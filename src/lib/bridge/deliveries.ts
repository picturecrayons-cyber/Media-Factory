import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { assertInternalAal2 } from "@/lib/auth/assurance";
import { getSql } from "@/lib/db";
import { assertNotDevUser } from "./guards";
import { requireVerifiedActor } from "./session";
import { readDeliveryTraces } from "./delivery-traces";

export type { DeliveryTrace } from "./delivery-traces";

export const listDeliveryTraces = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    assertNotDevUser(context.userId);
    const actor = await requireVerifiedActor(context.userId);
    assertInternalAal2(actor, context.bearerToken);
    return readDeliveryTraces(actor, getSql);
  });
