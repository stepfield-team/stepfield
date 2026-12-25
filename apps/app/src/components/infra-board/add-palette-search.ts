import type {
  BoardNode,
  CoreDeployProvider,
  DeployProviderCapability,
  ProviderId,
} from "@stepfield/contracts";

export type AddCategoryId =
  | "web_app"
  | "api_worker"
  | "database"
  | "starter"
  | "existing";

export type DirectActionId = "docker_image" | "custom_domain";

export type ServiceTemplateSpec = {
  id: string;
  category: AddCategoryId | "direct";
  categoryLabel?: string;
  title: string;
  subtitle: string;
  provider: CoreDeployProvider;
  kind: BoardNode["kind"];
  defaultSuffix: string;
  defaultRegion: string;
  defaultFramework?: string;
  mode: "repo" | "database" | "cache" | "docker" | "dns";
  keywords: readonly string[];
};

export type BlueprintPresetId =
  | "fullstack_nextjs_api"
  | "nextjs_postgres"
  | "api_postgres_redis";

export type BlueprintTemplateSpec = {
  id: BlueprintPresetId;
  category: "starter";
  categoryLabel: "Stack Starter";
  title: string;
  subtitle: string;
  providers: readonly CoreDeployProvider[];
  keywords: readonly string[];
};

export type RootMenuItem =
  | {
      kind: "category";
      id: AddCategoryId;
      title: string;
      subtitle: string;
      providers: readonly ProviderId[];
      keywords: readonly string[];
    }
  | {
      kind: "service";
      id: DirectActionId;
      title: string;
      subtitle: string;
      providers: readonly CoreDeployProvider[];
      spec: ServiceTemplateSpec;
      keywords: readonly string[];
    };

export interface LinkableResourceLite {
  id: string;
  name: string;
  provider: ProviderId;
  kind: string;
}

export type PaletteSearchResult =
  | {
      key: string;
      kind: "category";
      categoryId: AddCategoryId;
      title: string;
      subtitle: string;
      providers: readonly ProviderId[];
      hasChildren: true;
      score: number;
    }
  | {
      key: string;
      kind: "service";
      parentLabel?: string;
      spec: ServiceTemplateSpec;
      providers: readonly CoreDeployProvider[];
      connected: boolean;
      deployReady: boolean;
      hasChildren: boolean;
      score: number;
    }
  | {
      key: string;
      kind: "blueprint";
      parentLabel: "Stack Starter";
      blueprint: BlueprintTemplateSpec;
      providers: readonly CoreDeployProvider[];
      hasChildren: true;
      score: number;
    }
  | {
      key: string;
      kind: "existing";
      parentLabel: "Link Existing";
      resource: LinkableResourceLite;
      hasChildren: false;
      score: number;
    };

export const DOCKER_SERVICE_SPEC: ServiceTemplateSpec = {
  id: "docker-railway",
  category: "direct",
  title: "Docker Image",
  subtitle: "Run any container image from a registry",
  provider: "railway",
  kind: "api",
  defaultSuffix: "container",
  defaultRegion: "us-west1",
  mode: "docker",
  keywords: [
    "docker",
    "container",
    "image",
    "registry",
    "ghcr",
    "oci",
    "dockerfile",
    "railway",
    "pod",
  ],
};

export const CUSTOM_DOMAIN_SPEC: ServiceTemplateSpec = {
  id: "dns-cloudflare",
  category: "direct",
  title: "Custom Domain",
  subtitle: "Point a hostname with Cloudflare DNS",
  provider: "cloudflare_dns",
  kind: "dns",
  defaultSuffix: "dns",
  defaultRegion: "global-dns",
  mode: "dns",
  keywords: [
    "domain",
    "custom domain",
    "dns",
    "cloudflare",
    "cname",
    "record",
    "hostname",
    "ssl",
    "route",
    "url",
  ],
};

export const ROOT_MENU_ITEMS: readonly RootMenuItem[] = [
  {
    kind: "category",
    id: "web_app",
    title: "Web App",
    subtitle: "Frontend or Next.js site from your repo",
    providers: ["vercel", "railway", "render"],
    keywords: [
      "web app",
      "website",
      "web",
      "frontend",
      "site",
      "github",
      "git",
      "repository",
      "repo",
      "nextjs",
      "next",
      "react",
      "remix",
      "vite",
      "astro",
      "vercel",
      "railway",
      "render",
    ],
  },
  {
    kind: "category",
    id: "api_worker",
    title: "API or Worker",
    subtitle: "Backend server, API, or background job",
    providers: ["render", "railway"],
    keywords: [
      "api",
      "backend",
      "server",
      "worker",
      "service",
      "github",
      "repository",
      "repo",
      "node",
      "express",
      "hono",
      "python",
      "go",
      "cron",
      "job",
      "queue",
      "render",
      "railway",
    ],
  },
  {
    kind: "category",
    id: "database",
    title: "Database & Cache",
    subtitle: "Managed Postgres or Redis across Neon, Supabase, Railway & Render",
    providers: ["neon", "supabase", "railway", "upstash"],
    keywords: [
      "database",
      "db",
      "postgres",
      "postgresql",
      "pg",
      "psql",
      "sql",
      "redis",
      "valkey",
      "cache",
      "kv",
      "key value",
      "storage",
      "data",
      "neon",
      "supabase",
      "upstash",
      "railway",
      "render",
    ],
  },
  {
    kind: "category",
    id: "starter",
    title: "Stack Starter",
    subtitle: "Pre-wired app, API, and database bundle",
    providers: ["vercel", "render", "neon", "upstash"],
    keywords: [
      "starter",
      "template",
      "blueprint",
      "stack",
      "preset",
      "fullstack",
      "bundle",
      "architecture",
    ],
  },
  {
    kind: "service",
    id: "docker_image",
    title: "Docker Image",
    subtitle: "Run any container image from a registry",
    providers: ["railway"],
    spec: DOCKER_SERVICE_SPEC,
    keywords: DOCKER_SERVICE_SPEC.keywords,
  },
  {
    kind: "service",
    id: "custom_domain",
    title: "Custom Domain",
    subtitle: "Point a hostname with Cloudflare DNS",
    providers: ["cloudflare_dns"],
    spec: CUSTOM_DOMAIN_SPEC,
    keywords: CUSTOM_DOMAIN_SPEC.keywords,
  },
  {
    kind: "category",
    id: "existing",
    title: "Link Existing",
    subtitle: "Attach a running service, database, or monitor",
    providers: ["github", "vercel", "supabase"],
    keywords: [
      "existing",
      "link",
      "import",
      "attach",
      "connect",
      "resource",
      "service",
      "sentry",
      "posthog",
      "resend",
      "better stack",
      "analytics",
      "monitor",
    ],
  },
];

export const SERVICE_TEMPLATES: readonly ServiceTemplateSpec[] = [
  // Web App
  {
    id: "web-vercel",
    category: "web_app",
    categoryLabel: "Web App",
    title: "Vercel Web App",
    subtitle: "Next.js, React, or Vite deployed to global edge",
    provider: "vercel",
    kind: "frontend",
    defaultSuffix: "web",
    defaultRegion: "global-edge",
    defaultFramework: "nextjs",
    mode: "repo",
    keywords: [
      "web app",
      "website",
      "github",
      "repository",
      "repo",
      "vercel",
      "frontend",
      "nextjs",
      "react",
      "remix",
      "vite",
      "astro",
      "edge",
    ],
  },
  {
    id: "web-railway",
    category: "web_app",
    categoryLabel: "Web App",
    title: "Railway Web App",
    subtitle: "SSR or full-stack web app grouped in your Railway project",
    provider: "railway",
    kind: "frontend",
    defaultSuffix: "web",
    defaultRegion: "us-west1",
    mode: "repo",
    keywords: [
      "web app",
      "website",
      "railway",
      "frontend",
      "nextjs",
      "remix",
      "react",
      "vite",
      "ssr",
      "github",
      "repo",
    ],
  },
  {
    id: "web-render",
    category: "web_app",
    categoryLabel: "Web App",
    title: "Render Static Site",
    subtitle: "Frontend build hosted directly from your repo",
    provider: "render",
    kind: "frontend",
    defaultSuffix: "web",
    defaultRegion: "oregon",
    mode: "repo",
    keywords: [
      "web app",
      "website",
      "static",
      "render",
      "frontend",
      "react",
      "vite",
      "spa",
      "github",
      "repo",
    ],
  },

  // API or Worker
  {
    id: "api-render",
    category: "api_worker",
    categoryLabel: "API or Worker",
    title: "Render Web API",
    subtitle: "Managed HTTP server deployed from your repo",
    provider: "render",
    kind: "api",
    defaultSuffix: "api",
    defaultRegion: "oregon",
    mode: "repo",
    keywords: [
      "api",
      "backend",
      "render",
      "web service",
      "http",
      "rest",
      "node",
      "server",
      "github",
      "repo",
    ],
  },
  {
    id: "api-railway",
    category: "api_worker",
    categoryLabel: "API or Worker",
    title: "Railway Backend Service",
    subtitle: "Container or repo-backed API running on Railway",
    provider: "railway",
    kind: "api",
    defaultSuffix: "api",
    defaultRegion: "us-west1",
    mode: "repo",
    keywords: [
      "api",
      "backend",
      "railway",
      "server",
      "node",
      "graphql",
      "service",
      "github",
      "repo",
    ],
  },
  {
    id: "worker-railway",
    category: "api_worker",
    categoryLabel: "API or Worker",
    title: "Railway Background Worker",
    subtitle: "Async job worker or queue consumer in your Railway project",
    provider: "railway",
    kind: "worker",
    defaultSuffix: "worker",
    defaultRegion: "us-west1",
    mode: "repo",
    keywords: [
      "worker",
      "backend",
      "background",
      "queue",
      "job",
      "cron",
      "railway",
      "async",
    ],
  },
  {
    id: "worker-render",
    category: "api_worker",
    categoryLabel: "API or Worker",
    title: "Render Background Worker",
    subtitle: "Long-running queue consumer or async job runner",
    provider: "render",
    kind: "worker",
    defaultSuffix: "worker",
    defaultRegion: "oregon",
    mode: "repo",
    keywords: [
      "worker",
      "backend",
      "background",
      "queue",
      "job",
      "cron",
      "render",
      "async",
    ],
  },

  // Database & Cache
  {
    id: "db-neon",
    category: "database",
    categoryLabel: "Database & Cache",
    title: "Neon Postgres",
    subtitle: "Serverless PostgreSQL with instant branching",
    provider: "neon",
    kind: "database",
    defaultSuffix: "postgres",
    defaultRegion: "aws-us-east-2",
    mode: "database",
    keywords: [
      "database",
      "postgres",
      "postgresql",
      "pg",
      "psql",
      "sql",
      "neon",
      "serverless",
      "db",
      "relational",
    ],
  },
  {
    id: "db-supabase",
    category: "database",
    categoryLabel: "Database & Cache",
    title: "Supabase Postgres",
    subtitle: "Managed PostgreSQL with Auth and Storage",
    provider: "supabase",
    kind: "database",
    defaultSuffix: "supabase",
    defaultRegion: "us-east-1",
    mode: "database",
    keywords: [
      "database",
      "postgres",
      "postgresql",
      "pg",
      "sql",
      "supabase",
      "auth",
      "storage",
      "db",
    ],
  },
  {
    id: "db-railway-postgres",
    category: "database",
    categoryLabel: "Database & Cache",
    title: "Railway Postgres",
    subtitle: "Managed PostgreSQL with volume inside your Railway project",
    provider: "railway",
    kind: "database",
    defaultSuffix: "postgres",
    defaultRegion: "us-west1",
    mode: "database",
    keywords: [
      "database",
      "postgres",
      "postgresql",
      "pg",
      "psql",
      "sql",
      "railway",
      "db",
      "relational",
    ],
  },
  {
    id: "db-render-postgres",
    category: "database",
    categoryLabel: "Database & Cache",
    title: "Render Postgres",
    subtitle: "Managed PostgreSQL grouped in your Render project",
    provider: "render",
    kind: "database",
    defaultSuffix: "postgres",
    defaultRegion: "oregon",
    mode: "database",
    keywords: [
      "database",
      "postgres",
      "postgresql",
      "pg",
      "psql",
      "sql",
      "render",
      "db",
      "relational",
    ],
  },
  {
    id: "cache-upstash",
    category: "database",
    categoryLabel: "Database & Cache",
    title: "Upstash Redis",
    subtitle: "Serverless Redis for caching and rate limits",
    provider: "upstash",
    kind: "cache",
    defaultSuffix: "redis",
    defaultRegion: "us-east-1",
    mode: "cache",
    keywords: [
      "database",
      "redis",
      "upstash",
      "cache",
      "kv",
      "memory",
      "queue",
      "rate limit",
      "session",
    ],
  },
  {
    id: "cache-railway-redis",
    category: "database",
    categoryLabel: "Database & Cache",
    title: "Railway Redis",
    subtitle: "Persistent Redis cache inside your Railway project",
    provider: "railway",
    kind: "cache",
    defaultSuffix: "redis",
    defaultRegion: "us-west1",
    mode: "cache",
    keywords: [
      "database",
      "redis",
      "railway",
      "cache",
      "kv",
      "memory",
      "queue",
      "rate limit",
      "session",
    ],
  },
  {
    id: "cache-render-kv",
    category: "database",
    categoryLabel: "Database & Cache",
    title: "Render Key Value",
    subtitle: "Managed Redis/Valkey cache grouped in your Render project",
    provider: "render",
    kind: "cache",
    defaultSuffix: "redis",
    defaultRegion: "oregon",
    mode: "cache",
    keywords: [
      "database",
      "redis",
      "valkey",
      "key value",
      "render",
      "cache",
      "kv",
      "memory",
      "session",
    ],
  },
];

export const BLUEPRINT_TEMPLATES: readonly BlueprintTemplateSpec[] = [
  {
    id: "fullstack_nextjs_api",
    category: "starter",
    categoryLabel: "Stack Starter",
    title: "Full-Stack Web + API + Postgres",
    subtitle: "Vercel frontend, backend API, Postgres, and optional Redis",
    providers: ["vercel", "render", "neon", "upstash"],
    keywords: [
      "starter",
      "template",
      "fullstack",
      "full stack",
      "nextjs",
      "web",
      "api",
      "postgres",
      "redis",
      "vercel",
      "render",
      "railway",
      "neon",
      "supabase",
      "blueprint",
    ],
  },
  {
    id: "nextjs_postgres",
    category: "starter",
    categoryLabel: "Stack Starter",
    title: "Next.js + Serverless Postgres",
    subtitle: "Vercel web app wired directly to Neon or Supabase Postgres",
    providers: ["vercel", "neon"],
    keywords: [
      "starter",
      "template",
      "nextjs",
      "next",
      "postgres",
      "pg",
      "vercel",
      "neon",
      "supabase",
      "blueprint",
    ],
  },
  {
    id: "api_postgres_redis",
    category: "starter",
    categoryLabel: "Stack Starter",
    title: "Backend API + Postgres + Redis",
    subtitle: "Render or Railway API wired to Postgres and Upstash Redis",
    providers: ["render", "neon", "upstash"],
    keywords: [
      "starter",
      "template",
      "api",
      "backend",
      "postgres",
      "redis",
      "cache",
      "render",
      "railway",
      "upstash",
      "blueprint",
    ],
  },
];

function isSubsequence(needle: string, haystack: string): boolean {
  let i = 0;
  for (let j = 0; j < haystack.length && i < needle.length; j++) {
    if (needle[i] === haystack[j]) i++;
  }
  return i === needle.length;
}

function scoreToken(
  token: string,
  title: string,
  subtitle: string,
  parent: string,
  keywords: readonly string[],
): number {
  const tLower = title.toLowerCase();
  if (tLower === token) return 120;
  if (tLower.startsWith(token)) return 100;

  const titleWords = tLower.split(/[\s·/_+-]+/).filter(Boolean);
  if (titleWords.some((w) => w.startsWith(token))) return 90;
  if (tLower.includes(token)) return 75;

  const pLower = parent.toLowerCase();
  if (pLower && pLower.startsWith(token)) return 62;
  if (pLower && pLower.includes(token)) return 52;

  for (const kw of keywords) {
    const k = kw.toLowerCase();
    if (k === token) return 72;
    if (k.startsWith(token)) return 64;
    if (k.includes(token)) return 46;
  }

  const sLower = subtitle.toLowerCase();
  if (sLower.includes(token)) return 40;

  if (token.length >= 3) {
    if (isSubsequence(token, tLower.replace(/\s+/g, ""))) return 26;
    if (
      keywords.some(
        (kw) => kw.length >= token.length && isSubsequence(token, kw.toLowerCase()),
      )
    ) {
      return 18;
    }
  }

  return 0;
}

export function scoreSmartQuery(
  rawQuery: string,
  fields: {
    title: string;
    subtitle?: string;
    parent?: string;
    keywords?: readonly string[];
  },
): number {
  const tokens = rawQuery
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return 1;

  let total = 0;
  for (const token of tokens) {
    const s = scoreToken(
      token,
      fields.title,
      fields.subtitle ?? "",
      fields.parent ?? "",
      fields.keywords ?? [],
    );
    if (s === 0) return 0;
    total += s;
  }
  return total / tokens.length;
}

export function buildAddPaletteResults(args: {
  query: string;
  activeCategory: AddCategoryId | null;
  capByProvider: Map<ProviderId, DeployProviderCapability>;
  linkableResources: readonly LinkableResourceLite[];
}): PaletteSearchResult[] {
  const { query, activeCategory, capByProvider, linkableResources } = args;
  const trimmed = query.trim();

  const isConnected = (provider: CoreDeployProvider) =>
    Boolean(capByProvider.get(provider)?.connected);
  const isDeployReady = (provider: CoreDeployProvider) => {
    const c = capByProvider.get(provider);
    return Boolean(c?.connected && c.hasDeployProfile);
  };

  // Derive live providers for the "Link Existing" stacked badge preview when available
  const liveLinkableProviders: ProviderId[] = [];
  for (const r of linkableResources) {
    if (!liveLinkableProviders.includes(r.provider)) {
      liveLinkableProviders.push(r.provider);
    }
    if (liveLinkableProviders.length >= 3) break;
  }

  // 1. Inside a drilled-down category
  if (activeCategory) {
    if (activeCategory === "starter") {
      return BLUEPRINT_TEMPLATES.map((bp) => ({
        key: `bp:${bp.id}`,
        kind: "blueprint" as const,
        parentLabel: "Stack Starter" as const,
        blueprint: bp,
        providers: bp.providers,
        hasChildren: true as const,
        score: trimmed
          ? scoreSmartQuery(trimmed, {
              title: bp.title,
              subtitle: bp.subtitle,
              parent: "Stack Starter",
              keywords: bp.keywords,
            })
          : 100,
      }))
        .filter((r) => r.score > 0)
        .sort((a, b) => b.score - a.score);
    }

    if (activeCategory === "existing") {
      return linkableResources
        .map((res) => ({
          key: `existing:${res.id}`,
          kind: "existing" as const,
          parentLabel: "Link Existing" as const,
          resource: res,
          hasChildren: false as const,
          score: trimmed
            ? scoreSmartQuery(trimmed, {
                title: res.name,
                subtitle: `${res.provider} ${res.kind}`,
                parent: "Link Existing",
                keywords: [res.provider, res.kind, "link", "existing"],
              })
            : 100,
        }))
        .filter((r) => r.score > 0)
        .sort((a, b) => b.score - a.score);
    }

    const children = SERVICE_TEMPLATES.filter((t) => t.category === activeCategory);
    return children
      .map((spec, idx) => {
        const connected = isConnected(spec.provider);
        const deployReady = isDeployReady(spec.provider);
        const base = trimmed
          ? scoreSmartQuery(trimmed, {
              title: spec.title,
              subtitle: spec.subtitle,
              parent: spec.categoryLabel,
              keywords: spec.keywords,
            })
          : 100 - idx;
        return {
          key: `svc:${spec.id}`,
          kind: "service" as const,
          spec,
          providers: [spec.provider] as readonly CoreDeployProvider[],
          connected,
          deployReady,
          hasChildren: false,
          score: base > 0 ? base + (deployReady ? 6 : connected ? 3 : 0) : 0,
        };
      })
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score);
  }

  // 2. Root menu with empty query — clean intent categories with stacked available service icons
  if (!trimmed) {
    return ROOT_MENU_ITEMS.map((item, idx) => {
      if (item.kind === "category") {
        const providers =
          item.id === "existing" && liveLinkableProviders.length > 0
            ? liveLinkableProviders
            : item.providers;
        return {
          key: `cat:${item.id}`,
          kind: "category" as const,
          categoryId: item.id,
          title: item.title,
          subtitle: item.subtitle,
          providers,
          hasChildren: true as const,
          score: 100 - idx,
        };
      }
      return {
        key: `direct:${item.id}`,
        kind: "service" as const,
        spec: item.spec,
        providers: item.providers,
        connected: isConnected(item.spec.provider),
        deployReady: isDeployReady(item.spec.provider),
        hasChildren: true,
        score: 100 - idx,
      };
    });
  }

  // 3. Global smart search across categories, concrete services, starters, and live linkable items
  const out: PaletteSearchResult[] = [];
  const seenSpecs = new Set<string>();

  for (const item of ROOT_MENU_ITEMS) {
    if (item.kind === "category") {
      const score = scoreSmartQuery(trimmed, {
        title: item.title,
        subtitle: item.subtitle,
        keywords: item.keywords,
      });
      if (score > 0) {
        const providers =
          item.id === "existing" && liveLinkableProviders.length > 0
            ? liveLinkableProviders
            : item.providers;
        out.push({
          key: `cat:${item.id}`,
          kind: "category",
          categoryId: item.id,
          title: item.title,
          subtitle: item.subtitle,
          providers,
          hasChildren: true,
          score: score + 4,
        });
      }
    } else {
      const score = scoreSmartQuery(trimmed, {
        title: item.title,
        subtitle: item.subtitle,
        keywords: item.keywords,
      });
      if (score > 0) {
        seenSpecs.add(item.spec.id);
        const connected = isConnected(item.spec.provider);
        const deployReady = isDeployReady(item.spec.provider);
        out.push({
          key: `direct:${item.id}`,
          kind: "service",
          spec: item.spec,
          providers: item.providers,
          connected,
          deployReady,
          hasChildren: true,
          score: score + (deployReady ? 5 : connected ? 2 : 0),
        });
      }
    }
  }

  for (const spec of SERVICE_TEMPLATES) {
    if (seenSpecs.has(spec.id)) continue;
    const score = scoreSmartQuery(trimmed, {
      title: spec.title,
      subtitle: spec.subtitle,
      parent: spec.categoryLabel,
      keywords: spec.keywords,
    });
    if (score > 0) {
      const connected = isConnected(spec.provider);
      const deployReady = isDeployReady(spec.provider);
      out.push({
        key: `svc:${spec.id}`,
        kind: "service",
        parentLabel: spec.categoryLabel,
        spec,
        providers: [spec.provider],
        connected,
        deployReady,
        hasChildren: true,
        score: score + (deployReady ? 6 : connected ? 3 : 0),
      });
    }
  }

  for (const bp of BLUEPRINT_TEMPLATES) {
    const score = scoreSmartQuery(trimmed, {
      title: bp.title,
      subtitle: bp.subtitle,
      parent: bp.categoryLabel,
      keywords: bp.keywords,
    });
    if (score > 0) {
      out.push({
        key: `bp:${bp.id}`,
        kind: "blueprint",
        parentLabel: "Stack Starter",
        blueprint: bp,
        providers: bp.providers,
        hasChildren: true,
        score,
      });
    }
  }

  for (const res of linkableResources) {
    const score = scoreSmartQuery(trimmed, {
      title: res.name,
      subtitle: `${res.provider} ${res.kind}`,
      parent: "Link Existing",
      keywords: [res.provider, res.kind, "existing", "link"],
    });
    if (score > 0) {
      out.push({
        key: `existing:${res.id}`,
        kind: "existing",
        parentLabel: "Link Existing",
        resource: res,
        hasChildren: false,
        score: score - 2,
      });
    }
  }

  return out.sort((a, b) => b.score - a.score).slice(0, 24);
}
