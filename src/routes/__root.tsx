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
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "application-name", content: APP_NAME },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" },
      { name: "apple-mobile-web-app-title", content: APP_NAME },
      { title: "Crayons Bridge — Your film. A confirmed stage. Worldwide buyers." },
      { name: "robots", content: "index, follow" },
      { name: "theme-color", content: "#0b1220" },
      {
        name: "description",
        content:
          "Crayons Bridge — your film, a confirmed stage, worldwide buyers. Content that meets our criteria, after review and agreement, streams on Crayons Loop and is offered for licence to buyers and investors worldwide. Story ₹999/submission.",
      },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "Crayons Bridge" },
      {
        property: "og:title",
        content: "Crayons Bridge — Your film. A confirmed stage. Worldwide buyers.",
      },
      {
        property: "og:description",
        content:
          "Bridge is the confirmed streaming stage for content that meets our criteria: Crayons Loop for viewers, licence sales to buyers and investors worldwide. Jananam 1947 · Pranayam 1947 · Malayalakkara Residency.",
      },
      { property: "og:url", content: "https://bridge.crayonspictures.in/" },
      {
        property: "og:image",
        content: "https://bridge.crayonspictures.in/api/public/og.jpg?v=20261219c",
      },
      {
        property: "og:image:secure_url",
        content: "https://bridge.crayonspictures.in/api/public/og.jpg?v=20261219c",
      },
      { property: "og:image:type", content: "image/jpeg" },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      {
        property: "og:image:alt",
        content:
          "Crayons Bridge — Your film. A confirmed stage. Worldwide buyers. Story ₹999/submission, finished film review, watch on CrayonsLoop ₹99/48h, with posters for Jananam 1947, Pranayam 1947 and Malayalakkara Residency.",
      },
      { name: "twitter:card", content: "summary_large_image" },
      {
        name: "twitter:title",
        content: "Crayons Bridge — Your film. A confirmed stage. Worldwide buyers.",
      },
      {
        name: "twitter:description",
        content:
          "A confirmed stage for your film: Loop streaming plus licence sales to buyers and investors worldwide, after review and agreement.",
      },
      {
        name: "twitter:image",
        content: "https://bridge.crayonspictures.in/api/public/og.jpg?v=20261219c",
      },
      {
        name: "twitter:image:alt",
        content:
          "Crayons Bridge share card with Jananam 1947, Pranayam 1947 and Malayalakkara Residency posters.",
      },
    ],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "Organization",
              "@id": "https://bridge.crayonspictures.in/#organization",
              name: "Crayons Pictures",
              legalName: "StreamVista OPC Pvt Ltd",
              url: "https://bridge.crayonspictures.in/",
              logo: "https://bridge.crayonspictures.in/logo/crayons-bridge-logo-3d.png",
              sameAs: ["https://crayonsloop.in/"],
              contactPoint: { "@type": "ContactPoint", contactType: "business enquiries", url: "https://bridge.crayonspictures.in/contact" },
            },
            {
              "@type": "WebSite",
              "@id": "https://bridge.crayonspictures.in/#website",
              name: "Crayons Bridge",
              url: "https://bridge.crayonspictures.in/",
              publisher: { "@id": "https://bridge.crayonspictures.in/#organization" },
              description: "Film submission, worldwide licensing and media services. Your film. A confirmed stage. Worldwide buyers.",
            },
          ],
        }),
      },
    ],
    links: [
      { rel: "canonical", href: "https://bridge.crayonspictures.in/" },
      { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
      { rel: "apple-touch-icon", href: "/logo/crayons-bridge-logo-3d.png" },
      { rel: "manifest", href: "/site.webmanifest" },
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
