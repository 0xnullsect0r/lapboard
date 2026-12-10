import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { token } from "@/lib/brand-colors";
import { configuredPublicUrl } from "@/lib/mail";
import "./globals.css";

// IBM Plex Mono + Plex Sans, self-hosted through @fontsource (vendor/brand/fonts.css, imported
// by globals.css). Dark only; the accent is Lapboard's (data-project="lapboard").

/**
 * One site on two addresses (lapboard.aricummings.com and lapboard.nullsect0r.dev, the same
 * instance): every page names PUBLIC_URL's address as canonical. Only the path comes from the
 * request (set by proxy.ts), never the host.
 */
export async function generateMetadata(): Promise<Metadata> {
  const base = configuredPublicUrl();
  const p = (await headers()).get("x-lb-path");
  const path = p && p.startsWith("/") && !p.startsWith("//") ? p : null;
  return { ...metadata, ...(base && path ? { alternates: { canonical: `${base}${path}` } } : {}) };
}

const metadata: Metadata = {
  title: "Lapboard",
  description: "Lap times, sectors and overlay videos from TrackAddict sessions",
  robots: { index: false, follow: false },
  icons: { icon: [{ url: "/icon.svg", type: "image/svg+xml" }, { url: "/favicon.ico", sizes: "48x48" }], apple: "/apple-touch-icon.png" },
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  themeColor: token("ink"),
  colorScheme: "dark",
  viewportFit: "cover",
};

export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-project="lapboard" suppressHydrationWarning>
      <body className="min-h-dvh" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
