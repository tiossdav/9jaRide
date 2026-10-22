import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { SITE } from "@/lib/site";
import { Monitoring } from "@/components/Monitoring";

// Fonts come from npm packages (@fontsource-variable/*), not from Google at build time, so the build needs no network.
const bricolage = localFont({ src: "../../node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2", weight: "200 800", variable: "--font-bricolage", display: "swap" });
const figtree = localFont({ src: "../../node_modules/@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2", weight: "300 900", variable: "--font-figtree", display: "swap" });
const jakarta = localFont({ src: "../../node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2", weight: "200 800", variable: "--font-jakarta", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: { default: "9jaRide | Move Freely. Move Smart.", template: "%s | 9jaRide" },
  description: SITE.description,
  applicationName: SITE.name,
  keywords: ["ride hailing Nigeria", "9jaRide", "taxi app Nigeria", "drive and earn Lagos", "book a ride Lagos"],
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    url: SITE.url,
    siteName: SITE.name,
    title: "9jaRide | Move Freely. Move Smart.",
    description: SITE.description,
    locale: "en_NG",
  },
  twitter: { card: "summary_large_image", title: "9jaRide | Move Freely. Move Smart.", description: SITE.description },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = { themeColor: "#06130c", width: "device-width", initialScale: 1 };

const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      name: SITE.fullName,
      url: SITE.url,
      logo: `${SITE.url}/images/logo.png`,
      email: SITE.email,
      areaServed: "NG",
    },
    { "@type": "WebSite", name: SITE.name, url: SITE.url, inLanguage: "en-NG" },
    {
      "@type": "MobileApplication",
      name: "9jaRide",
      operatingSystem: "ANDROID, IOS",
      applicationCategory: "TravelApplication",
      description: SITE.description,
    },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // suppressHydrationWarning: a tiny script on the apply page adds data-signed-in to <html> before React starts (app/drive/apply/page.tsx); that one attribute is expected to differ
  return (
    <html lang="en-NG" suppressHydrationWarning className={`${bricolage.variable} ${figtree.variable} ${jakarta.variable}`}>
      <body>
        <Monitoring />
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded focus:bg-neon focus:px-4 focus:py-2 focus:font-bold focus:text-night"
        >
          Skip to content
        </a>
        {children}
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      </body>
    </html>
  );
}
