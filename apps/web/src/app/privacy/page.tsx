import type { Metadata } from "next";
import { LegalDocumentView, type LegalSection } from "@/components/legal-document-view";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "How Stepfield handles account data, strictly read-only cloud connector metadata, Remote MCP audit trails, and security.",
};

const PRIVACY_SECTIONS: readonly LegalSection[] = [
  {
    id: "overview",
    tocLabel: "Overview & scope",
    title: "1. Overview & scope",
    paragraphs: [
      "This Privacy Policy explains how Stepfield collects, uses, stores, and protects information across our public website (stepfield.dev), the Stepfield Console (console.stepfield.dev), our API (api.stepfield.dev), and our OAuth 2.1 Remote MCP endpoint (api.stepfield.dev/mcp).",
      "stepfield.dev is a static marketing website with no user accounts, databases, or server-side form storage. Account creation, workspace management, and read-only provider integrations take place exclusively inside the Stepfield Console.",
    ],
  },
  {
    id: "data-collected",
    tocLabel: "Information we collect",
    title: "2. Information we collect",
    paragraphs: [
      "We collect only the minimum information required to operate your Stepfield workspace and display live production analytics.",
    ],
    table: {
      headers: ["Category", "Examples", "Purpose"],
      rows: [
        [
          "Account & workspace",
          "Name, email address, organization slug, role, passkey/2FA status",
          "Authentication, role-based access control, and workspace administration",
        ],
        [
          "Provider metadata",
          "Service names, deployment status, commit SHAs, DNS records, regions, usage and spend totals",
          "Rendering your Project Infra Board and unified production analytics",
        ],
        [
          "Operational telemetry",
          "Redacted runtime/build log streams, uptime checks, incident timelines",
          "Live debugging and correlating incidents with releases",
        ],
        [
          "Audit & security records",
          "Timestamps, actor IDs, connector sync events, Remote MCP tool calls",
          "Workspace security visibility and append-only auditability",
        ],
      ],
    },
  },
  {
    id: "read-only-boundaries",
    tocLabel: "Strictly read-only boundaries",
    title: "3. Strictly read-only connector boundaries",
    paragraphs: [
      "Stepfield is architected from the ground up as a read-only analytical control plane. We never request write access or runtime secrets from your connected cloud accounts.",
    ],
    bullets: [
      {
        label: "Zero environment variable reads",
        text: "Stepfield connectors never fetch, store, or display your application environment variables or runtime secrets.",
      },
      {
        label: "Zero repository source contents",
        text: "GitHub connections request strictly read-only Metadata, Deployments, and Actions permissions—never repository Contents access.",
      },
      {
        label: "Cloudflare DNS-only read scope",
        text: "Cloudflare integrations are limited strictly to zone.read and dns.read for routing and SSL checks—never DNS edits, Workers, R2, or billing permissions.",
      },
      {
        label: "No destructive operations",
        text: "Stepfield exposes no deploy, rollback, restart, or delete endpoints against third-party providers.",
      },
    ],
  },
  {
    id: "credentials-encryption",
    tocLabel: "Credentials & encryption",
    title: "4. Credentials & encryption at rest",
    paragraphs: [
      "Read-only OAuth tokens and scoped provider API keys are encrypted server-side using AES-256-GCM envelope encryption with per-connection data encryption keys (DEKs), tenant-bound associated data (AAD), and rotatable key encryption keys (KEKs).",
      "Decrypted provider credentials never leave the API server. They are never returned to browsers, never embedded in frontend bundles, and never passed to AI coding agents connected over Remote MCP.",
    ],
    note: "You can disconnect or revoke any provider integration at any time from the Connections page inside your Stepfield workspace.",
  },
  {
    id: "remote-mcp",
    tocLabel: "Remote MCP & AI agents",
    title: "5. Remote MCP & coding agents",
    paragraphs: [
      "When you connect Claude Code, OpenAI Codex, or Cursor to https://api.stepfield.dev/mcp, the session authenticates via OAuth 2.1 with organization-scoped JWT claims.",
      "Connected coding agents can invoke only our 6 read-only analytical tools (topology, analytics, deployments, redacted logs, release traces, and spend summaries). Sensitive tokens and credential patterns are redacted before log streams are returned, and every tool call is logged to your workspace's append-only audit trail.",
    ],
  },
  {
    id: "analytics-cookies",
    tocLabel: "Site analytics & cookies",
    title: "6. Site analytics & cookies",
    paragraphs: [
      "We use essential session cookies on console.stepfield.dev strictly for authentication, workspace selection, and CSRF protection. Theme preferences (dark, light, or system) and compact sidebar layout settings are stored locally in your browser's localStorage.",
      "We also use aggregate web analytics on stepfield.dev and console.stepfield.dev to understand page performance and product usage. We do not sell personal data or run cross-site behavioral advertising networks.",
    ],
  },
  {
    id: "communications",
    tocLabel: "Transactional emails",
    title: "7. Emails & operational notifications",
    paragraphs: [
      "We send emails strictly to operate your account, alert your team to production incidents, or respond when you contact us directly:",
    ],
    bullets: [
      {
        label: "Authentication & invites",
        text: "Sent from auth@stepfield.dev for email verification, password resets, and workspace invitations.",
      },
      {
        label: "Incident & operational alerts",
        text: "Sent from alerts@stepfield.dev for deployment failures and production health alerts configured for your workspace.",
      },
      {
        label: "Support & billing correspondence",
        text: "Emails sent to support@stepfield.dev, billing@stepfield.dev, or hello@stepfield.dev are used solely to answer your inquiry.",
      },
    ],
  },
  {
    id: "retention-deletion",
    tocLabel: "Retention & your rights",
    title: "8. Data retention, export & deletion",
    paragraphs: [
      "We retain workspace configuration, synced deployment metadata, and analytics snapshots for as long as your workspace remains active so you can review historical trends across releases.",
      "Disconnecting a provider immediately removes its encrypted credential envelope from our vault. You may request workspace deletion, data export, or correction of your personal details at any time by writing to security@stepfield.dev.",
    ],
  },
  {
    id: "security-contact",
    tocLabel: "Updates & contact",
    title: "9. Policy updates & contact",
    paragraphs: [
      "We may update this Privacy Policy as Stepfield introduces new read-only connectors or platform capabilities. Material changes will be reflected by updating the date at the top of this page.",
      "For privacy requests, data deletion, or responsible security disclosures, email security@stepfield.dev. For general product questions, reach us at support@stepfield.dev.",
    ],
  },
];

export default function PrivacyPage() {
  return (
    <LegalDocumentView
      breadcrumbLabel="Privacy Policy"
      title="Privacy Policy"
      coverTitle="Privacy Policy"
      lastUpdated="December 26, 2026"
      scopeLabel="stepfield.dev & Console"
      palette="steel-teal"
      seed={2.4}
      intro="Stepfield is built to observe live production stacks without holding write keys or reading runtime secrets. This policy describes exactly what data we handle, how encrypted credentials stay server-side, and how you control your workspace records."
      sections={PRIVACY_SECTIONS}
      companionHref="/terms"
      companionLabel="Terms of Service"
      companionDescription="Review the rules governing your use of Stepfield, billing plans, and our read-only operational boundaries."
    />
  );
}
