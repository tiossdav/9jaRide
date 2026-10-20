import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Figtree, Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";
import { SITE } from "@/lib/site";
import { Monitoring } from "@/components/Monitoring";

const bricolage = Bricolage_Grotesque({ subsets: ["latin"], weight: ["600", "800"], variable: "--font-bricolage", display: "swap" });
const figtree = Figtree({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-figtree", display: "swap" });
const jakarta = Plus_Jakarta_Sans({ subsets: ["latin"], weight: ["500", "600", "700", "800"], variable: "--font-jakarta", display: "swap" });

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
