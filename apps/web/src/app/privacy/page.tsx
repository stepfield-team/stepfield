import type { Metadata } from "next";
import Link from "next/link";
import { BurnHeading } from "@/components/burn-heading";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "How Stepfield handles contact details, scoped provider metadata, and Remote MCP audit records.",
};

const SECTIONS = [
  {
    title: "1. What this marketing site collects",
    body: "stepfield.dev is a static marketing site with no authentication, database connections, or server-side form API routes. Account creation and provider connections happen inside the Stepfield console (console.stepfield.dev).",
  },
  {
    title: "2. Strictly read-only product connectors",
    body: "Provider integrations request minimal read-only scopes only—never write permissions, never environment variables, and never repository source contents. OAuth tokens and scoped read keys stay encrypted server-side and are never passed to Claude Code, OpenAI Codex, or Cursor over Remote MCP.",
  },
  {
    title: "3. Cloudflare DNS-only read scope",
    body: "Cloudflare connections to Stepfield are limited strictly to read-only DNS inspection (zone.read and dns.read) for routing verification and SSL/TLS checks. Stepfield never requests DNS writes, Workers, R2, or broad Cloudflare account billing permissions.",
  },
  {
    title: "4. Retention, email & contact",
    body: "If you correspond with us by email, we use your contact details solely to coordinate onboarding and answer product questions. Transactional authentication emails are sent from auth@stepfield.dev, and sentinel or incident notifications are sent from alerts@stepfield.dev. For privacy inquiries, data deletion requests, or security disclosures, write to security@stepfield.dev.",
  },
];

export default function PrivacyPage() {
  return (
    <section aria-labelledby="privacy-title" className="pt-32 pb-24 sm:pt-40 sm:pb-32">
      <div className="mx-auto w-full max-w-205 px-5 sm:px-8 lg:px-10">
        <h1
          id="privacy-title"
          className="text-[clamp(2.2rem,4.2vw,3.3rem)] leading-[1.06] font-medium tracking-[-0.036em] text-foreground"
        >
          <BurnHeading trigger="load" delayMs={80} text="Privacy Policy" />
        </h1>
        <p className="mt-4 text-sm text-muted-foreground">
          Last updated: December 2026 · Stepfield (stepfield.dev)
        </p>

        <div className="mt-12 divide-y divide-white/9 border-y border-white/9">
          {SECTIONS.map((sec) => (
            <div key={sec.title} className="py-8">
              <h2 className="font-medium tracking-[-0.02em] text-foreground text-xl/snug">
                {sec.title}
              </h2>
              <p className="mt-3 text-[15px] leading-[1.68] text-pretty text-muted-foreground">
                {sec.body}
              </p>
            </div>
          ))}
        </div>

        <p className="mt-10 text-sm text-muted-foreground">
          Also review our{" "}
          <Link href="/terms" className="text-foreground underline decoration-white/30 underline-offset-4 hover:decoration-white">
            Terms of Service
          </Link>{" "}
          or reach out via{" "}
          <Link href="/contact" className="text-foreground underline decoration-white/30 underline-offset-4 hover:decoration-white">
            Contact
          </Link>
          .
        </p>
      </div>
    </section>
  );
}
