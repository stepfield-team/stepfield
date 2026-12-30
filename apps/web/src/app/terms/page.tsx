import type { Metadata } from "next";
import { LegalDocumentView, type LegalSection } from "@/components/legal-document-view";

export const metadata: Metadata = {
  title: "Terms of Service",
  description:
    "Terms governing use of stepfield.dev, the Stepfield Console, read-only cloud connectors, and Remote MCP.",
};

const TERMS_SECTIONS: readonly LegalSection[] = [
  {
    id: "agreement",
    tocLabel: "Introduction & acceptance",
    title: "1. Introduction & acceptance",
    paragraphs: [
      "These Terms of Service govern your access to and use of the Stepfield website (stepfield.dev), the Stepfield Console (console.stepfield.dev), the Stepfield API (api.stepfield.dev), and the Stepfield Remote MCP endpoint (api.stepfield.dev/mcp) (collectively, the \"Service\").",
      "By creating an account, connecting a workspace, or using the Service, you agree to these Terms and our Privacy Policy. If you use Stepfield on behalf of an organization, you represent that you have authority to bind that organization to these Terms.",
    ],
  },
  {
    id: "service-overview",
    tocLabel: "Service overview",
    title: "2. Service overview",
    paragraphs: [
      "Stepfield provides a strictly read-only production intelligence, infrastructure topology, and unified analytics platform. You connect your existing hosting, source, DNS, database, job, observability, analytics, and email accounts using minimal read-only scopes to inspect live deployments, redacted logs, metrics, and spend in one workspace.",
      "Public previews and interactive mockups on stepfield.dev are illustrative samples provided for product evaluation.",
    ],
  },
  {
    id: "read-only-responsibility",
    tocLabel: "Read-only architecture",
    title: "3. Strictly read-only architecture & customer responsibility",
    paragraphs: [
      "Stepfield does not host your production workloads, does not modify your third-party cloud infrastructure, and never requests write permissions or environment variable access from connected providers.",
    ],
    bullets: [
      {
        label: "Your infrastructure stays yours",
        text: "All applications, databases, caches, DNS zones, and repositories remain inside your own third-party accounts.",
      },
      {
        label: "Operational decisions",
        text: "You remain solely responsible for any code changes, deployments, rollbacks, DNS edits, or configuration updates you apply in your own providers—whether informed by Stepfield dashboards, AI production insights, or Remote MCP queries.",
      },
      {
        label: "Least-privilege tokens",
        text: "You agree to supply scoped read-only tokens or OAuth grants in accordance with our integration guides and never deliberately upload unrelated administrative secrets.",
      },
    ],
  },
  {
    id: "accounts-access",
    tocLabel: "Accounts & security",
    title: "4. Accounts, workspaces & access security",
    paragraphs: [
      "You are responsible for maintaining the confidentiality of your login credentials, passkeys, two-factor recovery codes, workspace API keys, and OAuth 2.1 Remote MCP sessions.",
      "Organization owners and administrators control workspace membership, role permissions, connected providers, and Remote MCP access. Notify us promptly at security@stepfield.dev if you suspect unauthorized access to your workspace.",
    ],
  },
  {
    id: "plans-billing",
    tocLabel: "Plans & billing",
    title: "5. Plans, pricing & billing",
    paragraphs: [
      "Stepfield offers transparent workspace plans listed in USD on stepfield.dev/pricing. No payment card is required to get started on Starter.",
    ],
    table: {
      headers: ["Plan", "Monthly", "Yearly (per month)", "Notes"],
      rows: [
        ["Starter", "$0", "$0", "No card required; core read-only workspace"],
        ["Pro", "$19", "$15", "7-day free trial for first-time workspaces"],
        ["Team", "$59", "$47", "7-day free trial; multi-member RBAC & extended audit"],
      ],
    },
    note: "Paid subscriptions are processed by Dodo Payments (Merchant of Record) and renew automatically unless canceled prior to renewal. Eligible first-time charges may be refunded within 7 calendar days under our Refund Policy at stepfield.dev/refund. For invoices, plan changes, or billing inquiries, email billing@stepfield.dev.",
  },
  {
    id: "acceptable-use",
    tocLabel: "Acceptable use",
    title: "6. Acceptable use",
    paragraphs: [
      "You agree not to misuse the Service or interfere with its normal operation. Prohibited activities include:",
    ],
    bullets: [
      {
        text: "Connecting third-party accounts or infrastructure that you do not own or lack authorization to inspect.",
      },
      {
        text: "Attempting to bypass authentication, tenant isolation, rate limits, or read-only Remote MCP tool restrictions.",
      },
      {
        text: "Probing, scraping, or overloading api.stepfield.dev or third-party provider APIs through automated abuse of Stepfield sync jobs.",
      },
      {
        text: "Using the Service for unlawful activity or to violate the terms of connected cloud providers.",
      },
    ],
  },
  {
    id: "third-party-providers",
    tocLabel: "Third-party integrations",
    title: "7. Third-party cloud providers & APIs",
    paragraphs: [
      "Stepfield integrates with independent third-party platforms (such as GitHub, Vercel, Render, Railway, Fly.io, Netlify, Coolify, Cloudflare, Supabase, Neon, Upstash, Inngest, Trigger.dev, Sentry, Better Stack, PostHog, Google Analytics, and Resend).",
      "Availability, API rate limits, and data accuracy returned by those platforms are governed by your separate agreements with each provider. Stepfield is not responsible for outages, schema changes, or billing charges incurred inside third-party providers.",
    ],
  },
  {
    id: "ip-feedback",
    tocLabel: "Intellectual property",
    title: "8. Intellectual property & feedback",
    paragraphs: [
      "You retain all ownership rights to your infrastructure, source code, operational data, and workspace configuration. You grant Stepfield a limited license to process synced metadata solely to operate and display the Service for your workspace.",
      "Stepfield retains all rights, title, and interest in the Stepfield platform, user interface, connectors, documentation, and trademarks. If you share product suggestions or feedback, we may incorporate them into Stepfield without obligation.",
    ],
  },
  {
    id: "disclaimers-liability",
    tocLabel: "Disclaimers & liability",
    title: "9. Disclaimers & limitation of liability",
    paragraphs: [
      "The Service is provided on an \"as is\" and \"as available\" basis without warranties of any kind, whether express or implied, including implied warranties of merchantability, fitness for a particular purpose, or uninterrupted availability.",
      "To the maximum extent permitted by law, Stepfield shall not be liable for indirect, incidental, special, consequential, or punitive damages, or for loss of profits, data, or production uptime arising from your use of the Service or reliance on synced third-party telemetry.",
    ],
  },
  {
    id: "termination-updates",
    tocLabel: "Termination & contact",
    title: "10. Termination, updates & contact",
    paragraphs: [
      "You may stop using Stepfield, revoke provider connections, or delete your workspace at any time. We may suspend or terminate access if required to protect platform security or address material breaches of these Terms.",
      "We may revise these Terms as Stepfield evolves and will post the updated effective date at the top of this page. Continued use of the Service after updates take effect constitutes acceptance of the revised Terms.",
    ],
    table: {
      headers: ["Topic", "Contact"],
      rows: [
        ["Product support", "support@stepfield.dev"],
        ["Billing & invoices", "billing@stepfield.dev"],
        ["Security & privacy", "security@stepfield.dev"],
        ["General inquiries", "hello@stepfield.dev"],
      ],
    },
  },
];

export default function TermsPage() {
  return (
    <LegalDocumentView
      breadcrumbLabel="Terms of Service"
      title="Terms of Service"
      coverTitle="Terms of Service"
      lastUpdated="December 30, 2026"
      scopeLabel="stepfield.dev & Console"
      palette="cobalt-steel"
      seed={4.1}
      intro="Welcome to Stepfield. These Terms govern your use of our website, strictly read-only production console, cloud integrations, and OAuth 2.1 Remote MCP endpoint."
      sections={TERMS_SECTIONS}
      companionHref="/privacy"
      companionLabel="Privacy Policy"
      companionDescription="Learn how Stepfield encrypts read-only credentials, redacts logs, and protects your workspace data."
    />
  );
}
