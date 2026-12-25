import type { Metadata } from "next";
import Link from "next/link";
import { BurnHeading } from "@/components/burn-heading";

export const metadata: Metadata = {
  title: "Terms of Service",
  description:
    "Terms governing use of stepfield.dev and the Stepfield production operating layer.",
};

const SECTIONS = [
  {
    title: "1. Service overview",
    body: "Stepfield (stepfield.dev) provides product information and interactive sample previews. Account authentication, read-only provider integrations, analytics, and Remote MCP access operate inside the Stepfield console (console.stepfield.dev).",
  },
  {
    title: "2. Pricing & billing",
    body: "Pricing listed on stepfield.dev (Starter $0, Pro $19/mo or $15/mo billed yearly, Team $59/mo or $47/mo billed yearly) is listed in USD. No payment card is required to start on Starter. For invoices, plan changes, or billing questions, email billing@stepfield.dev.",
  },
  {
    title: "3. Strictly read-only architecture",
    body: "Stepfield operates strictly as a read-only analytical and topology control plane. Stepfield never requests write permissions or environment variable access from connected third-party accounts, and users retain full operational responsibility for any changes they apply directly in their own cloud providers.",
  },
  {
    title: "4. Questions & updates",
    body: "These terms may be updated as Stepfield evolves. Product support questions can be sent to support@stepfield.dev, security reports to security@stepfield.dev, and general inquiries to hello@stepfield.dev.",
  },
];

export default function TermsPage() {
  return (
    <section aria-labelledby="terms-title" className="pt-32 pb-24 sm:pt-40 sm:pb-32">
      <div className="mx-auto w-full max-w-205 px-5 sm:px-8 lg:px-10">
        <h1
          id="terms-title"
          className="text-[clamp(2.2rem,4.2vw,3.3rem)] leading-[1.06] font-medium tracking-[-0.036em] text-foreground"
        >
          <BurnHeading trigger="load" delayMs={80} text="Terms of Service" />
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
          <Link href="/privacy" className="text-foreground underline decoration-white/30 underline-offset-4 hover:decoration-white">
            Privacy Policy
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
