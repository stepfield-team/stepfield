import type { ProviderCategory, ProviderId } from "@stepfield/contracts";

export type PermissionProfile = "monitor" | "deploy";
export type PrimaryAuthMethod = "github_app" | "oauth" | "token" | "api_key_pair";

export interface TokenFormGuide {
  title: string;
  description: string;
  tokenLabel: string;
  tokenPlaceholder: string;
  tokenHint: string;
  guideTitle: string;
  portalLabel: string;
  portalUrl: string;
  steps: readonly string[];
  permissionsByProfile: {
    monitor: readonly string[];
    deploy?: readonly string[];
  };
  supportsTeamId?: boolean;
  supportsWebhookSecret?: boolean;
  supportsEmail?: boolean;
  supportsProjectRef?: boolean;
  supportsOrgSlug?: boolean;
  supportsRegionUrl?: boolean;
  oauthOnly?: boolean;
  dataUsageSummary: readonly string[];
}

export interface ConnectManifest {
  id: ProviderId;
  name: string;
  category: ProviderCategory;
  status: "live" | "planned";
  primaryAuth: PrimaryAuthMethod;
  oauthSupported: boolean;
  oauthEnvHint?: string;
  oauthNote?: string;
  supportsDeployProfile: boolean;
  note: string;
  tokenForm: TokenFormGuide;
}

const DEFAULT_DATA_USAGE = [
  "Encrypted at rest with AES-256-GCM using a per-connection data key.",
  "Credentials stay strictly on the API server and are never returned to browsers or MCP clients.",
  "You can revoke or delete a connection anytime from the Connections page.",
] as const;

export const CONNECT_MANIFESTS: readonly ConnectManifest[] = [
  {
    id: "github",
    name: "GitHub",
    category: "source",
    status: "live",
    primaryAuth: "github_app",
    oauthSupported: true,
    oauthEnvHint: "GITHUB_APP_ID, GITHUB_APP_SLUG & GITHUB_APP_PRIVATE_KEY",
    oauthNote: "Installs the Stepfield GitHub App with short-lived 1-hour installation tokens.",
    supportsDeployProfile: true,
    note: "Links every project, deployment, and rollback proposal back to exact repositories and commit SHAs.",
    tokenForm: {
      title: "Use a personal access token",
      description: "Use a fine-grained token with access to the repositories you want to connect.",
      tokenLabel: "Personal access token",
      tokenPlaceholder: "github_pat_...",
      tokenHint: "Choose resource owner and select only the repositories you want Stepfield to access.",
      guideTitle: "How to generate a personal access token",
      portalLabel: "GitHub settings",
      portalUrl: "https://github.com/settings/personal-access-tokens/new",
      steps: [
        "Click Generate new token (fine-grained) and pick the repositories to share.",
        "Add the permissions below matching your chosen profile.",
        "Click Generate token and paste it above.",
      ],
      permissionsByProfile: {
        monitor: [
          "Contents: Read-only",
          "Metadata: Read-only",
          "Deployments: Read-only",
          "Actions: Read-only",
          "Checks: Read-only",
        ],
        deploy: [
          "Contents: Read and write",
          "Metadata: Read-only",
          "Deployments: Read and write",
          "Actions: Read and write",
          "Pull requests: Read and write",
          "Webhooks: Read and write",
        ],
      },
      supportsWebhookSecret: true,
      dataUsageSummary: DEFAULT_DATA_USAGE,
    },
  },
  {
    id: "vercel",
    name: "Vercel",
    category: "hosting",
    status: "live",
    primaryAuth: "oauth",
    oauthSupported: true,
    oauthEnvHint: "VERCEL_INTEGRATION_SLUG, VERCEL_OAUTH_CLIENT_ID & VERCEL_OAUTH_CLIENT_SECRET",
    oauthNote: "Authorizes via Vercel Integration OAuth with installation-scoped access.",
    supportsDeployProfile: true,
    note: "Syncs projects, preview/prod deployments, build logs, and approval-gated rollbacks.",
    tokenForm: {
      title: "Use a Vercel access token",
      description: "Create a scoped token for your Vercel personal account or team.",
      tokenLabel: "Vercel access token",
      tokenPlaceholder: "Paste Vercel access token",
      tokenHint: "Include Team ID below if the project belongs to a Vercel team.",
      guideTitle: "How to generate a Vercel access token",
      portalLabel: "Vercel token settings",
      portalUrl: "https://vercel.com/account/tokens",
      steps: [
        "Click Create Token and give it a clear label such as Stepfield.",
        "Scope the token to the team hosting your projects and pick an expiration.",
        "Copy the token and paste it above.",
      ],
      permissionsByProfile: {
        monitor: [
          "Projects: Read",
          "Deployments: Read",
          "Runtime & build logs: Read",
        ],
        deploy: [
          "Projects: Read and write",
          "Deployments: Read and write (rollbacks & triggers)",
          "Environment variables: Read and write",
        ],
      },
      supportsTeamId: true,
      supportsWebhookSecret: true,
      dataUsageSummary: DEFAULT_DATA_USAGE,
    },
  },
  {
    id: "cloudflare_dns",
    name: "Cloudflare DNS",
    category: "dns",
    status: "live",
    primaryAuth: "oauth",
    oauthSupported: true,
    oauthEnvHint: "CLOUDFLARE_OAUTH_CLIENT_ID & CLOUDFLARE_OAUTH_CLIENT_SECRET",
    oauthNote: "Uses Cloudflare self-managed OAuth 2.0 + PKCE scoped strictly to DNS.",
    supportsDeployProfile: true,
    note: "Monitors A, AAAA, CNAME, TXT records and SSL drift — strictly DNS management only.",
    tokenForm: {
      title: "Use a DNS-only API token",
      description: "Paste a custom Cloudflare token scoped strictly to DNS zones (never Workers, R2, or Billing).",
      tokenLabel: "Cloudflare API token",
      tokenPlaceholder: "cfat_...",
      tokenHint: "Restrict Zone Resources to the specific domains you want Stepfield to manage.",
      guideTitle: "How to create a Cloudflare DNS token",
      portalLabel: "Cloudflare API tokens",
      portalUrl: "https://dash.cloudflare.com/profile/api-tokens",
      steps: [
        "Click Create Token and select Custom token.",
        "Add only the Zone DNS permissions listed below and choose specific zones.",
        "Generate the token and paste it above.",
      ],
      permissionsByProfile: {
        monitor: ["Zone → DNS → Read", "Zone → Zone → Read"],
        deploy: ["Zone → DNS → Edit", "Zone → Zone → Read"],
      },
      dataUsageSummary: [
        "Stepfield never requests Workers, R2, Pages, or Billing permissions on Cloudflare.",
        ...DEFAULT_DATA_USAGE,
      ],
    },
  },
  {
    id: "render",
    name: "Render",
    category: "hosting",
    status: "live",
    primaryAuth: "token",
    oauthSupported: false,
    supportsDeployProfile: true,
    note: "Service health, deploy timelines, and one-click web service creation from GitHub.",
    tokenForm: {
      title: "Use a Render API key",
      description: "Render API uses workspace-scoped API keys (no public third-party OAuth 2.0).",
      tokenLabel: "Render API key",
      tokenPlaceholder: "rnd_...",
      tokenHint: "For Monitor mode, use custom read scopes rather than global Read only (which can expose env values).",
      guideTitle: "How to generate a Render API key",
      portalLabel: "Render Account Settings",
      portalUrl: "https://dashboard.render.com/u/settings#api-keys",
      steps: [
        "Open Account Settings → API Keys and click Create API Key.",
        "Choose custom scopes for Monitor or Read & write Services for Deploy.",
        "Copy the key and paste it above.",
      ],
      permissionsByProfile: {
        monitor: ["Services: Read", "Deploys: Read", "Logs: Read"],
        deploy: ["Services: Read & write", "Environment variables: Read & write"],
      },
      dataUsageSummary: DEFAULT_DATA_USAGE,
    },
  },
  {
    id: "railway",
    name: "Railway",
    category: "hosting",
    status: "live",
    primaryAuth: "oauth",
    oauthSupported: true,
    oauthEnvHint: "RAILWAY_OAUTH_CLIENT_ID & RAILWAY_OAUTH_CLIENT_SECRET",
    supportsDeployProfile: true,
    note: "Project topology, builds, and environment diff parity across Railway workspaces.",
    tokenForm: {
      title: "Use a Railway API token",
      description: "Use a workspace- or project-scoped token instead of an account root token.",
      tokenLabel: "Railway token",
      tokenPlaceholder: "Paste Railway token",
      tokenHint: "Workspace tokens scope access cleanly without exposing unrelated projects.",
      guideTitle: "How to create a Railway token",
      portalLabel: "Railway tokens",
      portalUrl: "https://railway.com/account/tokens",
      steps: [
        "Create a new Workspace Token or Project Token.",
        "Copy the generated token value.",
      ],
      permissionsByProfile: {
        monitor: ["Workspace/project read access"],
        deploy: ["Workspace/project deploy & variable access"],
      },
      dataUsageSummary: DEFAULT_DATA_USAGE,
    },
  },
  {
    id: "fly",
    name: "Fly.io",
    category: "hosting",
    status: "live",
    primaryAuth: "token",
    oauthSupported: false,
    supportsDeployProfile: true,
    note: "Machines status, regional placement, and release tracking via scoped Macaroon tokens.",
    tokenForm: {
      title: "Use a Fly.io access token",
      description: "Generate a scoped org or app token — never paste a personal fly auth login token.",
      tokenLabel: "Fly.io token",
      tokenPlaceholder: "FlyV1 ...",
      tokenHint: "Run `fly tokens org` or `fly tokens deploy` via flyctl.",
      guideTitle: "How to create a Fly.io token",
      portalLabel: "Fly.io tokens docs",
      portalUrl: "https://fly.io/docs/security/tokens/",
      steps: [
        "Install flyctl and run `fly tokens org` (or `fly tokens deploy -a <app>`).",
        "Copy the printed FlyV1 token and paste it above.",
      ],
      permissionsByProfile: {
        monitor: ["Org or app read-only Macaroon token"],
        deploy: ["Org or app deploy Macaroon token"],
      },
      supportsOrgSlug: true,
      dataUsageSummary: DEFAULT_DATA_USAGE,
    },
  },
  {
    id: "netlify",
    name: "Netlify",
    category: "hosting",
    status: "live",
    primaryAuth: "oauth",
    oauthSupported: true,
    oauthEnvHint: "NETLIFY_OAUTH_CLIENT_ID & NETLIFY_OAUTH_CLIENT_SECRET",
    oauthNote: "Note: Netlify OAuth mirrors user-level permissions without granular scope parameters.",
    supportsDeployProfile: true,
    note: "Frontend site builds, deploy previews, and domain checks.",
    tokenForm: {
      title: "Use a Netlify personal access token",
      description: "Generate a token in your Netlify user settings.",
      tokenLabel: "Netlify access token",
      tokenPlaceholder: "nfp_...",
      tokenHint: "Tokens inherit the permissions of the creating Netlify account.",
      guideTitle: "How to generate a Netlify token",
      portalLabel: "Netlify Applications",
      portalUrl: "https://app.netlify.com/user/applications",
      steps: ["Click New access token, name it Stepfield, and paste the result above."],
      permissionsByProfile: {
        monitor: ["Account-level site & deploy read (enforced read-only in Stepfield)"],
        deploy: ["Account-level site & deploy management"],
      },
      dataUsageSummary: DEFAULT_DATA_USAGE,
    },
  },
  {
    id: "supabase",
    name: "Supabase",
    category: "data",
    status: "live",
    primaryAuth: "oauth",
    oauthSupported: true,
    oauthEnvHint: "SUPABASE_OAUTH_CLIENT_ID & SUPABASE_OAUTH_CLIENT_SECRET",
    supportsDeployProfile: true,
    note: "Postgres health, connection pressure, and branch status.",
    tokenForm: {
      title: "Use a Supabase access token",
      description: "Generate a Management API personal access token.",
      tokenLabel: "Supabase access token",
      tokenPlaceholder: "sbp_...",
      tokenHint: "Used strictly with the Supabase Management API.",
      guideTitle: "How to generate a Supabase token",
      portalLabel: "Supabase Account Tokens",
      portalUrl: "https://supabase.com/dashboard/account/tokens",
      steps: ["Create a new access token labeled Stepfield and paste it above."],
      permissionsByProfile: {
        monitor: ["Projects: Read", "Database config & logs: Read"],
        deploy: ["Projects: Read & write", "Database branches & secrets"],
      },
      dataUsageSummary: DEFAULT_DATA_USAGE,
    },
  },
  {
    id: "neon",
    name: "Neon",
    category: "data",
    status: "live",
    primaryAuth: "token",
    oauthSupported: false,
    oauthNote: "Neon Partner OAuth (oauth2.neon.tech) is restricted to approved partners; use an API key.",
    supportsDeployProfile: true,
    note: "Serverless Postgres branches, compute usage, and one-click database provisioning.",
    tokenForm: {
      title: "Use a Neon API key",
      description: "Paste an organization or personal Neon API key.",
      tokenLabel: "Neon API key",
      tokenPlaceholder: "napi_...",
      tokenHint: "Used for project discovery, branch health, and optional provisioning.",
      guideTitle: "How to generate a Neon API key",
      portalLabel: "Neon API Keys",
      portalUrl: "https://console.neon.tech/app/settings/api-keys",
      steps: ["Open Account or Org Settings → API Keys, generate a key, and paste it above."],
      permissionsByProfile: {
        monitor: ["Projects, branches & metrics: Read"],
        deploy: ["Create projects & branches (POST /api/v2/projects)"],
      },
      supportsOrgSlug: true,
      dataUsageSummary: DEFAULT_DATA_USAGE,
    },
  },
  {
    id: "upstash",
    name: "Upstash",
    category: "data",
    status: "live",
    primaryAuth: "api_key_pair",
    oauthSupported: false,
    supportsDeployProfile: true,
    note: "Redis throughput, evictions, memory headroom, and one-click Redis provisioning.",
    tokenForm: {
      title: "Use Upstash Developer API key",
      description: "Upstash uses HTTP Basic Auth with your account email and Developer API key.",
      tokenLabel: "Developer API key",
      tokenPlaceholder: "Paste Upstash API key",
      tokenHint: "Available on native Upstash accounts (not Vercel/Fly-managed stores).",
      guideTitle: "How to generate an Upstash API key",
      portalLabel: "Upstash Developer API",
      portalUrl: "https://console.upstash.com/account/api",
      steps: ["Create a Read Only key for Monitor or a Full Management key for Deploy, and provide your account email below."],
      permissionsByProfile: {
        monitor: ["Developer API: Read Only"],
        deploy: ["Developer API: Read & Write (create Redis databases)"],
      },
      supportsEmail: true,
      dataUsageSummary: DEFAULT_DATA_USAGE,
    },
  },
  {
    id: "inngest",
    name: "Inngest",
    category: "jobs",
    status: "live",
    primaryAuth: "token",
    oauthSupported: false,
    supportsDeployProfile: false,
    note: "Durable function runs, retries, and queue backlog visibility.",
    tokenForm: {
      title: "Use an Inngest API or signing key",
      description: "Provide an environment-scoped API key (sk-inn-api-...) or signing key (signkey-...).",
      tokenLabel: "Inngest API or signing key",
      tokenPlaceholder: "sk-inn-api-... or signkey-...",
      tokenHint: "API keys target v2 endpoints; signing keys work on both v1 and v2.",
      guideTitle: "How to find your Inngest key",
      portalLabel: "Inngest API Keys",
      portalUrl: "https://app.inngest.com/settings/api-keys",
      steps: ["Open Settings → API Keys (or environment Signing Key) and copy the key."],
      permissionsByProfile: {
        monitor: ["Runs & events: Read"],
      },
      dataUsageSummary: DEFAULT_DATA_USAGE,
    },
  },
  {
    id: "trigger_dev",
    name: "Trigger.dev",
    category: "jobs",
    status: "live",
    primaryAuth: "token",
    oauthSupported: false,
    supportsDeployProfile: false,
    note: "Background task failures correlated to active releases.",
    tokenForm: {
      title: "Use a Trigger.dev key or PAT",
      description: "Use an environment secret key (tr_prod_sk_...) or a Personal Access Token (tr_pat_...) with Project Ref.",
      tokenLabel: "Trigger.dev token",
      tokenPlaceholder: "tr_prod_sk_... or tr_pat_...",
      tokenHint: "Personal Access Tokens require specifying the target project ref.",
      guideTitle: "How to get a Trigger.dev token",
      portalLabel: "Trigger.dev dashboard",
      portalUrl: "https://cloud.trigger.dev/",
      steps: ["Copy an environment secret key or create a PAT in Account Settings."],
      permissionsByProfile: {
        monitor: ["Runs & tasks: Read"],
      },
      supportsProjectRef: true,
      dataUsageSummary: DEFAULT_DATA_USAGE,
    },
  },
  {
    id: "sentry",
    name: "Sentry",
    category: "observability",
    status: "live",
    primaryAuth: "oauth",
    oauthSupported: true,
    oauthEnvHint: "SENTRY_OAUTH_CLIENT_ID & SENTRY_OAUTH_CLIENT_SECRET",
    supportsDeployProfile: false,
    note: "Error spikes and regressions tied to commit SHAs.",
    tokenForm: {
      title: "Use a Sentry auth token",
      description: "Create an internal integration token in Sentry scoped to read projects and events.",
      tokenLabel: "Sentry auth token",
      tokenPlaceholder: "sntrys_...",
      tokenHint: "Prefer an organization internal integration token over a user token.",
      guideTitle: "How to create a Sentry token",
      portalLabel: "Sentry Auth Tokens",
      portalUrl: "https://sentry.io/settings/account/api/auth-tokens/",
      steps: ["Create a token with project:read, event:read, and org:read scopes."],
      permissionsByProfile: {
        monitor: ["project:read", "event:read", "org:read"],
      },
      supportsOrgSlug: true,
      supportsRegionUrl: true,
      dataUsageSummary: DEFAULT_DATA_USAGE,
    },
  },
  {
    id: "better_stack",
    name: "Better Stack",
    category: "observability",
    status: "live",
    primaryAuth: "token",
    oauthSupported: false,
    supportsDeployProfile: false,
    note: "Uptime monitors, TLS expiry alerts, and incident sync.",
    tokenForm: {
      title: "Use a Better Stack team token",
      description: "Prefer a team-based token scoped strictly to Incidents or Telemetry.",
      tokenLabel: "Better Stack API token",
      tokenPlaceholder: "Paste Better Stack token",
      tokenHint: "If using a global API token, include your Team ID.",
      guideTitle: "How to create a Better Stack API token",
      portalLabel: "Better Stack API tokens",
      portalUrl: "https://uptime.betterstack.com/team/current/api-tokens",
      steps: ["Create a team-scoped token under API tokens and paste it above."],
      permissionsByProfile: {
        monitor: ["Monitors & incidents: Read"],
      },
      supportsTeamId: true,
      dataUsageSummary: DEFAULT_DATA_USAGE,
    },
  },
  {
    id: "posthog",
    name: "PostHog",
    category: "analytics",
    status: "live",
    primaryAuth: "oauth",
    oauthSupported: true,
    oauthEnvHint: "POSTHOG_OAUTH_CLIENT_ID (supports CIMD)",
    supportsDeployProfile: false,
    note: "Product traffic spikes correlated with spend and error rates.",
    tokenForm: {
      title: "Use a PostHog personal API key",
      description: "Create a scoped personal API key with query:read and project:read.",
      tokenLabel: "PostHog personal API key",
      tokenPlaceholder: "phx_...",
      tokenHint: "Select only read presets in PostHog settings.",
      guideTitle: "How to create a PostHog API key",
      portalLabel: "PostHog Personal API keys",
      portalUrl: "https://app.posthog.com/settings/user-api-keys",
      steps: ["Create a new key with project:read, query:read, and event_definition:read."],
      permissionsByProfile: {
        monitor: ["project:read", "query:read", "event_definition:read"],
      },
      supportsRegionUrl: true,
      dataUsageSummary: DEFAULT_DATA_USAGE,
    },
  },
  {
    id: "google_analytics",
    name: "Google Analytics",
    category: "analytics",
    status: "live",
    primaryAuth: "oauth",
    oauthSupported: true,
    oauthEnvHint: "GOOGLE_ANALYTICS_OAUTH_CLIENT_ID & GOOGLE_ANALYTICS_OAUTH_CLIENT_SECRET",
    oauthNote: "Requires OAuth 2.0 with offline access (analytics.readonly scope).",
    supportsDeployProfile: false,
    note: "Traffic trend correlation across release windows.",
    tokenForm: {
      title: "OAuth setup required",
      description: "Google Analytics Data API (GA4) uses OAuth 2.0 (analytics.readonly) with offline refresh tokens.",
      tokenLabel: "OAuth credential",
      tokenPlaceholder: "Configure GOOGLE_ANALYTICS_OAUTH_CLIENT_ID on the API server",
      tokenHint: "GA4 user properties cannot be connected with a static personal API key.",
      guideTitle: "How Google Analytics connects",
      portalLabel: "Google Cloud Console",
      portalUrl: "https://console.cloud.google.com/apis/credentials",
      steps: [
        "Enable the Google Analytics Data API and Admin API in Google Cloud.",
        "Create an OAuth 2.0 Client ID with the analytics.readonly scope.",
      ],
      permissionsByProfile: {
        monitor: ["https://www.googleapis.com/auth/analytics.readonly"],
      },
      oauthOnly: true,
      dataUsageSummary: DEFAULT_DATA_USAGE,
    },
  },
  {
    id: "resend",
    name: "Resend",
    category: "email",
    status: "live",
    primaryAuth: "oauth",
    oauthSupported: true,
    oauthEnvHint: "RESEND_OAUTH_CLIENT_ID (supports CIMD / DCR)",
    oauthNote: "Resend OAuth currently offers emails:send or full_access (no domains:read-only scope yet).",
    supportsDeployProfile: false,
    note: "Transactional email delivery health and bounce anomalies.",
    tokenForm: {
      title: "Use a Resend API key",
      description: "Create a scoped API key in the Resend dashboard.",
      tokenLabel: "Resend API key",
      tokenPlaceholder: "re_...",
      tokenHint: "Domain-scoped keys limit exposure compared to full account keys.",
      guideTitle: "How to create a Resend API key",
      portalLabel: "Resend API Keys",
      portalUrl: "https://resend.com/api-keys",
      steps: ["Click Create API Key, restrict permissions, and paste it above."],
      permissionsByProfile: {
        monitor: ["domains:read", "emails:read"],
      },
      dataUsageSummary: DEFAULT_DATA_USAGE,
    },
  },
] as const;

export function getConnectManifest(provider: ProviderId): ConnectManifest {
  const manifest = CONNECT_MANIFESTS.find((m) => m.id === provider);
  if (!manifest) {
    throw new Error(`Unknown Stepfield provider manifest: ${provider}`);
  }
  return manifest;
}
