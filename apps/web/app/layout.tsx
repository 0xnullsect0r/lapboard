import type { Metadata, Viewport } from "next";
import { Fira_Mono, Fira_Sans, Fira_Sans_Condensed } from "next/font/google";
import "./globals.css";

// One family, three cuts: Fira Sans for the interface, Fira Sans Condensed for
// timing numerals (the overlay video uses it too), Fira Mono for ids and coordinates.
const sans = Fira_Sans({ subsets: ["latin"], variable: "--font-fira-sans", weight: ["400", "500", "600", "700"] });
const condensed = Fira_Sans_Condensed({ subsets: ["latin"], variable: "--font-fira-condensed", weight: ["500", "600", "700"] });
const mono = Fira_Mono({ subsets: ["latin"], variable: "--font-fira-mono", weight: ["400", "500"] });

export const metadata: Metadata = {
  title: "Lapboard",
  description: "Lap times, sectors and overlay videos from TrackAddict sessions",
  robots: { index: false, follow: false },
  icons: { icon: [{ url: "/icon.svg", type: "image/svg+xml" }, { url: "/favicon.ico", sizes: "48x48" }], apple: "/apple-touch-icon.png" },
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0c0e11" },
    { media: "(prefers-color-scheme: light)", color: "#f5f6f8" },
  ],
  viewportFit: "cover",
};

export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${condensed.variable} ${mono.variable}`} suppressHydrationWarning>
      <body className="min-h-dvh" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
