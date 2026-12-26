export type ProviderId =
  | "vercel"
  | "render"
  | "railway"
  | "fly"
  | "netlify"
  | "coolify"
  | "cloudflare"
  | "github"
  | "supabase"
  | "neon"
  | "upstash"
  | "inngest"
  | "trigger"
  | "sentry"
  | "better-stack"
  | "posthog"
  | "google-analytics"
  | "resend";

export type ProviderCategory =
  | "deployment"
  | "dns-source"
  | "data"
  | "jobs"
  | "observability";

export interface Provider {
  id: ProviderId;
  name: string;
  role: string;
  category: ProviderCategory;
  method: string;
  signals: string;
}

/** 18 read-only, zero-migration connectors across hosting, self-hosted PaaS, DNS, GitHub, data, jobs, observability, and analytics. */
export const PROVIDERS: Provider[] = [
  // Deployment
  {
    id: "vercel",
    name: "Vercel",
    role: "Deployment",
    category: "deployment",
    method: "OAuth + Webhook",
    signals: "Preview and production deployments, build output, runtime logs, and Web Analytics.",
  },
  {
    id: "render",
    name: "Render",
    role: "Deployment",
    category: "deployment",
    method: "API Key + Webhook",
    signals: "Web services, background workers, deploy status, and live log streams.",
  },
  {
    id: "railway",
    name: "Railway",
    role: "Deployment",
    category: "deployment",
    method: "Scoped Token",
    signals: "Service deploys, environments, volumes, and runtime health.",
  },
  {
    id: "fly",
    name: "Fly.io",
    role: "Deployment",
    category: "deployment",
    method: "Scoped Token",
    signals: "Machines, regional rollouts, restarts, and health check streams.",
  },
  {
    id: "netlify",
    name: "Netlify",
    role: "Deployment",
    category: "deployment",
    method: "OAuth + Webhook",
    signals: "Site deploys, branch previews, build hooks, and function logs.",
  },
  {
    id: "coolify",
    name: "Coolify",
    role: "Self-hosted PaaS",
    category: "deployment",
    method: "Read-only API Token",
    signals: "Self-hosted apps, Compose stacks, databases, rolling deploys, and live container logs.",
  },

  // DNS & Source (Cloudflare strictly DNS read-only; GitHub metadata/deployments/Actions read-only)
  {
    id: "cloudflare",
    name: "Cloudflare",
    role: "DNS read-only",
    category: "dns-source",
    method: "OAuth (zone/dns read)",
    signals: "Strictly read-only DNS inspection: A, AAAA, and CNAME records, SSL verification, and domain routing.",
  },
  {
    id: "github",
    name: "GitHub",
    role: "Source metadata",
    category: "dns-source",
    method: "GitHub App (read-only)",
    signals: "Repository metadata, GitHub Deployments status, and Actions workflow runs—never Contents access.",
  },

  // Databases & Redis
  {
    id: "supabase",
    name: "Supabase",
    role: "Database",
    category: "data",
    method: "OAuth + API",
    signals: "Postgres health, pooler saturation, auth, and storage usage.",
  },
  {
    id: "neon",
    name: "Neon",
    role: "Database",
    category: "data",
    method: "API Key + Webhook",
    signals: "Serverless Postgres branches, compute scaling, and connection latency.",
  },
  {
    id: "upstash",
    name: "Upstash",
    role: "Redis & Data",
    category: "data",
    method: "Scoped Token",
    signals: "Redis hit rate, throughput, latency, and queue state tied to each release.",
  },

  // Background Jobs
  {
    id: "inngest",
    name: "Inngest",
    role: "Jobs",
    category: "jobs",
    method: "Webhook + API",
    signals: "Durable function runs, retries, step failures, and dead-letter queues.",
  },
  {
    id: "trigger",
    name: "Trigger.dev",
    role: "Jobs",
    category: "jobs",
    method: "Scoped Token",
    signals: "Background tasks, scheduled runs, retry backoffs, and execution traces.",
  },

  // Observability, Analytics & Email
  {
    id: "sentry",
    name: "Sentry",
    role: "Errors",
    category: "observability",
    method: "OAuth + Webhook",
    signals: "Exceptions and regressions traced back to the exact release SHA.",
  },
  {
    id: "better-stack",
    name: "Better Stack",
    role: "Uptime",
    category: "observability",
    method: "Webhook + API",
    signals: "Uptime monitors, incident timelines, and structured log streams.",
  },
  {
    id: "posthog",
    name: "PostHog",
    role: "Analytics",
    category: "observability",
    method: "Scoped API Key",
    signals: "Product traffic patterns and event drops before and after every release.",
  },
  {
    id: "google-analytics",
    name: "Google Analytics",
    role: "Analytics",
    category: "observability",
    method: "OAuth (read-only)",
    signals: "GA4 traffic shifts, landing-page drops, and conversion dips tied to deploys.",
  },
  {
    id: "resend",
    name: "Resend",
    role: "Email",
    category: "observability",
    method: "Webhook + API",
    signals: "Transactional email delivery health, bounce spikes, and DNS status.",
  },
];

export const AGENTS = ["Claude Code", "Codex", "Cursor"] as const;

export function provider(id: ProviderId): Provider {
  const found = PROVIDERS.find((p) => p.id === id);
  if (!found) throw new Error(`Unknown provider ${id}`);
  return found;
}
