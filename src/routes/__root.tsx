import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { AuthProvider } from "@/lib/auth/provider";
import { useBridgeRealtimeRefresh } from "@/lib/bridge/use-bridge-realtime-refresh";
import { Toaster } from "sonner";
import { Analytics } from "@vercel/analytics/react";
import appCss from "../styles.css?url";

const APP_NAME = "Crayons Bridge";

function BridgeRealtimeSync() {
  const realtime = useBridgeRealtimeRefresh();
  if (realtime.status === "connected") return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-center text-xs text-amber-200"
    >
      {realtime.status === "connecting"
        ? "Connecting live workspace updates…"
        : realtime.status === "error"
          ? "Live updates are unavailable. Refresh to load the latest saved records."
          : "Live updates are offline. Reconnecting to the saved workspace state…"}
    </div>
  );
}
const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, retry: 1 } },
});

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: APP_NAME },
      { name: "theme-color", content: "#0b0a09" },
      {
        name: "description",
        content:
          "Crayons Bridge — film rights, licensing, media preparation and secure delivery for film owners, studios and content buyers.",
      },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "Crayons Bridge" },
      { property: "og:title", content: "Crayons Bridge" },
      {
        property: "og:description",
        content:
          "Prepare film content, organise rights, manage licensing discussions and securely deliver approved media with Crayons Bridge from StreamVista OPC Pvt Ltd.",
      },
      { property: "og:url", content: "https://crayonspictures.in/" },
      { property: "og:image", content: "https://crayonspictures.in/og.jpg" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "Crayons Bridge" },
      {
        name: "twitter:description",
        content:
          "Film rights, licensing, media services and authorised delivery with Crayons Bridge.",
      },
      { name: "twitter:image", content: "https://crayonspictures.in/og.jpg" },
    ],
    links: [
      { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
      { rel: "stylesheet", href: appCss },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,600;9..144,700&family=IBM+Plex+Sans:wght@400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap",
      },
    ],
  }),
  component: () => (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body className="bg-bg text-fg antialiased">
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <BridgeRealtimeSync />
            <Outlet />
            <Toaster theme="dark" position="bottom-center" />
          </AuthProvider>
        </QueryClientProvider>
        <Analytics />
        <Scripts />
      </body>
    </html>
  ),
});
