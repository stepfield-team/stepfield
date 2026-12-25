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
    leastPrivilegeScopes: ["metadata:read", "deployments:read", "actions:read"],
    tokenLabel: "GitHub read-only fine-grained token",
    tokenHint: "Strictly read-only repository metadata, deployments, and Actions runs.",
    supportsWebhookSecret: true,
    note: "Links every release, deploy timeline, and incident spike back to exact repositories and commit SHAs.",
  },
  {
    id: "vercel",
    name: "Vercel",
    category: "hosting",
    status: "live",
    authKind: "oauth",
    leastPrivilegeScopes: ["projects:read", "deployments:read", "logs:read"],
    tokenLabel: "Vercel read-only access token",
    tokenHint: "Scoped to the team or personal account hosting your projects (no env var read needed).",
    supportsTeamId: true,
    supportsWebhookSecret: true,
    note: "Syncs projects, preview/production deployments, and live runtime/build logs.",
  },
  {
    id: "cloudflare_dns",
    name: "Cloudflare DNS",
    category: "dns",
    status: "live",
    authKind: "oauth",
    leastPrivilegeScopes: ["zone:read", "dns:read"],
    tokenLabel: "Cloudflare DNS read-only token",
    tokenHint: "Strictly Zone & DNS Read only. Never request Workers, R2, Billing, or DNS Write.",
    note: "Maps DNS zones, hostnames, and SSL status onto your Infra Board — strictly read-only.",
  },
  {
    id: "render",
    name: "Render",
    category: "hosting",
    status: "live",
    authKind: "token",
    leastPrivilegeScopes: ["services:read", "postgres:read", "key-value:read", "deploys:read", "logs:read"],
    tokenLabel: "Render read-only API key",
    tokenHint: "Custom read-only Render API key (exclude environment variable access).",
    note: "Maps web services, managed Postgres, Key Value caches, deploy timelines, and logs.",
  },
  {
    id: "railway",
    name: "Railway",
    category: "hosting",
    status: "live",
    authKind: "oauth",
    leastPrivilegeScopes: ["workspace:viewer", "project:viewer"],
    tokenLabel: "Railway read-only token",
    tokenHint: "Viewer-scoped Railway OAuth or workspace/project read token (no env var access).",
    note: "Discovers Railway services, Postgres/Redis datastores, deployments, and live build/runtime logs.",
  },
  {
    id: "fly",
    name: "Fly.io",
    category: "hosting",
    status: "live",
    authKind: "token",
    leastPrivilegeScopes: ["apps:read", "machines:read"],
    tokenLabel: "Fly.io read-only token",
    tokenHint: "Read-only scoped Macaroon token (`fly tokens org --read-only`).",
    note: "Maps Fly apps, machine health, and regional placement onto your Infra Board.",
  },
  {
    id: "netlify",
    name: "Netlify",
    category: "hosting",
    status: "live",
    authKind: "oauth",
    leastPrivilegeScopes: ["sites:read", "deploys:read"],
    tokenLabel: "Netlify personal access token",
    tokenHint: "Used strictly for read-only site and deploy sync inside Stepfield.",
    note: "Tracks frontend site builds, deploy previews, and production URLs.",
  },
  {
    id: "supabase",
    name: "Supabase",
    category: "data",
    status: "live",
    authKind: "oauth",
    leastPrivilegeScopes: ["projects:read", "organizations:read"],
    tokenLabel: "Supabase management token",
    tokenHint: "Read-only Supabase Management API OAuth or scoped `sbp_` token.",
    note: "Maps Postgres projects, regions, versions, and health status.",
  },
  {
    id: "neon",
    name: "Neon",
    category: "data",
    status: "live",
    authKind: "token",
    leastPrivilegeScopes: ["projects:read", "consumption:read"],
    tokenLabel: "Neon API key",
    tokenHint: "Read-only Neon key for project discovery, compute consumption, and spend estimates.",
    note: "Serverless Postgres projects, compute usage, storage, and spend telemetry.",
  },
  {
    id: "upstash",
    name: "Upstash",
    category: "data",
    status: "live",
    authKind: "token",
    leastPrivilegeScopes: ["redis:read", "metrics:read"],
    tokenLabel: "Upstash Read-Only API key",
    tokenHint: "Account email + Read-Only Developer API key (HTTP Basic Auth).",
    note: "Redis throughput, hit rates, storage, and spend tracking.",
  },
  {
    id: "inngest",
    name: "Inngest",
    category: "jobs",
    status: "live",
    authKind: "token",
    leastPrivilegeScopes: ["runs:read", "events:read"],
    tokenLabel: "Inngest read-only API key",
    tokenHint: "API key (`inngest_api_...` / `sk-inn-api-...`) or signing key (`signkey-...`).",
    note: "Durable function runs, failures, and queue backlog analytics.",
  },
  {
    id: "trigger_dev",
    name: "Trigger.dev",
    category: "jobs",
    status: "live",
    authKind: "token",
    leastPrivilegeScopes: ["runs:read", "tasks:read"],
    tokenLabel: "Trigger.dev read key",
    tokenHint: "Environment secret key (`tr_*_sk_...`) or PAT + Project Ref.",
    note: "Background task runs and failure telemetry correlated with releases.",
  },
  {
    id: "sentry",
    name: "Sentry",
    category: "observability",
    status: "live",
    authKind: "oauth",
    leastPrivilegeScopes: ["org:read", "project:read", "event:read"],
    tokenLabel: "Sentry read-only auth token",
    tokenHint: "Sentry OAuth or internal read token (`org:read`, `project:read`, `event:read`).",
    note: "Error volume spikes and regressions correlated to active releases.",
  },
  {
    id: "better_stack",
    name: "Better Stack",
    category: "observability",
    status: "live",
    authKind: "token",
    leastPrivilegeScopes: ["monitors:read", "incidents:read"],
    tokenLabel: "Better Stack read-only token",
    tokenHint: "Team-scoped read-only Uptime/Incidents API token.",
    supportsTeamId: true,
    note: "Uptime monitors, availability percentages, and incident correlation.",
  },
  {
    id: "posthog",
    name: "PostHog",
    category: "analytics",
    status: "live",
    authKind: "oauth",
    leastPrivilegeScopes: ["organization:read", "project:read", "query:read", "event_definition:read"],
    tokenLabel: "PostHog personal API key",
    tokenHint: "PostHog OAuth 2.0 or read-only personal API key.",
    note: "Product traffic trends correlated with releases, errors, and spend.",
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
    note: "Web traffic and session analytics unified across your production stack.",
  },
  {
    id: "resend",
    name: "Resend",
    category: "email",
    status: "live",
    authKind: "oauth",
    leastPrivilegeScopes: ["domains:read", "emails:read"],
    tokenLabel: "Resend API key",
    tokenHint: "Read-scoped Resend API key or OAuth connection.",
    note: "Transactional email delivery health, domains, and bounce rates.",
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
