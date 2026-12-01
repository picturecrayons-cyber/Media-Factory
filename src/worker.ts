import handler, { createServerEntry } from "@tanstack/react-start/server-entry";
import { env } from "cloudflare:workers";
import {
  resolveBridgeHyperdriveConnectionString,
  type BridgeCloudflareEnv,
} from "./lib/bridge/cloudflare-hyperdrive-binding";
import { withBridgeCloudflareRequest } from "./lib/bridge/cloudflare-request-context";

declare module "@tanstack/react-router" {
  interface Register {
    server: {
      requestContext: {
        bridgeDatabase: {
          target: "testing";
        };
      };
    };
  }
}

/** Cloudflare-only Worker entrypoint; Vercel must not import this module. */
export default createServerEntry({
  async fetch(request, opts): Promise<Response> {
    const connectionString = resolveBridgeHyperdriveConnectionString(
      env as unknown as BridgeCloudflareEnv,
    );
    return await withBridgeCloudflareRequest(request, connectionString, async () => {
      const response = await handler.fetch(request, {
        ...opts,
        context: {
          ...opts.context,
          bridgeDatabase: { target: "testing" },
        },
      });
      return response as Response;
    });
  },
});
