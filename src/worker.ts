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

/**
 * Cloudflare-only TanStack Start entrypoint.
 *
 * Keep this module isolated from src/server.ts so the Vercel Nitro build never
 * resolves the Cloudflare runtime-only "cloudflare:workers" module.
 */
export default createServerEntry({
  async fetch(request, opts): Promise<Response> {
    const connectionString = resolveBridgeHyperdriveConnectionString(
      env as unknown as BridgeCloudflareEnv,
    );

    return withBridgeCloudflareRequest(request, connectionString, async () => {
      const response = await handler.fetch(request, {
        ...opts,
        context: {
          ...opts.context,
          bridgeDatabase: { target: "testing" },
        },
      });

      // TanStack's server entry fetch contract is Response. Keep the explicit
      // guard here so a framework contract change cannot leak a bad value.
      if (!(response instanceof Response)) {
        throw new TypeError("TanStack Start server entry did not return a Response.");
      }
      return response;
    });
  },
});
