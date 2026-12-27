import { createHmac } from "node:crypto";

export const LOOP_BUSINESS_PATH = "/api/bridge/business";
export const LOOP_BUSINESS_BODY = JSON.stringify({ method: "POST", path: LOOP_BUSINESS_PATH });

export function loopBusinessEndpoint(configured?: string): string {
  const value = configured?.trim();
  if (value) {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.pathname !== LOOP_BUSINESS_PATH) {
      throw new Error("Loop business endpoint is invalid");
    }
    return url.toString();
  }
  return "https://crayonsloop.in" + LOOP_BUSINESS_PATH;
}

export function buildLoopBusinessHeaders(secret: string, timestamp = String(Math.floor(Date.now() / 1000))) {
  if (!secret.trim()) throw new Error("Loop business authentication is not configured");
  const signature = createHmac("sha256", secret).update(timestamp + "." + LOOP_BUSINESS_BODY).digest("hex");
  return {
    "content-type": "application/json",
    "x-loop-timestamp": timestamp,
    "x-loop-signature": signature,
    accept: "application/json",
  };
}
