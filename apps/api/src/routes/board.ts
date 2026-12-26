import { randomUUID } from "node:crypto";
import { recordAuditEvent } from "@stepfield/auth/hooks";
import {
  defaultFrameworkLabel,
  detectGitHubRepoApps,
  normalizeFrameworkSlug,
  type DetectedRepoApp,
  type DetectedRepoInfraNeed,
  type RepoAppsDetectionResult,
} from "@stepfield/connectors/repo-detector";
import {
  CreateServiceEdgeSchema,
  LinkBoardServicesSchema,
  PROVIDER_IDS,
  SaveBoardLayoutSchema,
  UpdateServiceMappingSchema,
  type DetectedInfraNeed,
  type DetectedRepoAppItem,
  type DetectedRepoSummary,
  type ProviderId,
} from "@stepfield/contracts";
import {
  deployments,
  incidents,
  projects,
  providerConnections,
  serviceEdges,
  services,
} from "@stepfield/db/schema";
import { and, asc, desc, eq, inArray, or } from "@stepfield/db/operators";
import { Hono } from "hono";
import type { ApiEnvVariables, ApiServices } from "../context";
import { makeStreamEvent } from "../events";
import { getFreshCredentials } from "../lib/credentials";
import { requireOrgAuth } from "../middleware/auth";

const DETECTED_APPS_CACHE_TTL_SEC = 300;
const COMPUTE_KINDS = new Set(["frontend", "fullstack", "api", "worker"]);
const UNMAPPED_SENTINEL = "__none__";

const ROLE_ALIAS_GROUPS: ReadonlyArray<readonly string[]> = [
  ["app", "console", "dashboard", "portal", "studio", "admin", "client"],
  ["web", "site", "www", "landing", "marketing", "frontend", "storefront"],
  ["api", "backend", "server", "gateway", "graphql", "core", "service"],
  ["worker", "jobs", "cron", "queue", "processor", "consumer", "bot"],
  ["docs", "documentation", "wiki", "blog"],
];

function tokenizeSlug(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/^@[^/]+\//, "")
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
}

function roleGroupOf(token: string): number {
  const lower = token.toLowerCase();
  for (let i = 0; i < ROLE_ALIAS_GROUPS.length; i++) {
    if (ROLE_ALIAS_GROUPS[i]!.includes(lower)) return i;
  }
  return -1;
}

function extractUrlSubdomainTokens(url: string | null | undefined): {
  subdomain: string | null;
  isApexOrWww: boolean;
} {
  if (!url) return { subdomain: null, isApexOrWww: false };
  try {
    const host = new URL(url).hostname.toLowerCase();
    // Ignore default PaaS preview/generated hosts when extracting meaningful custom subdomains
    const parts = host.split(".").filter(Boolean);
    if (parts.length <= 2) {
      return { subdomain: null, isApexOrWww: true };
    }
    const first = parts[0] ?? "";
    if (first === "www") {
      return { subdomain: "www", isApexOrWww: true };
    }
    if (
      host.endsWith(".vercel.app") ||
      host.endsWith(".netlify.app") ||
      host.endsWith(".onrender.com") ||
      host.endsWith(".up.railway.app") ||
      host.endsWith(".fly.dev")
    ) {
      return { subdomain: first, isApexOrWww: false };
    }
    return { subdomain: first, isApexOrWww: false };
  } catch {
    return { subdomain: null, isApexOrWww: false };
  }
}

function normalizeRelDir(raw: string | null | undefined): string {
  if (!raw) return "";
  const cleaned = raw
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/^\.\//, "")
    .replace(/\/+$/, "");
  return cleaned || ".";
}

function normalizeRepoSlug(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw
    .trim()
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/^git@github\.com:/i, "")
    .replace(/\.git$/i, "")
    .replace(/^\/+|\/+$/g, "");
  return trimmed.includes("/") ? trimmed.toLowerCase() : null;
}

function extractNodeFrameworkInfo(svc: typeof services.$inferSelect): {
  framework: string | null;
  frameworkLabel: string | null;
  rootDirectory: string | null;
} {
  const cfg = (svc.config ?? {}) as Record<string, unknown>;
  const meta = (svc.metadata ?? {}) as Record<string, unknown>;
  const rawFw =
    typeof cfg.framework === "string" && cfg.framework.trim()
      ? cfg.framework.trim()
      : typeof meta.framework === "string" && meta.framework.trim()
        ? meta.framework.trim()
        : null;
  const framework = rawFw ? normalizeFrameworkSlug(rawFw) : null;
  const frameworkLabel =
    typeof cfg.frameworkLabel === "string" && cfg.frameworkLabel.trim()
      ? cfg.frameworkLabel.trim()
      : framework
        ? defaultFrameworkLabel(framework)
        : null;
  const rawRoot =
    typeof cfg.rootDirectory === "string" && cfg.rootDirectory.trim()
      ? cfg.rootDirectory.trim()
      : typeof meta.rootDirectory === "string" && meta.rootDirectory.trim()
        ? meta.rootDirectory.trim()
        : null;
  return {
    framework,
    frameworkLabel,
    rootDirectory: rawRoot ? normalizeRelDir(rawRoot) : null,
  };
}

function matchDetectedAppsToBoardServices(
  apps: readonly DetectedRepoApp[],
  svcRows: ReadonlyArray<typeof services.$inferSelect>,
): Map<string, typeof services.$inferSelect> {
  const computeServices = svcRows.filter((s) => COMPUTE_KINDS.has(s.kind));
  if (apps.length === 0 || computeServices.length === 0) return new Map();

  const matched = new Map<string, typeof services.$inferSelect>();
  const usedServiceIds = new Set<string>();
  const appById = new Map(apps.map((a) => [a.id, a]));

  // Pass 1: Respect explicit user-chosen mappings (or explicit unmaps via "__none__")
  const explicitlyUnmappedIds = new Set<string>();
  for (const svc of computeServices) {
    const cfg = (svc.config ?? {}) as Record<string, unknown>;
    const manualAppId = typeof cfg.mappedAppId === "string" ? cfg.mappedAppId.trim() : "";
    if (!manualAppId) continue;
    if (manualAppId === UNMAPPED_SENTINEL) {
      explicitlyUnmappedIds.add(svc.id);
      continue;
    }
    if (appById.has(manualAppId) && !matched.has(manualAppId)) {
      matched.set(manualAppId, svc);
      usedServiceIds.add(svc.id);
    }
  }

  const repoCount = new Map<string, number>();
  for (const app of apps) {
    const key = app.repoFullName.toLowerCase();
    repoCount.set(key, (repoCount.get(key) ?? 0) + 1);
  }

  type ScoredPair = {
    appId: string;
    service: typeof services.$inferSelect;
    score: number;
  };
  const candidates: ScoredPair[] = [];

  for (const app of apps) {
    if (matched.has(app.id)) continue;
    const appRepo = app.repoFullName.toLowerCase();
    const repoName = appRepo.split("/")[1] ?? appRepo;
    const appDir = normalizeRelDir(app.rootDirectory);
    const appDirTail = appDir === "." ? repoName : (appDir.split("/").pop() ?? appDir).toLowerCase();
    const appNameLower = app.name.toLowerCase();
    const appPkgShort = app.packageName
      ? app.packageName.replace(/^@[^/]+\//, "").toLowerCase()
      : null;
    const appDocker = app.dockerfile ? normalizeRelDir(app.dockerfile).toLowerCase() : null;
    const singleAppRepo = (repoCount.get(appRepo) ?? 0) === 1;
    const appRoleGroup = roleGroupOf(appDirTail);
    const appTokens = new Set([
      ...tokenizeSlug(appDirTail),
      ...tokenizeSlug(appNameLower),
      ...(appPkgShort ? tokenizeSlug(appPkgShort) : []),
    ]);

    for (const svc of computeServices) {
      if (usedServiceIds.has(svc.id) || explicitlyUnmappedIds.has(svc.id)) continue;

      const cfg = (svc.config ?? {}) as Record<string, unknown>;
      const meta = (svc.metadata ?? {}) as Record<string, unknown>;
      const svcRepo =
        normalizeRepoSlug(cfg.repoFullName) ??
        normalizeRepoSlug(meta.repoFullName) ??
        normalizeRepoSlug(meta.repo);

      // Never cross-match two explicitly different repositories.
      if (svcRepo && svcRepo !== appRepo) continue;

      const svcRootRaw =
        typeof cfg.rootDirectory === "string"
          ? cfg.rootDirectory
          : typeof meta.rootDirectory === "string"
            ? meta.rootDirectory
            : null;
      const svcRoot = svcRootRaw ? normalizeRelDir(svcRootRaw) : "";
      const svcDockerRaw =
        typeof cfg.dockerfile === "string"
          ? cfg.dockerfile
          : typeof meta.dockerfile === "string"
            ? meta.dockerfile
            : null;
      const svcDocker = svcDockerRaw ? normalizeRelDir(svcDockerRaw).toLowerCase() : null;
      const svcNameLower = svc.name.toLowerCase();
      const svcTokens = tokenizeSlug(svcNameLower);
      const svcFwRaw =
        typeof cfg.framework === "string"
          ? cfg.framework
          : typeof meta.framework === "string"
            ? meta.framework
            : null;
      const svcFw = svcFwRaw ? normalizeFrameworkSlug(svcFwRaw) : null;
      const { subdomain, isApexOrWww } = extractUrlSubdomainTokens(svc.url);
      const subdomainTokens = subdomain ? tokenizeSlug(subdomain) : [];

      let score = 0;

      // 1. Explicit rootDirectory match (Vercel rootDirectory, Coolify base_directory, Render rootDir, Netlify base)
      if (svcRoot && svcRoot === appDir) {
        score = Math.max(score, 110);
      }

      // 2. Explicit Dockerfile match (Coolify /dockerfiles/Dockerfile.api, Render dockerfilePath)
      if (svcDocker && appDocker && svcDocker === appDocker) {
        score = Math.max(score, 105);
      }

      // 3. Single deployable app in this repo matched to a service from the same repo
      if (singleAppRepo && appDir === "." && svcRepo === appRepo) {
        score = Math.max(score, 95);
      }

      // 4. Service name matches app folder / package name cleanly
      const nameMatchesDir =
        svcNameLower === appDirTail ||
        svcNameLower === appNameLower ||
        (appPkgShort !== null && svcNameLower === appPkgShort) ||
        svcNameLower.endsWith(`-${appDirTail}`) ||
        svcNameLower.endsWith(`_${appDirTail}`) ||
        svcNameLower.endsWith(`/${appDirTail}`);
      if (nameMatchesDir) {
        score = Math.max(score, svcRepo === appRepo ? 88 : 76);
      }

      // 5. Subdomain / hostname alignment across ANY host (e.g. api.domain.com -> apps/api, console.domain.com -> apps/app)
      if (subdomain) {
        if (subdomain === appDirTail || subdomainTokens.includes(appDirTail)) {
          score = Math.max(score, 84);
        } else if (
          appRoleGroup !== -1 &&
          subdomainTokens.some((tok) => roleGroupOf(tok) === appRoleGroup)
        ) {
          score = Math.max(score, 80);
        }
      } else if (isApexOrWww && appRoleGroup === 1 && (app.kind === "frontend" || app.kind === "fullstack")) {
        // Apex domain (e.g. stepfield.dev) strongly correlates with apps/web marketing/landing app
        score = Math.max(score, 74);
      }

      // 6. Role alias overlap in service name (e.g. stepfield-console <-> apps/app, stepfield-backend <-> apps/api)
      if (
        score < 76 &&
        appRoleGroup !== -1 &&
        svcTokens.some((tok) => roleGroupOf(tok) === appRoleGroup)
      ) {
        score = Math.max(score, svcRepo === appRepo ? 78 : 70);
      }

      // 7. Generic token overlap (for custom names like "billing-worker" <-> "apps/billing-worker")
      if (score < 70 && !singleAppRepo) {
        const sharedNonRepo = svcTokens.filter(
          (tok) => tok !== repoName && appTokens.has(tok),
        );
        if (sharedNonRepo.length > 0) {
          score = Math.max(score, 66 + Math.min(sharedNonRepo.length * 4, 12));
        }
      }

      if (score < 68 && singleAppRepo && appDir === "." && svcNameLower.includes(repoName)) {
        score = Math.max(score, 68);
      }

      // 8. Fallback for single-app repo + single compute service on the board
      if (score === 0 && singleAppRepo && apps.length === 1 && computeServices.length === 1) {
        score = 65;
      }

      if (score > 0) {
        if (svcRepo === appRepo) score += 12;
        if (svcFw && svcFw === app.framework) score += 10;
        if (
          svc.kind === app.kind ||
          (svc.kind === "frontend" && app.kind === "fullstack")
        ) {
          score += 5;
        }
        if (score >= 60) {
          candidates.push({ appId: app.id, service: svc, score });
        }
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  for (const pair of candidates) {
    if (matched.has(pair.appId) || usedServiceIds.has(pair.service.id)) continue;
    matched.set(pair.appId, pair.service);
    usedServiceIds.add(pair.service.id);
  }

  // Final pass: if exactly 1 unmatched app and 1 unmatched compute service remain in the same repo, pair them
  const remainingApps = apps.filter((a) => !matched.has(a.id));
  const remainingSvcs = computeServices.filter(
    (s) => !usedServiceIds.has(s.id) && !explicitlyUnmappedIds.has(s.id),
  );
  if (remainingApps.length === 1 && remainingSvcs.length === 1) {
    const app = remainingApps[0]!;
    const svc = remainingSvcs[0]!;
    const cfg = (svc.config ?? {}) as Record<string, unknown>;
    const meta = (svc.metadata ?? {}) as Record<string, unknown>;
    const svcRepo =
      normalizeRepoSlug(cfg.repoFullName) ??
      normalizeRepoSlug(meta.repoFullName) ??
      normalizeRepoSlug(meta.repo);
    if (!svcRepo || svcRepo === app.repoFullName.toLowerCase()) {
      matched.set(app.id, svc);
    }
  }

  return matched;
}

function evaluateInfraNeeds(
  rawNeeds: readonly DetectedRepoInfraNeed[],
  svcRows: ReadonlyArray<typeof services.$inferSelect>,
): DetectedInfraNeed[] {
  const boardSvcs = svcRows.filter((s) => s.kind !== "repo");

  // Merge needs across multiple attached repos by need ID
  const merged = new Map<
    string,
    {
      id: string;
      kind: DetectedRepoInfraNeed["kind"];
      label: string;
      suggestedProviders: Set<ProviderId>;
      evidence: Set<string>;
      detectedIn: Set<string>;
    }
  >();

  for (const need of rawNeeds) {
    let cur = merged.get(need.id);
    if (!cur) {
      cur = {
        id: need.id,
        kind: need.kind,
        label: need.label,
        suggestedProviders: new Set(),
        evidence: new Set(),
        detectedIn: new Set(),
      };
      merged.set(need.id, cur);
    }
    for (const p of need.suggestedProviders) cur.suggestedProviders.add(p);
    for (const e of need.evidence) cur.evidence.add(e);
    for (const loc of need.detectedIn) cur.detectedIn.add(loc);
  }

  const matchesNeed = (
    needId: string,
    kind: DetectedRepoInfraNeed["kind"],
    svc: typeof services.$inferSelect,
  ): boolean => {
    const prov = svc.provider;
    const lowerName = svc.name.toLowerCase();
    switch (needId) {
      case "postgres":
        return (
          svc.kind === "database" ||
          prov === "neon" ||
          prov === "supabase" ||
          /postgres|pg\b/.test(lowerName)
        );
      case "mysql":
        return svc.kind === "database" && /mysql|mariadb|planetscale/.test(lowerName);
      case "mongodb":
        return svc.kind === "database" && /mongo/.test(lowerName);
      case "sqlite":
        return svc.kind === "database" && /sqlite|turso|libsql/.test(lowerName);
      case "redis":
        return (
          svc.kind === "cache" ||
          prov === "upstash" ||
          /redis|valkey|dragonfly/.test(lowerName)
        );
      case "inngest":
        return prov === "inngest" || (svc.kind === "queue" && lowerName.includes("inngest"));
      case "trigger_dev":
        return prov === "trigger_dev";
      case "sentry":
        return prov === "sentry";
      case "posthog":
        return prov === "posthog";
      case "google_analytics":
        return prov === "google_analytics";
      case "better_stack":
        return prov === "better_stack";
      case "resend":
        return prov === "resend";
      case "cloudflare_dns":
        return prov === "cloudflare_dns" || svc.kind === "dns";
      default:
        return svc.kind === kind;
    }
  };

  return Array.from(merged.values()).map((item) => {
    const matchedSvcs = boardSvcs.filter((svc) => matchesNeed(item.id, item.kind, svc));
    const primary = matchedSvcs[0] ?? null;
    return {
      id: item.id,
      kind: item.kind,
      label: item.label,
      suggestedProviders: Array.from(item.suggestedProviders),
      evidence: Array.from(item.evidence).slice(0, 4),
      detectedIn: Array.from(item.detectedIn).slice(0, 4),
      satisfied: matchedSvcs.length > 0,
      matchedServiceIds: matchedSvcs.map((svc) => svc.id),
      matchedServiceName: primary?.name ?? null,
      matchedProvider: (primary?.provider as ProviderId | undefined) ?? null,
    };
  });
}

interface CachedScanPayload {
  repositories: DetectedRepoSummary[];
  rawApps: DetectedRepoApp[];
  rawInternalPackages: DetectedRepoApp[];
  rawInfraNeeds: DetectedRepoInfraNeed[];
  warnings: string[];
  scannedAt: string;
}

function collectProjectTargetRepos(
  proj: typeof projects.$inferSelect,
  svcRows: ReadonlyArray<typeof services.$inferSelect>,
): Array<{ repoFullName: string; defaultBranch: string }> {
  const repoMap = new Map<string, { repoFullName: string; defaultBranch: string }>();
  const addRepo = (repoFullName: string | null | undefined, defaultBranch?: string | null) => {
    if (!repoFullName || !repoFullName.includes("/")) return;
    const clean = repoFullName.trim();
    const key = clean.toLowerCase();
    if (!repoMap.has(key)) {
      repoMap.set(key, {
        repoFullName: clean,
        defaultBranch: defaultBranch?.trim() || "main",
      });
    }
  };
  for (const r of proj.repositories ?? []) {
    addRepo(r.repoFullName, r.defaultBranch);
  }
  addRepo(proj.repoFullName, proj.defaultBranch);
  for (const s of svcRows) {
    if (s.kind === "repo" && s.provider === "github") {
      const meta = (s.metadata ?? {}) as Record<string, unknown>;
      const branch = typeof meta.defaultBranch === "string" ? meta.defaultBranch : "main";
      addRepo(s.externalId, branch);
    }
  }
  return Array.from(repoMap.values());
}

async function loadProjectScanData(
  api: ApiServices,
  proj: typeof projects.$inferSelect,
  targetRepos: ReadonlyArray<{ repoFullName: string; defaultBranch: string }>,
  ghConn: typeof providerConnections.$inferSelect,
  refresh: boolean,
): Promise<CachedScanPayload> {
  const cacheKey = `board:detected-apps:v2:${proj.id}`;
  if (!refresh) {
    const cached = await api.redis.get(cacheKey).catch(() => null);
    if (cached) {
      try {
        return JSON.parse(cached) as CachedScanPayload;
      } catch {
        // Fall through to fresh scan
      }
    }
  }

  const creds = await getFreshCredentials(api, ghConn);
  const repositories: DetectedRepoSummary[] = [];
  const rawApps: DetectedRepoApp[] = [];
  const rawInternalPackages: DetectedRepoApp[] = [];
  const rawInfraNeeds: DetectedRepoInfraNeed[] = [];
  const warnings: string[] = [];

  const scanResults = await Promise.allSettled(
    targetRepos.map(async (target) => {
      const [owner, repo] = target.repoFullName.split("/");
      if (!owner || !repo) {
        throw new Error(`Invalid repository name: ${target.repoFullName}`);
      }
      return detectGitHubRepoApps(creds, owner, repo, target.defaultBranch);
    }),
  );

  scanResults.forEach((outcome, idx) => {
    const target = targetRepos[idx]!;
    if (outcome.status === "fulfilled") {
      const res: RepoAppsDetectionResult = outcome.value;
      repositories.push({
        repoFullName: res.repoFullName,
        defaultBranch: res.branch,
        isMonorepo: res.isMonorepo,
        workspaceTool: res.workspaceTool,
        packageManager: res.packageManager,
      });
      rawApps.push(...res.apps);
      rawInternalPackages.push(...res.internalPackages);
      rawInfraNeeds.push(...(res.infraNeeds ?? []));
    } else {
      const msg =
        outcome.reason instanceof Error
          ? outcome.reason.message
          : String(outcome.reason);
      if (msg.includes("403") || msg.includes("404")) {
        warnings.push(
          `Could not read ${target.repoFullName} tree — verify GitHub Contents: Read-only access is granted.`,
        );
      } else {
        warnings.push(`Could not scan ${target.repoFullName}: ${msg}`);
      }
      repositories.push({
        repoFullName: target.repoFullName,
        defaultBranch: target.defaultBranch,
        isMonorepo: false,
        workspaceTool: null,
        packageManager: "npm",
      });
    }
  });

  const payload: CachedScanPayload = {
    repositories,
    rawApps,
    rawInternalPackages,
    rawInfraNeeds,
    warnings,
    scannedAt: new Date().toISOString(),
  };

  await api.redis
    .set(cacheKey, JSON.stringify(payload), "EX", DETECTED_APPS_CACHE_TTL_SEC)
    .catch(() => undefined);

  return payload;
}

function inferAttachedLabel(svc: typeof services.$inferSelect): string | null {
  const cfg = (svc.config ?? {}) as Record<string, unknown>;
  const meta = (svc.metadata ?? {}) as Record<string, unknown>;
  if (typeof cfg.attachedLabel === "string" && cfg.attachedLabel.trim()) {
    return cfg.attachedLabel.trim();
  }
  if (typeof cfg.customDomain === "string" && cfg.customDomain.trim()) {
    return cfg.customDomain.trim();
  }
  if (svc.kind === "database") {
    const branch = typeof meta.branch === "string" ? meta.branch : "main";
    return `${svc.provider} · ${branch}`;
  }
  if (svc.kind === "cache") {
    return `${svc.provider}${svc.region ? ` · ${svc.region}` : ""}`;
  }
  if (svc.kind === "repo") {
    const branch = typeof meta.defaultBranch === "string" ? meta.defaultBranch : "main";
    return `branch · ${branch}`;
  }
  if (svc.url) {
    try {
      return new URL(svc.url).host;
    } catch {
      return svc.url;
    }
  }
  return svc.region ?? null;
}

function edgeKindLabel(edgeKind: string): string | undefined {
  switch (edgeKind) {
    case "deploys":
      return "deploys";
    case "dns_route":
      return "routes";
    case "observes":
      return "observes";
    case "connects":
      return "connects";
    default:
      return undefined;
  }
}

async function resolveProject(
  api: ApiServices,
  organizationId: string,
  idOrSlug: string,
) {
  const [proj] = await api.db
    .select()
    .from(projects)
    .where(
      and(
        eq(projects.organizationId, organizationId),
        or(eq(projects.id, idOrSlug), eq(projects.slug, idOrSlug)),
      ),
    )
    .limit(1);
  return proj ?? null;
}

export function createBoardRouter(api: ApiServices) {
  const router = new Hono<{ Variables: ApiEnvVariables }>();

  router.get("/:projectId/board", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");
    const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
    if (!proj) {
      return c.json(
        { error: { code: "not_found", message: "Project not found.", requestId } },
        404,
      );
    }

    const [svcRows, edgeRows, depRows, connRows] = await Promise.all([
      api.db
        .select()
        .from(services)
        .where(
          and(eq(services.organizationId, actor.organizationId), eq(services.projectId, proj.id)),
        )
        .orderBy(asc(services.createdAt)),
      api.db
        .select()
        .from(serviceEdges)
        .where(
          and(
            eq(serviceEdges.organizationId, actor.organizationId),
            eq(serviceEdges.projectId, proj.id),
          ),
        ),
      api.db
        .select()
        .from(deployments)
        .where(
          and(
            eq(deployments.organizationId, actor.organizationId),
            eq(deployments.projectId, proj.id),
          ),
        )
        .orderBy(desc(deployments.startedAt))
        .limit(100),
      api.db
        .select()
        .from(providerConnections)
        .where(
          and(
            eq(providerConnections.organizationId, actor.organizationId),
            eq(providerConnections.status, "active"),
          ),
        )
        .orderBy(desc(providerConnections.updatedAt)),
    ]);

    const latestDepBySvc = new Map<
      string,
      { sha: string | null; status: string; startedAt: string }
    >();
    for (const d of depRows) {
      if (d.serviceId && !latestDepBySvc.has(d.serviceId)) {
        latestDepBySvc.set(d.serviceId, {
          sha: d.commitSha ? d.commitSha.slice(0, 7) : null,
          status: d.status,
          startedAt: d.startedAt.toISOString(),
        });
      }
    }

    const connByProvider = new Map<string, typeof providerConnections.$inferSelect>();
    for (const conn of connRows) {
      if (!connByProvider.has(conn.provider)) connByProvider.set(conn.provider, conn);
    }

    // Exclude standalone GitHub repo nodes from the Infra Board; repo context is displayed directly on deployed blocks.
    const boardSvcRows = svcRows.filter((s) => s.kind !== "repo");
    const boardSvcIdSet = new Set(boardSvcRows.map((s) => s.id));
    const projectRepos = collectProjectTargetRepos(proj, svcRows);
    const primaryRepo = projectRepos[0] ?? null;

    const edges = edgeRows
      .filter((e) => boardSvcIdSet.has(e.sourceServiceId) && boardSvcIdSet.has(e.targetServiceId))
      .map((e) => {
        const normalizedKind = (
          e.edgeKind === "deploys" ||
          e.edgeKind === "dns_route" ||
          e.edgeKind === "observes"
            ? e.edgeKind
            : "connects"
        ) as "deploys" | "connects" | "dns_route" | "observes";
        return {
          id: e.id,
          source: e.sourceServiceId,
          target: e.targetServiceId,
          edgeKind: normalizedKind,
          label: edgeKindLabel(normalizedKind),
        };
      });

    const connectedProviders = PROVIDER_IDS.map((prov) => {
      const conn = connByProvider.get(prov);
      return {
        provider: prov,
        connected: Boolean(conn),
        connectionId: conn?.id ?? null,
        displayName: conn?.displayName ?? null,
      };
    });

    return c.json({
      projectId: proj.id,
      nodes: boardSvcRows.map((s) => {
        const dep = latestDepBySvc.get(s.id);
        const conn = connByProvider.get(s.provider);
        const fwInfo = extractNodeFrameworkInfo(s);
        const cfg = (s.config ?? {}) as Record<string, unknown>;
        const meta = (s.metadata ?? {}) as Record<string, unknown>;
        const rawRepo =
          (typeof cfg.repoFullName === "string" && cfg.repoFullName.trim()) ||
          (typeof meta.repoFullName === "string" && meta.repoFullName.trim()) ||
          (typeof meta.repo === "string" && meta.repo.trim()) ||
          (COMPUTE_KINDS.has(s.kind) ? primaryRepo?.repoFullName ?? null : null);
        const rawBranch =
          (typeof cfg.branch === "string" && cfg.branch.trim()) ||
          (typeof meta.branch === "string" && meta.branch.trim()) ||
          (COMPUTE_KINDS.has(s.kind) ? primaryRepo?.defaultBranch ?? null : null);
        const rawMappedAppId =
          typeof cfg.mappedAppId === "string" &&
          cfg.mappedAppId.trim() &&
          cfg.mappedAppId.trim() !== UNMAPPED_SENTINEL
            ? cfg.mappedAppId.trim()
            : null;
        const statusReason =
          typeof meta.healthReason === "string" && meta.healthReason.trim()
            ? meta.healthReason.trim()
            : null;
        const statusCode =
          typeof meta.healthCode === "string" && meta.healthCode.trim()
            ? meta.healthCode.trim()
            : null;
        return {
          id: s.id,
          label: s.name,
          provider: s.provider as ProviderId,
          kind: s.kind,
          status: s.status,
          url: s.url,
          region: s.region,
          latestCommitSha: dep?.sha ?? null,
          latestDeploymentStatus: dep?.status ?? null,
          latestDeploymentAt: dep?.startedAt ?? null,
          positionX: s.positionX,
          positionY: s.positionY,
          attachedLabel: inferAttachedLabel(s),
          framework: fwInfo.framework,
          frameworkLabel: fwInfo.frameworkLabel,
          rootDirectory: fwInfo.rootDirectory,
          repoFullName: rawRepo,
          branch: rawBranch,
          mappedAppId: rawMappedAppId,
          statusReason,
          statusCode,
          config: s.config ?? {},
          accountLabel: conn?.displayName ?? null,
        };
      }),
      edges,
      connectedProviders,
      generatedAt: new Date().toISOString(),
    });
  });

  /**
   * Read-only GitHub repository tree, framework, and infrastructure dependency detector
   * powered by `@vercel/fs-detectors` + smart Fullstack vs Frontend vs API classification.
   * Matches deployable apps to live services across all hosts and surfaces missing infra.
   */
  router.get(
    "/:projectId/board/detected-apps",
    requireOrgAuth(api, { project: ["read"] }),
    async (c) => {
      const actor = c.get("actor");
      const requestId = c.get("requestId");
      const refresh = c.req.query("refresh") === "1" || c.req.query("refresh") === "true";
      const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
      if (!proj) {
        return c.json(
          { error: { code: "not_found", message: "Project not found.", requestId } },
          404,
        );
      }

      const [svcRows, ghConnRows] = await Promise.all([
        api.db
          .select()
          .from(services)
          .where(
            and(eq(services.organizationId, actor.organizationId), eq(services.projectId, proj.id)),
          )
          .orderBy(asc(services.createdAt)),
        api.db
          .select()
          .from(providerConnections)
          .where(
            and(
              eq(providerConnections.organizationId, actor.organizationId),
              eq(providerConnections.provider, "github"),
              eq(providerConnections.status, "active"),
            ),
          )
          .orderBy(desc(providerConnections.updatedAt))
          .limit(1),
      ]);

      const targetRepos = collectProjectTargetRepos(proj, svcRows);
      const ghConn = ghConnRows[0];

      if (targetRepos.length === 0) {
        return c.json({
          projectId: proj.id,
          repositories: [],
          apps: [],
          internalPackages: [],
          infraNeeds: [],
          warnings: [],
          enrichedCount: 0,
          scannedAt: new Date().toISOString(),
        });
      }

      if (!ghConn) {
        return c.json({
          projectId: proj.id,
          repositories: targetRepos.map((r) => ({
            repoFullName: r.repoFullName,
            defaultBranch: r.defaultBranch,
            isMonorepo: false,
            workspaceTool: null,
            packageManager: "npm" as const,
          })),
          apps: [],
          internalPackages: [],
          infraNeeds: [],
          warnings: [
            "Connect GitHub (with Contents: Read-only) to inspect repository structure and detect frameworks.",
          ],
          enrichedCount: 0,
          scannedAt: new Date().toISOString(),
        });
      }

      const scanData = await loadProjectScanData(api, proj, targetRepos, ghConn, refresh);

      // Match detected deployable apps against live services currently on this project board
      const matchedByAppId = matchDetectedAppsToBoardServices(scanData.rawApps, svcRows);

      // Enrich matched live services in DB whenever GitHub analysis reveals exact framework,
      // repo/rootDirectory, or a higher-precision service kind (e.g. Next.js frontend -> fullstack).
      let enrichedCount = 0;
      const enrichUpdates: Promise<unknown>[] = [];

      for (const app of scanData.rawApps) {
        const svc = matchedByAppId.get(app.id);
        if (!svc) continue;

        const existingCfg = (svc.config ?? {}) as Record<string, unknown>;
        const shouldUpdateKind = COMPUTE_KINDS.has(svc.kind) && svc.kind !== app.kind;
        const shouldUpdateMeta =
          existingCfg.framework !== app.framework ||
          existingCfg.frameworkLabel !== app.frameworkLabel ||
          existingCfg.rootDirectory !== app.rootDirectory ||
          existingCfg.repoFullName !== app.repoFullName ||
          existingCfg.branch !== app.branch ||
          existingCfg.mappedAppId !== app.id;

        if (shouldUpdateKind || shouldUpdateMeta) {
          enrichedCount++;
          const nextConfig: Record<string, unknown> = {
            ...existingCfg,
            mappedAppId: app.id,
            framework: app.framework,
            frameworkLabel: app.frameworkLabel,
            rootDirectory: app.rootDirectory,
            repoFullName: app.repoFullName,
            branch: app.branch,
            detectedKind: app.kind,
          };
          enrichUpdates.push(
            api.db
              .update(services)
              .set({
                ...(shouldUpdateKind ? { kind: app.kind } : {}),
                config: nextConfig,
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(services.id, svc.id),
                  eq(services.organizationId, actor.organizationId),
                ),
              ),
          );
        }
      }

      if (enrichUpdates.length > 0) {
        await Promise.allSettled(enrichUpdates);
      }

      const enrichItem = (app: DetectedRepoApp): DetectedRepoAppItem => {
        const svc = matchedByAppId.get(app.id);
        return {
          ...app,
          mappedServiceId: svc?.id ?? null,
          mappedServiceName: svc?.name ?? null,
          mappedProvider: (svc?.provider as ProviderId | undefined) ?? null,
        };
      };

      const infraNeeds = evaluateInfraNeeds(scanData.rawInfraNeeds ?? [], svcRows);

      return c.json({
        projectId: proj.id,
        repositories: scanData.repositories,
        apps: scanData.rawApps.map(enrichItem),
        internalPackages: scanData.rawInternalPackages.map(enrichItem),
        infraNeeds,
        warnings: scanData.warnings,
        enrichedCount,
        scannedAt: scanData.scannedAt,
      });
    },
  );

  /**
   * Manually assign or clear which Project Tree deployable app a live board service maps to.
   * Persists in `services.config.mappedAppId` and updates the service's framework & kind.
   */
  router.patch(
    "/:projectId/board/services/:serviceId/mapping",
    requireOrgAuth(api, { project: ["update"] }),
    async (c) => {
      const actor = c.get("actor");
      const requestId = c.get("requestId");
      const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
      if (!proj) {
        return c.json(
          { error: { code: "not_found", message: "Project not found.", requestId } },
          404,
        );
      }
      const serviceId = c.req.param("serviceId");

      const body = await c.req.json().catch(() => null);
      const parsed = UpdateServiceMappingSchema.safeParse(body);
      if (!parsed.success) {
        return c.json(
          { error: { code: "validation_error", message: "Invalid mapping payload.", requestId } },
          400,
        );
      }

      const [svcRows, ghConnRows] = await Promise.all([
        api.db
          .select()
          .from(services)
          .where(
            and(eq(services.organizationId, actor.organizationId), eq(services.projectId, proj.id)),
          ),
        api.db
          .select()
          .from(providerConnections)
          .where(
            and(
              eq(providerConnections.organizationId, actor.organizationId),
              eq(providerConnections.provider, "github"),
              eq(providerConnections.status, "active"),
            ),
          )
          .orderBy(desc(providerConnections.updatedAt))
          .limit(1),
      ]);

      const targetSvc = svcRows.find((s) => s.id === serviceId);
      if (!targetSvc) {
        return c.json(
          { error: { code: "not_found", message: "Service not found on this board.", requestId } },
          404,
        );
      }

      const existingCfg = (targetSvc.config ?? {}) as Record<string, unknown>;

      if (parsed.data.appId === null) {
        const nextConfig: Record<string, unknown> = { ...existingCfg };
        nextConfig.mappedAppId = UNMAPPED_SENTINEL;
        delete nextConfig.rootDirectory;
        delete nextConfig.detectedKind;
        await api.db
          .update(services)
          .set({ config: nextConfig, updatedAt: new Date() })
          .where(eq(services.id, targetSvc.id));

        return c.json({ ok: true, serviceId: targetSvc.id, appId: null });
      }

      const targetRepos = collectProjectTargetRepos(proj, svcRows);
      const ghConn = ghConnRows[0];
      if (!ghConn || targetRepos.length === 0) {
        return c.json(
          {
            error: {
              code: "precondition_failed",
              message: "GitHub connection with repository access is required to map project tree apps.",
              requestId,
            },
          },
          400,
        );
      }

      const scanData = await loadProjectScanData(api, proj, targetRepos, ghConn, false);
      const app = scanData.rawApps.find((a) => a.id === parsed.data.appId);
      if (!app) {
        return c.json(
          { error: { code: "not_found", message: "Detected app not found in project tree.", requestId } },
          404,
        );
      }

      // Keep 1:1 mapping hygiene by clearing any sibling service previously pinned to this appId
      const clearSiblingUpdates = svcRows
        .filter((s) => {
          if (s.id === targetSvc.id) return false;
          const cfg = (s.config ?? {}) as Record<string, unknown>;
          return cfg.mappedAppId === app.id;
        })
        .map((sibling) => {
          const sibCfg = { ...((sibling.config ?? {}) as Record<string, unknown>) };
          sibCfg.mappedAppId = UNMAPPED_SENTINEL;
          delete sibCfg.rootDirectory;
          delete sibCfg.detectedKind;
          return api.db
            .update(services)
            .set({ config: sibCfg, updatedAt: new Date() })
            .where(eq(services.id, sibling.id));
        });

      const nextConfig: Record<string, unknown> = {
        ...existingCfg,
        mappedAppId: app.id,
        repoFullName: app.repoFullName,
        branch: app.branch,
        rootDirectory: app.rootDirectory,
        framework: app.framework,
        frameworkLabel: app.frameworkLabel,
        detectedKind: app.kind,
      };

      await Promise.all([
        ...clearSiblingUpdates,
        api.db
          .update(services)
          .set({
            ...(COMPUTE_KINDS.has(targetSvc.kind) ? { kind: app.kind } : {}),
            config: nextConfig,
            updatedAt: new Date(),
          })
          .where(eq(services.id, targetSvc.id)),
      ]);

      return c.json({
        ok: true,
        serviceId: targetSvc.id,
        appId: app.id,
        kind: COMPUTE_KINDS.has(targetSvc.kind) ? app.kind : targetSvc.kind,
        framework: app.framework,
        frameworkLabel: app.frameworkLabel,
        rootDirectory: app.rootDirectory,
        repoFullName: app.repoFullName,
      });
    },
  );

  router.patch(
    "/:projectId/board/layout",
    requireOrgAuth(api, { project: ["update"] }),
    async (c) => {
      const actor = c.get("actor");
      const requestId = c.get("requestId");
      const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
      if (!proj) {
        return c.json(
          { error: { code: "not_found", message: "Project not found.", requestId } },
          404,
        );
      }
      const body = await c.req.json().catch(() => null);
      const parsed = SaveBoardLayoutSchema.safeParse(body);
      if (!parsed.success) {
        return c.json(
          { error: { code: "validation_error", message: "Invalid layout payload.", requestId } },
          400,
        );
      }

      await Promise.all(
        parsed.data.positions.map((p) =>
          api.db
            .update(services)
            .set({ positionX: p.x, positionY: p.y, updatedAt: new Date() })
            .where(
              and(
                eq(services.id, p.serviceId),
                eq(services.organizationId, actor.organizationId),
                eq(services.projectId, proj.id),
              ),
            ),
        ),
      );

      return c.json({ ok: true });
    },
  );

  /**
   * Link one or more live services discovered from connected providers onto this project's Infra Board.
   * Purely a Stepfield mapping update — never touches external providers.
   */
  router.post(
    "/:projectId/board/link",
    requireOrgAuth(api, { project: ["update"] }),
    async (c) => {
      const actor = c.get("actor");
      const requestId = c.get("requestId");
      const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
      if (!proj) {
        return c.json(
          { error: { code: "not_found", message: "Project not found.", requestId } },
          404,
        );
      }

      const body = await c.req.json().catch(() => null);
      const parsed = LinkBoardServicesSchema.safeParse(body);
      if (!parsed.success) {
        return c.json(
          {
            error: {
              code: "validation_error",
              message: parsed.error.issues[0]?.message ?? "Select at least one service to map.",
              requestId,
            },
          },
          400,
        );
      }

      const uniqueIds = Array.from(new Set(parsed.data.serviceIds));
      const matched = await api.db
        .select({ id: services.id })
        .from(services)
        .where(
          and(
            eq(services.organizationId, actor.organizationId),
            inArray(services.id, uniqueIds),
          ),
        );

      if (matched.length === 0) {
        return c.json(
          { error: { code: "not_found", message: "No matching services found.", requestId } },
          404,
        );
      }

      const targetIds = matched.map((m) => m.id);
      const now = new Date();
      await Promise.all([
        api.db
          .update(services)
          .set({ projectId: proj.id, updatedAt: now })
          .where(
            and(
              eq(services.organizationId, actor.organizationId),
              inArray(services.id, targetIds),
            ),
          ),
        api.db
          .update(deployments)
          .set({ projectId: proj.id })
          .where(
            and(
              eq(deployments.organizationId, actor.organizationId),
              inArray(deployments.serviceId, targetIds),
            ),
          ),
        api.db
          .update(incidents)
          .set({ projectId: proj.id, updatedAt: now })
          .where(
            and(
              eq(incidents.organizationId, actor.organizationId),
              inArray(incidents.serviceId, targetIds),
            ),
          ),
      ]);

      await recordAuditEvent(api.db, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        action: "board.services_linked",
        resourceType: "project",
        resourceId: proj.id,
        requestId,
        metadata: { serviceIds: targetIds },
      });

      api.events.publish(
        makeStreamEvent(actor.organizationId, "topology.updated", { projectId: proj.id }),
      );

      return c.json({ ok: true, linkedCount: targetIds.length, serviceIds: targetIds });
    },
  );

  /**
   * Unlink a service from this project's Infra Board.
   * Strictly local to Stepfield — never modifies or deletes resources in external providers.
   */
  router.delete(
    "/:projectId/board/services/:serviceId",
    requireOrgAuth(api, { project: ["update"] }),
    async (c) => {
      const actor = c.get("actor");
      const requestId = c.get("requestId");
      const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
      if (!proj) {
        return c.json(
          { error: { code: "not_found", message: "Project not found.", requestId } },
          404,
        );
      }
      const serviceId = c.req.param("serviceId");

      const [existing] = await api.db
        .select()
        .from(services)
        .where(
          and(
            eq(services.id, serviceId),
            eq(services.organizationId, actor.organizationId),
            eq(services.projectId, proj.id),
          ),
        )
        .limit(1);

      if (!existing) {
        return c.json(
          { error: { code: "not_found", message: "Service not found on this board.", requestId } },
          404,
        );
      }

      await Promise.all([
        api.db
          .delete(serviceEdges)
          .where(
            and(
              eq(serviceEdges.organizationId, actor.organizationId),
              eq(serviceEdges.projectId, proj.id),
              or(
                eq(serviceEdges.sourceServiceId, serviceId),
                eq(serviceEdges.targetServiceId, serviceId),
              ),
            ),
          ),
        api.db
          .update(services)
          .set({ projectId: null, positionX: null, positionY: null, updatedAt: new Date() })
          .where(eq(services.id, serviceId)),
      ]);

      await recordAuditEvent(api.db, {
        organizationId: actor.organizationId,
        actorUserId: actor.userId,
        actorType: actor.actorType,
        actorId: actor.actorId,
        action: "board.service_unlinked",
        resourceType: "service",
        resourceId: serviceId,
        requestId,
        metadata: { projectId: proj.id, name: existing.name, provider: existing.provider },
      });

      api.events.publish(
        makeStreamEvent(actor.organizationId, "topology.updated", { projectId: proj.id }),
      );

      return c.json({ ok: true, id: serviceId });
    },
  );

  router.post(
    "/:projectId/board/edges",
    requireOrgAuth(api, { project: ["update"] }),
    async (c) => {
      const actor = c.get("actor");
      const requestId = c.get("requestId");
      const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
      if (!proj) {
        return c.json(
          { error: { code: "not_found", message: "Project not found.", requestId } },
          404,
        );
      }

      const body = await c.req.json().catch(() => null);
      const parsed = CreateServiceEdgeSchema.safeParse(body);
      if (!parsed.success) {
        return c.json(
          { error: { code: "validation_error", message: "Invalid connection edge.", requestId } },
          400,
        );
      }

      if (parsed.data.sourceServiceId === parsed.data.targetServiceId) {
        return c.json(
          { error: { code: "validation_error", message: "Cannot connect a service to itself.", requestId } },
          400,
        );
      }

      const pair = await api.db
        .select({ id: services.id, name: services.name, kind: services.kind })
        .from(services)
        .where(
          and(
            eq(services.organizationId, actor.organizationId),
            eq(services.projectId, proj.id),
            inArray(services.id, [parsed.data.sourceServiceId, parsed.data.targetServiceId]),
          ),
        );

      const src = pair.find((s) => s.id === parsed.data.sourceServiceId);
      const tgt = pair.find((s) => s.id === parsed.data.targetServiceId);
      if (!src || !tgt) {
        return c.json(
          { error: { code: "not_found", message: "Both services must belong to this project board.", requestId } },
          404,
        );
      }

      const inferredKind =
        src.kind === "repo"
          ? "deploys"
          : src.kind === "dns" || tgt.kind === "dns"
            ? "dns_route"
            : src.kind === "observability" || tgt.kind === "observability"
              ? "observes"
              : parsed.data.edgeKind;

      const id = randomUUID();
      await api.db
        .insert(serviceEdges)
        .values({
          id,
          organizationId: actor.organizationId,
          projectId: proj.id,
          sourceServiceId: src.id,
          targetServiceId: tgt.id,
          edgeKind: inferredKind,
        })
        .onConflictDoNothing({
          target: [
            serviceEdges.projectId,
            serviceEdges.sourceServiceId,
            serviceEdges.targetServiceId,
            serviceEdges.edgeKind,
          ],
        });

      api.events.publish(
        makeStreamEvent(actor.organizationId, "topology.updated", { projectId: proj.id }),
      );

      return c.json(
        {
          id,
          edgeKind: inferredKind,
          sourceServiceId: src.id,
          targetServiceId: tgt.id,
          sourceName: src.name,
          targetName: tgt.name,
        },
        201,
      );
    },
  );

  router.patch(
    "/:projectId/board/edges/:edgeId",
    requireOrgAuth(api, { project: ["update"] }),
    async (c) => {
      const actor = c.get("actor");
      const requestId = c.get("requestId");
      const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
      if (!proj) {
        return c.json(
          { error: { code: "not_found", message: "Project not found.", requestId } },
          404,
        );
      }

      const edgeId = c.req.param("edgeId");
      const [existing] = await api.db
        .select()
        .from(serviceEdges)
        .where(
          and(
            eq(serviceEdges.id, edgeId),
            eq(serviceEdges.organizationId, actor.organizationId),
            eq(serviceEdges.projectId, proj.id),
          ),
        )
        .limit(1);

      if (!existing) {
        return c.json(
          { error: { code: "not_found", message: "Connection edge not found.", requestId } },
          404,
        );
      }

      const body = (await c.req.json().catch(() => null)) as {
        edgeKind?: string;
        reverse?: boolean;
      } | null;

      const allowedKinds = new Set(["deploys", "connects", "dns_route", "observes"]);
      const nextKind =
        body?.edgeKind && allowedKinds.has(body.edgeKind)
          ? body.edgeKind
          : existing.edgeKind;
      const nextSource = body?.reverse ? existing.targetServiceId : existing.sourceServiceId;
      const nextTarget = body?.reverse ? existing.sourceServiceId : existing.targetServiceId;

      await api.db
        .update(serviceEdges)
        .set({
          edgeKind: nextKind,
          sourceServiceId: nextSource,
          targetServiceId: nextTarget,
        })
        .where(eq(serviceEdges.id, existing.id));

      api.events.publish(
        makeStreamEvent(actor.organizationId, "topology.updated", { projectId: proj.id }),
      );

      return c.json({
        ok: true,
        id: existing.id,
        edgeKind: nextKind,
        sourceServiceId: nextSource,
        targetServiceId: nextTarget,
      });
    },
  );

  router.delete(
    "/:projectId/board/edges/:edgeId",
    requireOrgAuth(api, { project: ["update"] }),
    async (c) => {
      const actor = c.get("actor");
      const requestId = c.get("requestId");
      const proj = await resolveProject(api, actor.organizationId, c.req.param("projectId"));
      if (!proj) {
        return c.json(
          { error: { code: "not_found", message: "Project not found.", requestId } },
          404,
        );
      }

      const edgeId = c.req.param("edgeId");
      await api.db
        .delete(serviceEdges)
        .where(
          and(
            eq(serviceEdges.id, edgeId),
            eq(serviceEdges.organizationId, actor.organizationId),
            eq(serviceEdges.projectId, proj.id),
          ),
        );

      api.events.publish(
        makeStreamEvent(actor.organizationId, "topology.updated", { projectId: proj.id }),
      );

      return c.json({ ok: true, id: edgeId });
    },
  );

  return router;
}
