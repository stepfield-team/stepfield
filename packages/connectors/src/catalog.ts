import type { ProviderCategory, ProviderId } from "@stepfield/contracts";

export interface ProviderCatalogEntry {
  id: ProviderId;
  name: string;
  category: ProviderCategory;
  status: "live" | "planned";
  authKind: "token" | "oauth" | "github_app" | "webhook";
  leastPrivilegeScopes: readonly string[];
  tokenLabel: string;
  tokenHint: string;
  supportsTeamId?: boolean;
  supportsWebhookSecret?: boolean;
  note: string;
}

export const PROVIDER_CATALOG: readonly ProviderCatalogEntry[] = [
  {
    id: "github",
    name: "GitHub",
    category: "source",
    status: "live",
    authKind: "github_app",
    leastPrivilegeScopes: ["contents:read", "deployments:read", "actions:read", "checks:read"],
    tokenLabel: "GitHub fine-grained token or installation token",
    tokenHint: "Read-only repository, deployment, and Actions run scopes.",
    supportsWebhookSecret: true,
    note: "Links every deploy, error spike, and rollback proposal back to exact commit SHAs.",
  },
  {
    id: "vercel",
    name: "Vercel",
    category: "hosting",
    status: "live",
    authKind: "oauth",
    leastPrivilegeScopes: ["projects:read", "deployments:read", "logs:read", "deployments:rollback (approval-gated)"],
    tokenLabel: "Vercel access token",
    tokenHint: "Scoped to the team or personal account hosting your projects.",
    supportsTeamId: true,
    supportsWebhookSecret: true,
    note: "Syncs projects, preview/prod deployments, runtime build events, and approved rollbacks.",
  },
  {
    id: "cloudflare_dns",
    name: "Cloudflare DNS",
    category: "dns",
    status: "live",
    authKind: "oauth",
    leastPrivilegeScopes: ["Zone:DNS:Read", "Zone:Zone:Read"],
    tokenLabel: "Cloudflare DNS-only API token",
    tokenHint: "Strictly Zone DNS Read only. Never request Workers, R2, or Billing scopes.",
    note: "Monitors A, AAAA, CNAME, TXT records and SSL drift — strictly DNS management only.",
  },
  {
    id: "render",
    name: "Render",
    category: "hosting",
    status: "live",
    authKind: "token",
    leastPrivilegeScopes: ["services:read", "deploys:read", "logs:read"],
    tokenLabel: "Render API key",
    tokenHint: "Scoped Render workspace API key.",
    note: "Service health, deploy timelines, and rollback triggers.",
  },
  {
    id: "railway",
    name: "Railway",
    category: "hosting",
    status: "live",
    authKind: "oauth",
    leastPrivilegeScopes: ["project:read", "deployment:read", "logs:read"],
    tokenLabel: "Railway API token",
    tokenHint: "Workspace or project-scoped token, or Railway OAuth.",
    note: "Project topology, builds, and environment diff parity.",
  },
  {
    id: "fly",
    name: "Fly.io",
    category: "hosting",
    status: "live",
    authKind: "token",
    leastPrivilegeScopes: ["apps:read", "machines:read", "logs:read"],
    tokenLabel: "Fly.io deploy/read token",
    tokenHint: "Scoped Macaroon token (`fly tokens org` / `deploy`).",
    note: "Machines status, regional placement, and release tracking.",
  },
  {
    id: "netlify",
    name: "Netlify",
    category: "hosting",
    status: "live",
    authKind: "oauth",
    leastPrivilegeScopes: ["sites:read", "deploys:read"],
    tokenLabel: "Netlify personal access token",
    tokenHint: "Netlify OAuth or account personal access token.",
    note: "Frontend site builds, deploy previews, and domain checks.",
  },
  {
    id: "supabase",
    name: "Supabase",
    category: "data",
    status: "live",
    authKind: "oauth",
    leastPrivilegeScopes: ["projects:read", "logs:read"],
    tokenLabel: "Supabase management token",
    tokenHint: "Management API OAuth 2.1 or `sbp_` token.",
    note: "Postgres health, connection pressure, and branch status.",
  },
  {
    id: "neon",
    name: "Neon",
    category: "data",
    status: "live",
    authKind: "token",
    leastPrivilegeScopes: ["projects:read", "branches:read", "metrics:read"],
    tokenLabel: "Neon API key",
    tokenHint: "Organization or personal Neon API key.",
    note: "Serverless Postgres branches, compute usage, and latency.",
  },
  {
    id: "upstash",
    name: "Upstash",
    category: "data",
    status: "live",
    authKind: "token",
    leastPrivilegeScopes: ["redis:read", "metrics:read"],
    tokenLabel: "Upstash management API key",
    tokenHint: "Requires account email + Developer API key (HTTP Basic Auth).",
    note: "Redis throughput, evictions, and memory headroom.",
  },
  {
    id: "inngest",
    name: "Inngest",
    category: "jobs",
    status: "live",
    authKind: "token",
    leastPrivilegeScopes: ["runs:read", "events:read"],
    tokenLabel: "Inngest API key",
    tokenHint: "API key (`sk-inn-api-...`) or signing key (`signkey-...`).",
    note: "Durable function runs, retries, and queue backlog visibility.",
  },
  {
    id: "trigger_dev",
    name: "Trigger.dev",
    category: "jobs",
    status: "live",
    authKind: "token",
    leastPrivilegeScopes: ["runs:read", "tasks:read"],
    tokenLabel: "Trigger.dev secret key",
    tokenHint: "Environment secret key (`tr_*_sk_...`) or PAT + Project Ref.",
    note: "Background task failures correlated to active releases.",
  },
  {
    id: "sentry",
    name: "Sentry",
    category: "observability",
    status: "live",
    authKind: "oauth",
    leastPrivilegeScopes: ["project:read", "event:read", "org:read"],
    tokenLabel: "Sentry auth token",
    tokenHint: "Sentry Public Integration OAuth or internal token.",
    note: "Error spikes and regressions tied to commit SHAs.",
  },
  {
    id: "better_stack",
    name: "Better Stack",
    category: "observability",
    status: "live",
    authKind: "token",
    leastPrivilegeScopes: ["monitors:read", "incidents:read"],
    tokenLabel: "Better Stack API token",
    tokenHint: "Team-scoped token (or global token + Team ID).",
    supportsTeamId: true,
    note: "Uptime monitors, TLS expiry alerts, and incident sync.",
  },
  {
    id: "posthog",
    name: "PostHog",
    category: "analytics",
    status: "live",
    authKind: "oauth",
    leastPrivilegeScopes: ["query:read", "event_definitions:read"],
    tokenLabel: "PostHog personal API key",
    tokenHint: "PostHog OAuth 2.0 or read-scoped personal API key.",
    note: "Product traffic spikes correlated with spend and error rates.",
  },
  {
    id: "google_analytics",
    name: "Google Analytics",
    category: "analytics",
    status: "live",
    authKind: "oauth",
    leastPrivilegeScopes: ["analytics.readonly"],
    tokenLabel: "Google Analytics OAuth 2.0",
    tokenHint: "Connects via Google OAuth (`analytics.readonly`).",
    note: "Traffic trend correlation across release windows.",
  },
  {
    id: "resend",
    name: "Resend",
    category: "email",
    status: "live",
    authKind: "oauth",
    leastPrivilegeScopes: ["domains:read", "emails:read"],
    tokenLabel: "Resend API key",
    tokenHint: "Resend OAuth 2.1 or scoped API key.",
    note: "Transactional email delivery health and bounce anomalies.",
  },
] as const;

export function getProviderCatalogEntry(
  provider: ProviderId,
): ProviderCatalogEntry {
  const entry = PROVIDER_CATALOG.find((p) => p.id === provider);
  if (!entry) {
    throw new Error(`Unknown Stepfield provider: ${provider}`);
  }
  return entry;
}
