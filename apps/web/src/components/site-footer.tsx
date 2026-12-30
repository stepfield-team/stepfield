"use client";

import Link from "next/link";
import { StepfieldLogo } from "@stepfield/ui/logo";
import { CONSOLE_SIGN_UP_URL } from "@/lib/urls";

const FOOTER_COLUMNS = [
  {
    title: "Platform",
    links: [
      { label: "Platform overview", href: "/platform" },
      { label: "Remote MCP", href: "/mcp" },
      { label: "Integrations", href: "/integrations" },
      { label: "Live infra board", href: "/#hero-section" },
    ],
  },
  {
    title: "Observability",
    links: [
      { label: "Live logs & analytics", href: "/#platform" },
      { label: "Release correlation", href: "/#how-it-works" },
      { label: "Read-only safety", href: "/#rollout" },
    ],
  },
  {
    title: "Access",
    links: [
      { label: "Pricing", href: "/pricing" },
      { label: "FAQ", href: "/#faq" },
      { label: "Connect your stack", href: CONSOLE_SIGN_UP_URL },
    ],
  },
  {
    title: "Resources",
    links: [
      { label: "Blog", href: "/blog" },
      { label: "Changelog", href: "/changelog" },
      { label: "Contact", href: "/contact" },
      { label: "Privacy Policy", href: "/privacy" },
      { label: "Terms of Service", href: "/terms" },
      { label: "Refund Policy", href: "/refund" },
    ],
  },
] as const;

export function SiteFooter() {
  return (
    <footer className="pt-20 pb-16 sm:pt-24 sm:pb-14">
      <div className="mx-auto w-full max-w-300 px-5 sm:px-8 lg:px-10">
        <div className="grid gap-12 border-t border-border pt-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
          <div>
            <Link
              href="/"
              aria-label="Stepfield home"
              className="inline-flex items-center rounded-full text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
            >
              <StepfieldLogo markSize={22} />
            </Link>
            <p className="mt-5 max-w-70 text-[15px] leading-relaxed text-muted-foreground">
              The strictly read-only analytical base for live software production. Follow
              the release.
            </p>
          </div>

          <nav
            aria-label="Footer"
            className="grid grid-cols-2 gap-x-6 gap-y-10 sm:grid-cols-4"
          >
            {FOOTER_COLUMNS.map((col) => (
              <div key={col.title}>
                <p className="text-sm font-medium text-foreground">{col.title}</p>
                <ul className="mt-4 flex flex-col gap-3">
                  {col.links.map((link) => (
                    <li key={link.label}>
                      {link.href === CONSOLE_SIGN_UP_URL ? (
                        <a
                          href={CONSOLE_SIGN_UP_URL}
                          className="rounded-sm text-left text-[15px] text-muted-foreground transition-colors duration-200 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
                        >
                          <span className="sm:hidden">Connect stack</span>
                          <span className="hidden sm:inline">Connect your stack</span>
                        </a>
                      ) : (
                        <Link
                          href={link.href}
                          className="rounded-sm text-[15px] text-muted-foreground transition-colors duration-200 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
                        >
                          {link.label}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>

        <div className="mt-16 flex flex-col-reverse gap-4 sm:mt-20 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">
            © 2026 Stepfield. Follow the release.
          </p>
          <p className="font-mono text-xs text-muted-foreground">
            stepfield.dev
          </p>
        </div>
      </div>
    </footer>
  );
}
