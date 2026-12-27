import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { bridgeEnv } from "./env";
import { canAccessDashboard } from "./rbac";
import { requireVerifiedActor } from "./session";
import { buildLoopBusinessHeaders, loopBusinessEndpoint, LOOP_BUSINESS_BODY } from "./loop-business-core";

// Loop Business dashboard data (founder 2026-12-27): Loop viewer, payment,
// subscription, rental and streaming data lives in the Loop production DB,
// so Bridge reads it through Loop's signed server-to-server endpoint using
// the already-paired LOOP_CATALOG_SHARED_SECRET. Super Admin only, checked
// server-side here — the page gate alone never authorizes the data.

export interface LoopBusinessUser {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  joinedAt: string | null;
  lastSignInAt: string | null;
  profileComplete: boolean;
  planKey: string | null;
  planActive: boolean;
  planExpiresAt: string | null;
  rentals: number;
  voucherRedeemed?: boolean | null;
  voucherRedemptions?: number | null;
  paidPaise: number;
  streamingSeconds: number | null;
  completedFilms: number;
  lastStreamedAt: string | null;
  // Optional, rendered only if Loop sends them (phase-0 stuck-at tracking,
  // 2026-12-27). Absent today: failed payments are stored in Loop but not
  // yet surfaced in this payload, so the UI must not invent them.
  failedPayments?: number | null;
  lastFailedPaymentAt?: string | null;
  lastRentalAt?: string | null;
  voucherRedeemedAt?: string | null;
}

export interface LoopBusiness {
  generatedAt: string;
  streamingAvailable: boolean;
  totals: {
    users: number;
    profiles: number;
    activeSubscribers: number;
    subscriptionsSold: number;
    promoSubscriptions: number;
    promoRedemptions: number | null;
    rentals: number;
    activeRentals: number;
    subscriptionRevenuePaise: number;
    rentalRevenuePaise: number;
    totalRevenuePaise: number;
    streamingSeconds: number | null;
    publishedTitles: number;
    catalogueTitles: number;
  };
  planSummary: Array<{
    planKey: string;
    label: string;
    sold: number;
    promoGranted: number;
    active: number;
    revenuePaise: number;
  }>;
  users: LoopBusinessUser[];
  recentPayments: Array<{
    id: string;
    type: "subscription" | "rental";
    label: string;
    amountPaise: number;
    promo: boolean;
    at: string | null;
    userName: string;
    userEmail: string | null;
  }>;
  films: Array<{
    id: string;
    slug: string | null;
    title: string;
    language: string | null;
    year: number | null;
    published: boolean;
    rentals: number;
    rentalRevenuePaise: number;
    activeRentals: number;
    uniqueViewers: number;
    renters?: number;
    startedViewers?: number;
    streamingSeconds: number | null;
    completions: number;
    watchlistSaves: number | null;
  }>;
}

export const getLoopBusiness = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<LoopBusiness> => {
    const actor = await requireVerifiedActor(context.userId);
    if (!canAccessDashboard(actor)) throw new Error("Super admin access required");
    const secret = bridgeEnv.loopCatalogSharedSecret();
    if (!secret) throw new Error("Loop business authentication is not configured");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    let payload: { success?: boolean; business?: LoopBusiness };
    try {
      const response = await fetch(loopBusinessEndpoint(process.env.LOOP_BUSINESS_ENDPOINT), {
        method: "POST",
        headers: buildLoopBusinessHeaders(secret),
        body: LOOP_BUSINESS_BODY,
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`Loop business data unavailable (${response.status})`);
      }
      // Timer stays active until the body is fully parsed, so a stalled
      // body stream times out instead of hanging the server function.
      payload = (await response.json()) as { success?: boolean; business?: LoopBusiness };
    } finally {
      clearTimeout(timer);
    }
    if (payload?.success !== true || !payload.business?.totals) {
      throw new Error("Loop business response is invalid");
    }
    return payload.business;
  });
