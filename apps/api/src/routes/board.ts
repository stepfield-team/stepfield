import { randomUUID } from "node:crypto";
import { recordAuditEvent } from "@stepfield/auth/hooks";
import {
  defaultFrameworkLabel,
  detectGitHubRepoApps,
  normalizeFrameworkSlug,
  type DetectedRepoApp,
  type RepoAppsDetectionResult,
} from "@stepfield/connectors/repo-detector";
import {
  CreateServiceEdgeSchema,
  LinkBoardServicesSchema,
  PROVIDER_IDS,
  SaveBoardLayoutSchema,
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

    for (const svc of computeServices) {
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
      const svcFwRaw =
        typeof cfg.framework === "string"
          ? cfg.framework
          : typeof meta.framework === "string"
            ? meta.framework
            : null;
      const svcFw = svcFwRaw ? normalizeFrameworkSlug(svcFwRaw) : null;

      let score = 0;

      // 1. Explicit rootDirectory match (e.g. Vercel rootDirectory or Coolify base_directory)
      if (svcRoot && svcRoot === appDir) {
        score = Math.max(score, 100);
      }

      // 2. Explicit Dockerfile match (e.g. Coolify /dockerfiles/Dockerfile.api)
      if (svcDocker && appDocker && svcDocker === appDocker) {
        score = Math.max(score, 96);
      }

      // 3. Single deployable app in this repo matched to a service from the same repo
      if (singleAppRepo && appDir === "." && svcRepo === appRepo) {
        score = Math.max(score, 90);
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
        score = Math.max(score, svcRepo === appRepo ? 82 : 70);
      } else if (singleAppRepo && appDir === "." && svcNameLower.includes(repoName)) {
        score = Math.max(score, 68);
      }

      // 5. Fallback for single-app repo + single compute service on the board
      if (score === 0 && singleAppRepo && apps.length === 1 && computeServices.length === 1) {
        score = 65;
      }

      if (score > 0) {
        if (svcRepo === appRepo) score += 12;
        if (svcFw && svcFw === app.framework) score += 8;
        if (score >= 60) {
          candidates.push({ appId: app.id, service: svc, score });
        }
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const matched = new Map<string, typeof services.$inferSelect>();
  const usedServiceIds = new Set<string>();
  for (const pair of candidates) {
    if (matched.has(pair.appId) || usedServiceIds.has(pair.service.id)) continue;
    matched.set(pair.appId, pair.service);
    usedServiceIds.add(pair.service.id);
  }
  return matched;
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

    const explicitPairs = new Set(edgeRows.map((e) => `${e.sourceServiceId}->${e.targetServiceId}`));
    const edges = edgeRows.map((e) => {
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

    // Build implicit deploys edges from attached GitHub repo nodes to linked hosting services
    const repoNodes = svcRows.filter((s) => s.kind === "repo");
    const primaryRepoNode = repoNodes[0];
    if (primaryRepoNode) {
      const repoNodeByLower = new Map(
        repoNodes.map((r) => [r.externalId.toLowerCase(), r]),
      );
      for (const s of svcRows) {
        if (
          s.kind === "frontend" ||
          s.kind === "fullstack" ||
          s.kind === "api" ||
          s.kind === "worker"
        ) {
          const cfg = (s.config ?? {}) as Record<string, unknown>;
          const meta = (s.metadata ?? {}) as Record<string, unknown>;
          const preferredRepo =
            typeof cfg.repoFullName === "string" && cfg.repoFullName.trim()
              ? cfg.repoFullName.trim().toLowerCase()
              : typeof meta.repo === "string" && meta.repo.trim()
                ? meta.repo.trim().toLowerCase()
                : null;
          const sourceRepoNode =
            (preferredRepo ? repoNodeByLower.get(preferredRepo) : undefined) ?? primaryRepoNode;
          if (!explicitPairs.has(`${sourceRepoNode.id}->${s.id}`)) {
            edges.push({
              id: `implicit-${sourceRepoNode.id}->${s.id}`,
              source: sourceRepoNode.id,
              target: s.id,
              edgeKind: "deploys",
              label: "deploys",
            });
          }
        }
      }
    }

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
      nodes: svcRows.map((s) => {
        const dep = latestDepBySvc.get(s.id);
        const conn = connByProvider.get(s.provider);
        const fwInfo = extractNodeFrameworkInfo(s);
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
   * Read-only GitHub repository tree & framework detection powered by `@vercel/fs-detectors`
   * plus smart Fullstack vs. Frontend vs. API classification.
   * Matches deployable apps to live services on this board and automatically upgrades
   * misclassified service kinds (e.g. Next.js Vercel apps from frontend -> fullstack).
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

      // Gather every GitHub repository attached to this project (project settings + repo board nodes)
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

      const targetRepos = Array.from(repoMap.values());
      const ghConn = ghConnRows[0];

      if (targetRepos.length === 0) {
        return c.json({
          projectId: proj.id,
          repositories: [],
          apps: [],
          internalPackages: [],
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
          warnings: [
            "Connect GitHub (with Contents: Read-only) to inspect repository structure and detect frameworks.",
          ],
          enrichedCount: 0,
          scannedAt: new Date().toISOString(),
        });
      }

      interface CachedScanPayload {
        repositories: DetectedRepoSummary[];
        rawApps: DetectedRepoApp[];
        rawInternalPackages: DetectedRepoApp[];
        warnings: string[];
        scannedAt: string;
      }

      const cacheKey = `board:detected-apps:v1:${proj.id}`;
      let scanData: CachedScanPayload | null = null;

      if (!refresh) {
        const cached = await api.redis.get(cacheKey).catch(() => null);
        if (cached) {
          try {
            scanData = JSON.parse(cached) as CachedScanPayload;
          } catch {
            scanData = null;
          }
        }
      }

      if (!scanData) {
        const creds = await getFreshCredentials(api, ghConn);
        const repositories: DetectedRepoSummary[] = [];
        const rawApps: DetectedRepoApp[] = [];
        const rawInternalPackages: DetectedRepoApp[] = [];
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

        scanData = {
          repositories,
          rawApps,
          rawInternalPackages,
          warnings,
          scannedAt: new Date().toISOString(),
        };

        await api.redis
          .set(cacheKey, JSON.stringify(scanData), "EX", DETECTED_APPS_CACHE_TTL_SEC)
          .catch(() => undefined);
      }

      // Match detected deployable apps against live services currently on this project board
      const matchedByAppId = matchDetectedAppsToBoardServices(scanData.rawApps, svcRows);

      // Enrich matched live services in DB whenever GitHub analysis reveals exact framework
      // or a higher-precision service kind (e.g. Next.js Vercel frontend -> fullstack).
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
          existingCfg.repoFullName !== app.repoFullName;

        if (shouldUpdateKind || shouldUpdateMeta) {
          enrichedCount++;
          const nextConfig: Record<string, unknown> = {
            ...existingCfg,
            framework: app.framework,
            frameworkLabel: app.frameworkLabel,
            rootDirectory: app.rootDirectory,
            repoFullName: app.repoFullName,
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
        api.events.publish(
          makeStreamEvent(actor.organizationId, "topology.updated", { projectId: proj.id }),
        );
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

      return c.json({
        projectId: proj.id,
        repositories: scanData.repositories,
        apps: scanData.rawApps.map(enrichItem),
        internalPackages: scanData.rawInternalPackages.map(enrichItem),
        warnings: scanData.warnings,
        enrichedCount,
        scannedAt: scanData.scannedAt,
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
