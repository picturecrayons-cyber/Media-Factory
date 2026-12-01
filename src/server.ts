/**
 * Vercel / Node server entrypoint.
 *
 * Cloudflare runtime bindings are intentionally not imported here. The
 * Cloudflare build uses src/worker.ts as its Wrangler main entrypoint.
 */
import handler, { createServerEntry } from "@tanstack/react-start/server-entry";

export default createServerEntry({
  fetch(request, opts): Promise<Response> {
    return Promise.resolve(handler.fetch(request, opts));
  },
});
