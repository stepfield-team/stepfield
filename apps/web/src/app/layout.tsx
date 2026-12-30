import type { Metadata, Viewport } from "next";
import { JetBrains_Mono, Schibsted_Grotesk } from "next/font/google";
import { LandingIntro } from "@/components/landing-intro";
import { PostHogProvider } from "@/components/posthog-provider";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import "./globals.css";

const GTM_INIT_SCRIPT = `window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());`;

const INTRO_BOOT_SCRIPT = `(function(){try{var r=document.documentElement;if(!sessionStorage.getItem("sf_intro_seen")&&!window.matchMedia("(prefers-reduced-motion: reduce)").matches){r.dataset.intro="active";setTimeout(function(){if(r.dataset.intro==="active"){try{sessionStorage.setItem("sf_intro_seen","1");}catch(e){}r.dataset.intro="exiting";setTimeout(function(){delete r.dataset.intro;},680);}},2600);}}catch(e){}})();`;

const schibsted = Schibsted_Grotesk({
  variable: "--font-schibsted",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
});

const description =
  "Stepfield is the strictly read-only analytical base for live software production. Map deployed infrastructure across clouds, inspect unified analytics and logs, and share live context over read-only Remote MCP.";

export const metadata: Metadata = {
  metadataBase: new URL("https://stepfield.dev"),
  title: {
    default: "Stepfield — Read-only production intelligence & analytics",
    template: "%s — Stepfield",
  },
  description,
  openGraph: {
    title: "Stepfield — Read-only production intelligence & analytics",
    description,
    url: "https://stepfield.dev",
    siteName: "Stepfield",
    type: "website",
  },
};

export const viewport: Viewport = {
  themeColor: "#0a0a09",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${schibsted.variable} ${jetbrainsMono.variable}`}
    >
      <head>
        <script async src="https://www.googletagmanager.com/gtm.js?id=GTM-KNS6WQLG" />
        <script dangerouslySetInnerHTML={{ __html: GTM_INIT_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: INTRO_BOOT_SCRIPT }} />
      </head>
      <body
        suppressHydrationWarning
        className="min-h-screen bg-background font-sans text-foreground antialiased"
      >
        <PostHogProvider>
          <LandingIntro />
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-100 focus:rounded-full focus:bg-foreground focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-background focus:outline-2 focus:outline-offset-2 focus:outline-accent"
          >
            Skip to content
          </a>
          <SiteHeader />
          <main id="main-content">{children}</main>
          <SiteFooter />
        </PostHogProvider>
      </body>
    </html>
  );
}
