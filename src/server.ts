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
 * Cloudflare Worker entrypoint. Resolve the Testing-only Hyperdrive binding
 * for each incoming Request and keep its SQL client isolated to that request.
 */
export default createServerEntry({
  fetch(request, opts) {
    const connectionString = resolveBridgeHyperdriveConnectionString(
      env as unknown as BridgeCloudflareEnv,
    );
    return withBridgeCloudflareRequest(request, connectionString, () =>
      handler.fetch(request, {
        ...opts,
        context: {
          ...opts.context,
          bridgeDatabase: { target: "testing" },
        },
      }),
    );
  },
});
