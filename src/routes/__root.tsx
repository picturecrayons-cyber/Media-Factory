import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { AuthProvider } from "@/lib/auth/provider";
import { AppUpdateBanner } from "@/components/app-update-banner";
import { Toaster } from "sonner";
import { Analytics } from "@vercel/analytics/react";
import appCss from "../styles.css?url";

const APP_NAME = "Crayons Bridge";
const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 60_000, gcTime: 5 * 60_000, retry: 1, refetchOnWindowFocus: false } },
});

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: APP_NAME },
      { name: "theme-color", content: "#0b1220" },
      {
        name: "description",
        content:
          "Crayons Bridge — your film, the right audience. Submit a story for ₹999 per submission or a finished film for review, and reach viewers on CrayonsLoop (₹99 / 48h).",
      },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "Crayons Bridge" },
      {
        property: "og:title",
        content: "Crayons Bridge — Your film. The right audience.",
      },
      {
        property: "og:description",
        content:
          "Submit a story (₹999/submission) or a finished film for review on Crayons Bridge, and reach viewers on CrayonsLoop — watch for ₹99/48h. Jananam 1947 · Pranayam 1947 · Malayalakkara Residency.",
      },
      { property: "og:url", content: "https://bridge.crayonspictures.in/" },
      {
        property: "og:image",
        content: "https://bridge.crayonspictures.in/api/public/og.jpg?v=20261219",
      },
      { property: "og:image:type", content: "image/jpeg" },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      {
        property: "og:image:alt",
        content:
          "Crayons Bridge — Your film. The right audience. Story ₹999/submission, finished film review, watch on CrayonsLoop ₹99/48h, with posters for Jananam 1947, Pranayam 1947 and Malayalakkara Residency.",
      },
      { name: "twitter:card", content: "summary_large_image" },
      {
        name: "twitter:title",
        content: "Crayons Bridge — Your film. The right audience.",
      },
      {
        name: "twitter:description",
        content:
          "Submit a story (₹999/submission) or a finished film for review, and reach viewers on CrayonsLoop — watch for ₹99/48h.",
      },
      {
        name: "twitter:image",
        content: "https://bridge.crayonspictures.in/api/public/og.jpg?v=20261219",
      },
      {
        name: "twitter:image:alt",
        content:
          "Crayons Bridge share card with Jananam 1947, Pranayam 1947 and Malayalakkara Residency posters.",
      },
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
            <Outlet />
            <AppUpdateBanner />
            <Toaster theme="dark" position="bottom-center" />
          </AuthProvider>
        </QueryClientProvider>
        <Analytics />
        <Scripts />
      </body>
    </html>
  ),
});
