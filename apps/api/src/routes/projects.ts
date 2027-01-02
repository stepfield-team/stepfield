import { randomUUID } from "node:crypto";
import { recordAuditEvent } from "@stepfield/auth/hooks";
import { isWithinLimit } from "@stepfield/contracts/billing";
import {
  AlertThresholdsSchema,
  CreateProjectSchema,
  UpdateProjectSchema,
  type AlertRule,
  type PollIntervalSeconds,
  type ProjectBackfillStatus,
  type ProjectSettings,
  type ProjectSettingsLastSyncStats,
  type ProjectSettingsSummary,
} from "@stepfield/contracts";
import {
  deployments,
  incidents,
  monitors,
  projectServices,
  projects,
  providerConnections,
  serviceEdges,
  services,
  spendSnapshots,
  syntheticProbes,
} from "@stepfield/db/schema";
import { and, count, desc, eq, inArray, isNull, ne, or, sql } from "@stepfield/db/operators";
import { Hono } from "hono";
import type { ApiEnvVariables, ApiServices } from "../context";
import {
  backfillProviderMetrics,
  getProjectBackfillStatus,
  setProjectBackfillStatus,
} from "../jobs/backfill";
import { makeStreamEvent } from "../events";
import { syncOrgProjectConnections } from "../jobs/processor";
import { getOrgPlanContext } from "../lib/billing";
import { requireOrgAuth } from "../middleware/auth";

export function normalizeProjectRepositories(
  rawList: ReadonlyArray<{ repoFullName: string; defaultBranch?: string | null }> | null | undefined,
  fallbackRepo?: string | null,
  fallbackBranch?: string | null,
): Array<{ repoFullName: string; defaultBranch: string }> {
  const seen = new Set<string>();
  const out: Array<{ repoFullName: string; defaultBranch: string }> = [];

  for (const item of rawList ?? []) {
    const clean = item.repoFullName?.trim();
    if (!clean || !clean.includes("/")) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      repoFullName: clean,
      defaultBranch: item.defaultBranch?.trim() || "main",
    });
  }

  const fb = fallbackRepo?.trim();
  if (out.length === 0 && fb && fb.includes("/")) {
    out.push({
      repoFullName: fb,
      defaultBranch: fallbackBranch?.trim() || "main",
    });
  }

  return out;
}

const VALID_POLL_INTERVALS = new Set<number>([30, 60, 120, 300, 600]);
const LOG_CAPABLE_PROVIDERS = new Set([
  "coolify",
  "vercel",
  "render",
  "railway",
  "fly",
  "supabase",
]);
const METRIC_CAPABLE_PROVIDERS = new Set([
  "vercel",
  "railway",
  "render",
  "fly",
  "neon",
  "supabase",
  "upstash",
  "cloudflare_dns",
  "posthog",
  "google_analytics",
  "sentry",
  "better_stack",
]);

function normalizeProjectSettings(raw: unknown): ProjectSettings {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const rawPoll = typeof obj.pollIntervalSeconds === "number" ? obj.pollIntervalSeconds : 30;
  const pollIntervalSeconds = (
    VALID_POLL_INTERVALS.has(rawPoll) ? rawPoll : 30
  ) as PollIntervalSeconds;
  const rawDays = typeof obj.backfillDays === "number" ? Math.round(obj.backfillDays) : 14;
  const backfillDays = Math.max(1, Math.min(30, rawDays));
  const defaultNotificationEmail =
    typeof obj.defaultNotificationEmail === "string" && obj.defaultNotificationEmail.trim()
      ? obj.defaultNotificationEmail.trim()
      : null;
  const parsedThresholds =
    obj.alertThresholds && typeof obj.alertThresholds === "object"
      ? AlertThresholdsSchema.partial().safeParse(obj.alertThresholds)
      : null;
  return {
    pollIntervalSeconds,
    backfillDays,
    notifyOnDeployFailure: obj.notifyOnDeployFailure !== false,
    notifyOnSpikes: obj.notifyOnSpikes !== false,
    defaultNotificationEmail,
    ...(parsedThresholds?.success && Object.keys(parsedThresholds.data).length > 0
      ? { alertThresholds: parsedThresholds.data }
      : {}),
  };
}

function serializeProject(
  row: typeof projects.$inferSelect,
  stats?: {
    services: number;
    onlineServices?: number;
    providers?: string[];
    deployments: number;
    openIncidents: number;
    latestDeploymentStatus: string | null;
    latestDeploymentAt: string | null;
  },
  backfillStatus?: ProjectBackfillStatus | null,
) {
  const repositories = normalizeProjectRepositories(
    row.repositories,
    row.repoFullName,
    row.defaultBranch,
  );
  return {
    id: row.id,
    organizationId: row.organizationId,
    name: row.name,
    slug: row.slug,
    environment: row.environment,
    description: row.description,
    repoFullName: repositories[0]?.repoFullName ?? row.repoFullName,
    defaultBranch: repositories[0]?.defaultBranch ?? row.defaultBranch,
    repositories,
    settings: normalizeProjectSettings(row.settings),
    ...(backfillStatus !== undefined ? { backfillStatus } : {}),
    status: (row.status === "archived" ? "archived" : "active") as "active" | "archived",
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    ...(stats
      ? {
          counts: {
            services: stats.services,
            ...(typeof stats.onlineServices === "number"
              ? { onlineServices: stats.onlineServices }
              : {}),
            deployments: stats.deployments,
            openIncidents: stats.openIncidents,
          },
          ...(stats.providers ? { providers: stats.providers } : {}),
          latestDeploymentStatus: stats.latestDeploymentStatus,
          latestDeploymentAt: stats.latestDeploymentAt,
        }
      : {}),
  };
}

function summarizeProjectProviders(
  rows: ReadonlyArray<{ provider: string; kind: string; status: string }>,
  hasRepo: boolean,
): { services: number; onlineServices: number; providers: string[] } {
  const nonRepo = rows.filter((r) => r.kind !== "repo");
  const onlineServices = nonRepo.filter((r) => r.status === "healthy").length;
  const seen = new Set<string>();
  const ordered: string[] = [];
  // Show runtime/hosting/data providers first, followed by GitHub repository link.
  for (const r of nonRepo) {
    if (!seen.has(r.provider)) {
      seen.add(r.provider);
      ordered.push(r.provider);
    }
  }
  for (const r of rows) {
    if (!seen.has(r.provider)) {
      seen.add(r.provider);
      ordered.push(r.provider);
    }
  }
  if (hasRepo && !seen.has("github")) {
    ordered.push("github");
  }
  return {
    services: nonRepo.length,
    onlineServices,
    providers: ordered,
  };
}

export function createProjectsRouter(api: ApiServices) {
  const router = new Hono<{ Variables: ApiEnvVariables }>();

  router.get("/", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const orgId = actor.organizationId;

    const [rows, projectSvcRows, depCounts, incCounts, latestDeps] = await Promise.all([
      api.db
        .select()
        .from(projects)
        .where(eq(projects.organizationId, orgId))
        .orderBy(desc(projects.createdAt)),
      api.db
        .select({
          projectId: projectServices.projectId,
          provider: services.provider,
          kind: services.kind,
          status: services.status,
        })
        .from(projectServices)
        .innerJoin(services, eq(projectServices.serviceId, services.id))
        .where(
          and(
            eq(projectServices.organizationId, orgId),
            eq(services.organizationId, orgId),
          ),
        ),
      api.db
        .select({ projectId: deployments.projectId, v: count() })
        .from(deployments)
        .where(eq(deployments.organizationId, orgId))
        .groupBy(deployments.projectId),
      api.db
        .select({ projectId: incidents.projectId, v: count() })
        .from(incidents)
        .where(and(eq(incidents.organizationId, orgId), ne(incidents.status, "resolved")))
        .groupBy(incidents.projectId),
      api.db
        .select({
          projectId: deployments.projectId,
          status: deployments.status,
          startedAt: deployments.startedAt,
        })
        .from(deployments)
        .where(eq(deployments.organizationId, orgId))
        .orderBy(desc(deployments.startedAt))
        .limit(250),
    ]);

    const svcsByProject = new Map<
      string,
      Array<{ provider: string; kind: string; status: string }>
    >();
    for (const r of projectSvcRows) {
      if (!r.projectId) continue;
      const list = svcsByProject.get(r.projectId) ?? [];
      list.push({ provider: r.provider, kind: r.kind, status: r.status });
      svcsByProject.set(r.projectId, list);
    }
    const depMap = new Map<string, number>();
    for (const r of depCounts) {
      if (r.projectId) depMap.set(r.projectId, Number(r.v));
    }
    const incMap = new Map<string, number>();
    for (const r of incCounts) {
      if (r.projectId) incMap.set(r.projectId, Number(r.v));
    }
    const latestMap = new Map<string, { status: string; startedAt: string }>();
    for (const d of latestDeps) {
      if (d.projectId && !latestMap.has(d.projectId)) {
        latestMap.set(d.projectId, {
          status: d.status,
          startedAt: d.startedAt.toISOString(),
        });
      }
    }

    const backfillStatuses = await Promise.all(
      rows.map((r) => getProjectBackfillStatus(api, r.id)),
    );

    return c.json({
      items: rows.map((r, i) => {
        const latest = latestMap.get(r.id);
        const hasRepo = Boolean(
          r.repoFullName || (Array.isArray(r.repositories) && r.repositories.length > 0),
        );
        const svcSummary = summarizeProjectProviders(svcsByProject.get(r.id) ?? [], hasRepo);
        return serializeProject(
          r,
          {
            services: svcSummary.services,
            onlineServices: svcSummary.onlineServices,
            providers: svcSummary.providers,
            deployments: depMap.get(r.id) ?? 0,
            openIncidents: incMap.get(r.id) ?? 0,
            latestDeploymentStatus: latest?.status ?? null,
            latestDeploymentAt: latest?.startedAt ?? null,
          },
          backfillStatuses[i] ?? null,
        );
      }),
    });
  });

  router.get("/:idOrSlug", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");
    const idOrSlug = c.req.param("idOrSlug");
    const orgId = actor.organizationId;

    const [row] = await api.db
      .select()
      .from(projects)
      .where(
        and(
          eq(projects.organizationId, orgId),
          or(eq(projects.id, idOrSlug), eq(projects.slug, idOrSlug)),
        ),
      )
      .limit(1);

    if (!row) {
      return c.json(
        { error: { code: "not_found", message: "Project not found.", requestId } },
        404,
      );
    }

    const [projectSvcRows, depCountRow, incCountRow, latestDepRows] = await Promise.all([
      api.db
        .select({
          provider: services.provider,
          kind: services.kind,
          status: services.status,
        })
        .from(projectServices)
        .innerJoin(services, eq(projectServices.serviceId, services.id))
        .where(
          and(
            eq(projectServices.organizationId, orgId),
            eq(projectServices.projectId, row.id),
            eq(services.organizationId, orgId),
          ),
        ),
      api.db
        .select({ v: count() })
        .from(deployments)
        .where(and(eq(deployments.organizationId, orgId), eq(deployments.projectId, row.id))),
      api.db
        .select({ v: count() })
        .from(incidents)
        .where(
          and(
            eq(incidents.organizationId, orgId),
            eq(incidents.projectId, row.id),
            ne(incidents.status, "resolved"),
          ),
        ),
      api.db
        .select({ status: deployments.status, startedAt: deployments.startedAt })
        .from(deployments)
        .where(and(eq(deployments.organizationId, orgId), eq(deployments.projectId, row.id)))
        .orderBy(desc(deployments.startedAt))
        .limit(1),
    ]);

    const backfillStatus = await getProjectBackfillStatus(api, row.id);
    const hasRepo = Boolean(
      row.repoFullName || (Array.isArray(row.repositories) && row.repositories.length > 0),
    );
    const svcSummary = summarizeProjectProviders(projectSvcRows, hasRepo);
    return c.json(
      serializeProject(
        row,
        {
          services: svcSummary.services,
          onlineServices: svcSummary.onlineServices,
          providers: svcSummary.providers,
          deployments: Number(depCountRow[0]?.v ?? 0),
          openIncidents: Number(incCountRow[0]?.v ?? 0),
          latestDeploymentStatus: latestDepRows[0]?.status ?? null,
          latestDeploymentAt: latestDepRows[0]?.startedAt.toISOString() ?? null,
        },
        backfillStatus,
      ),
    );
  });

  router.post("/", requireOrgAuth(api, { project: ["create"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");
    const body = await c.req.json().catch(() => null);
    const parsed = CreateProjectSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "validation_error",
            message: parsed.error.issues[0]?.message ?? "Invalid project payload.",
            requestId,
          },
        },
        400,
      );
    }

    // Hard gate: projects require an active GitHub connection first
    const [activeGitHub] = await api.db
      .select({ id: providerConnections.id })
      .from(providerConnections)
      .where(
        and(
          eq(providerConnections.organizationId, actor.organizationId),
          eq(providerConnections.provider, "github"),
          eq(providerConnections.status, "active"),
        ),
      )
      .limit(1);

    if (!activeGitHub) {
      return c.json(
        {
          error: {
            code: "github_required",
            message: "Connect GitHub before creating a project.",
            requestId,
          },
        },
        409,
      );
    }

    const planCtx = await getOrgPlanContext(api.db, actor.organizationId);
    const id = randomUUID();
    const resolvedRepos = normalizeProjectRepositories(
      parsed.data.repositories,
      parsed.data.repoFullName,
      parsed.data.defaultBranch,
    );
    const primaryRepo = resolvedRepos[0];
    if (!primaryRepo) {
      return c.json(
        {
          error: {
            code: "validation_error",
            message: "Select at least one GitHub repository (owner/repo).",
            requestId,
          },
        },
        400,
      );
    }

    const repoClean = primaryRepo.repoFullName;
    const descClean = parsed.data.description?.trim() || null;
    const branchClean = primaryRepo.defaultBranch;
    const requestedBackfillDays = parsed.data.backfillDays ?? 7;
    const effectiveBackfillDays = Math.max(
      1,
      Math.min(requestedBackfillDays, planCtx.entitlements.metricRetentionDays),
    );
    const initialSettings: ProjectSettings = {
      ...normalizeProjectSettings(null),
      backfillDays: effectiveBackfillDays,
    };

    const createTx = await api.db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`quota:proj:${actor.organizationId}`}))`,
      );
      const [countRow] = await tx
        .select({ v: count() })
        .from(projects)
        .where(
          and(eq(projects.organizationId, actor.organizationId), eq(projects.status, "active")),
        );
      const currentCount = Number(countRow?.v ?? 0);
      if (!isWithinLimit(currentCount, planCtx.entitlements.maxProjectsPerOrg)) {
        return { kind: "limit" as const, used: currentCount };
      }

      const [dup] = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.organizationId, actor.organizationId),
            eq(projects.slug, parsed.data.slug),
          ),
        )
        .limit(1);
      if (dup) {
        return { kind: "conflict" as const };
      }

      const [createdRow] = await tx
        .insert(projects)
        .values({
          id,
          organizationId: actor.organizationId,
          name: parsed.data.name,
          slug: parsed.data.slug,
          environment: parsed.data.environment,
          description: descClean,
          repoFullName: repoClean,
          defaultBranch: branchClean,
          repositories: resolvedRepos,
          settings: initialSettings,
          status: "active",
        })
        .returning();
      return { kind: "ok" as const, created: createdRow };
    });

    if (createTx.kind === "limit") {
      return c.json(
        {
          error: {
            code: "plan_limit_reached",
            message: `Your ${planCtx.entitlements.name} plan includes up to ${planCtx.entitlements.maxProjectsPerOrg} active projects per organization. Upgrade to Pro or Team to add more.`,
            requestId,
            plan: planCtx.plan,
            used: createTx.used,
            limit: planCtx.entitlements.maxProjectsPerOrg,
          },
        },
        403,
      );
    }

    if (createTx.kind === "conflict") {
      return c.json(
        {
          error: {
            code: "slug_conflict",
            message: `A project with slug "${parsed.data.slug}" already exists in this workspace.`,
            requestId,
          },
        },
        409,
      );
    }

    const created = createTx.created;

    if (!created) {
      return c.json(
        { error: { code: "insert_failed", message: "Could not create project.", requestId } },
        500,
      );
    }

    // Ensure every attached GitHub repo has a source node on the project's Infra Board
    const repoLowers: string[] = [];
    for (let idx = 0; idx < resolvedRepos.length; idx++) {
      const repoEntry = resolvedRepos[idx]!;
      const lower = repoEntry.repoFullName.toLowerCase();
      repoLowers.push(lower);

      const [existingRepoSvc] = await api.db
        .select({ id: services.id })
        .from(services)
        .where(
          and(
            eq(services.organizationId, actor.organizationId),
            eq(services.provider, "github"),
            sql`lower(${services.externalId}) = ${lower}`,
          ),
        )
        .limit(1);

      if (!existingRepoSvc) {
        await api.db.insert(services).values({
          id: randomUUID(),
          organizationId: actor.organizationId,
          projectId: created.id,
          providerConnectionId: activeGitHub.id,
          provider: "github",
          externalId: repoEntry.repoFullName,
          name: repoEntry.repoFullName,
          kind: "repo",
          url: `https://github.com/${repoEntry.repoFullName}`,
          region: null,
          status: "healthy",
          positionX: 80,
          positionY: 140 + idx * 170,
          metadata: {
            repo: lower,
            repoFullName: repoEntry.repoFullName,
            defaultBranch: repoEntry.defaultBranch,
          },
          lastSeenAt: new Date(),
        });
      }
    }

    // Auto-link any previously synced services/deployments/incidents matching ANY attached repo
    const repoMatchClauses = repoLowers.flatMap((lower) => [
      sql`lower(${services.externalId}) = ${lower}`,
      sql`lower(${services.metadata}->>'repo') = ${lower}`,
      sql`lower(${services.metadata}->>'repoFullName') = ${lower}`,
    ]);
    const matchingServices =
      repoMatchClauses.length > 0
        ? await api.db
            .select({ id: services.id })
            .from(services)
            .where(and(eq(services.organizationId, actor.organizationId), or(...repoMatchClauses)))
        : [];

    let linkedServicesCount = 0;
    let linkedDeploymentsCount = 0;
    if (matchingServices.length > 0) {
      const svcIds = matchingServices.map((s) => s.id);
      linkedServicesCount = svcIds.length;
      await api.db
        .update(services)
        .set({ projectId: created.id, updatedAt: new Date() })
        .where(and(eq(services.organizationId, actor.organizationId), inArray(services.id, svcIds)));

      const updatedDeps = await api.db
        .update(deployments)
        .set({ projectId: created.id, origin: "github_repo" })
        .where(
          and(
            eq(deployments.organizationId, actor.organizationId),
            inArray(deployments.serviceId, svcIds),
          ),
        )
        .returning({ id: deployments.id });
      linkedDeploymentsCount = updatedDeps.length;

      await api.db
        .update(incidents)
        .set({ projectId: created.id, updatedAt: new Date() })
        .where(
          and(
            eq(incidents.organizationId, actor.organizationId),
            inArray(incidents.serviceId, svcIds),
          ),
        );
    }

    // Track live backfill state in Redis so the console shows "Collecting telemetry" until complete.
    const initialBackfillStatus: ProjectBackfillStatus = {
      state: "running",
      days: effectiveBackfillDays,
      startedAt: new Date().toISOString(),
    };
    await setProjectBackfillStatus(api, created.id, initialBackfillStatus);

    // Run targeted provider sync + bounded historical backfill asynchronously without blocking response.
    void (async () => {
      try {
        await syncOrgProjectConnections(api, actor.organizationId);
        const bf = await backfillProviderMetrics(api, effectiveBackfillDays, {
          organizationId: actor.organizationId,
          projectId: created.id,
        });
        await setProjectBackfillStatus(api, created.id, {
          state: "complete",
          days: effectiveBackfillDays,
          startedAt: initialBackfillStatus.startedAt,
          finishedAt: new Date().toISOString(),
          servicesBackfilled: bf.backfilledServices,
          pointsWritten: bf.pointsWritten,
        });
        api.events.publish(
          makeStreamEvent(actor.organizationId, "analytics.synced", {
            projectId: created.id,
            backfill: "complete",
          }),
        );
      } catch {
        await setProjectBackfillStatus(api, created.id, {
          state: "failed",
          days: effectiveBackfillDays,
          startedAt: initialBackfillStatus.startedAt,
          finishedAt: new Date().toISOString(),
        });
      }
    })();

    await recordAuditEvent(api.db, {
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      action: "project.created",
      resourceType: "project",
      resourceId: created.id,
      requestId,
      metadata: {
        slug: created.slug,
        environment: created.environment,
        repoFullName: created.repoFullName,
        linkedServicesCount,
        linkedDeploymentsCount,
      },
    });

    api.posthog.capture({
      distinctId: actor.userId ?? actor.actorId,
      event: "project_created",
      organizationId: actor.organizationId,
      properties: {
        project_id: created.id,
        project_slug: created.slug,
        environment: created.environment,
        has_repo: Boolean(created.repoFullName),
        linked_services_count: linkedServicesCount,
        linked_deployments_count: linkedDeploymentsCount,
      },
    });

    return c.json(
      serializeProject(
        created,
        {
          services: linkedServicesCount,
          deployments: linkedDeploymentsCount,
          openIncidents: 0,
          latestDeploymentStatus: null,
          latestDeploymentAt: null,
        },
        initialBackfillStatus,
      ),
      201,
    );
  });

  router.patch("/:id", requireOrgAuth(api, { project: ["update"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");
    const id = c.req.param("id");
    const body = await c.req.json().catch(() => null);
    const parsed = UpdateProjectSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            code: "validation_error",
            message: parsed.error.issues[0]?.message ?? "Invalid update payload.",
            requestId,
          },
        },
        400,
      );
    }

    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (parsed.data.name !== undefined) patch.name = parsed.data.name;
    if (parsed.data.slug !== undefined) patch.slug = parsed.data.slug;
    if (parsed.data.environment !== undefined) patch.environment = parsed.data.environment;
    if (parsed.data.description !== undefined) {
      patch.description = parsed.data.description?.trim() || null;
    }

    let nextRepositories: Array<{ repoFullName: string; defaultBranch: string }> | null = null;
    if (parsed.data.repositories !== undefined) {
      nextRepositories = normalizeProjectRepositories(parsed.data.repositories);
      patch.repositories = nextRepositories;
      patch.repoFullName = nextRepositories[0]?.repoFullName ?? null;
      patch.defaultBranch = nextRepositories[0]?.defaultBranch ?? null;
    } else if (parsed.data.repoFullName !== undefined) {
      const cleanRepo = parsed.data.repoFullName?.trim() || null;
      const cleanBranch = parsed.data.defaultBranch?.trim() || "main";
      patch.repoFullName = cleanRepo;
      patch.defaultBranch = cleanRepo ? cleanBranch : null;
      if (cleanRepo) {
        nextRepositories = [{ repoFullName: cleanRepo, defaultBranch: cleanBranch }];
        patch.repositories = nextRepositories;
      }
    } else if (parsed.data.defaultBranch !== undefined) {
      patch.defaultBranch = parsed.data.defaultBranch?.trim() || null;
    }

    if (parsed.data.status !== undefined) patch.status = parsed.data.status;

    let clearedCooldown = false;
    if (parsed.data.settings !== undefined) {
      const [existingProj] = await api.db
        .select({ settings: projects.settings })
        .from(projects)
        .where(and(eq(projects.id, id), eq(projects.organizationId, actor.organizationId)))
        .limit(1);
      if (!existingProj) {
        return c.json(
          { error: { code: "not_found", message: "Project not found.", requestId } },
          404,
        );
      }
      const prevSettings = normalizeProjectSettings(existingProj.settings);
      const mergedThresholds =
        parsed.data.settings.alertThresholds !== undefined
          ? {
              ...(prevSettings.alertThresholds ?? {}),
              ...parsed.data.settings.alertThresholds,
            }
          : prevSettings.alertThresholds;
      const mergedSettings = normalizeProjectSettings({
        ...prevSettings,
        ...parsed.data.settings,
        ...(mergedThresholds !== undefined ? { alertThresholds: mergedThresholds } : {}),
      });
      patch.settings = mergedSettings;
      if (mergedSettings.pollIntervalSeconds < prevSettings.pollIntervalSeconds) {
        clearedCooldown = true;
      }
    }

    const [updated] = await api.db
      .update(projects)
      .set(patch)
      .where(and(eq(projects.id, id), eq(projects.organizationId, actor.organizationId)))
      .returning();

    if (!updated) {
      return c.json(
        { error: { code: "not_found", message: "Project not found.", requestId } },
        404,
      );
    }

    if (clearedCooldown) {
      await api.redis.del(`telemetry:sync:auto:${actor.organizationId}`).catch(() => undefined);
    }

    // Ensure newly attached repositories appear as source nodes on the Infra Board
    if (nextRepositories && nextRepositories.length > 0) {
      const [activeGitHub] = await api.db
        .select({ id: providerConnections.id })
        .from(providerConnections)
        .where(
          and(
            eq(providerConnections.organizationId, actor.organizationId),
            eq(providerConnections.provider, "github"),
            eq(providerConnections.status, "active"),
          ),
        )
        .limit(1);

      for (let idx = 0; idx < nextRepositories.length; idx++) {
        const repoEntry = nextRepositories[idx]!;
        const lower = repoEntry.repoFullName.toLowerCase();
        const [existingRepoSvc] = await api.db
          .select({ id: services.id })
          .from(services)
          .where(
            and(
              eq(services.organizationId, actor.organizationId),
              eq(services.provider, "github"),
              sql`lower(${services.externalId}) = ${lower}`,
            ),
          )
          .limit(1);

        if (existingRepoSvc) {
          await api.db
            .update(services)
            .set({ projectId: updated.id, updatedAt: new Date() })
            .where(eq(services.id, existingRepoSvc.id));
        } else {
          await api.db.insert(services).values({
            id: randomUUID(),
            organizationId: actor.organizationId,
            projectId: updated.id,
            providerConnectionId: activeGitHub?.id ?? null,
            provider: "github",
            externalId: repoEntry.repoFullName,
            name: repoEntry.repoFullName,
            kind: "repo",
            url: `https://github.com/${repoEntry.repoFullName}`,
            region: null,
            status: "healthy",
            positionX: 80,
            positionY: 140 + idx * 170,
            metadata: {
              repo: lower,
              repoFullName: repoEntry.repoFullName,
              defaultBranch: repoEntry.defaultBranch,
            },
            lastSeenAt: new Date(),
          });
        }
      }
      void syncOrgProjectConnections(api, actor.organizationId);
    }

    await recordAuditEvent(api.db, {
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      action: "project.updated",
      resourceType: "project",
      resourceId: updated.id,
      requestId,
      metadata: parsed.data as Record<string, unknown>,
    });

    return c.json(serializeProject(updated));
  });

  router.get("/:id/settings-summary", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");
    const id = c.req.param("id");
    const orgId = actor.organizationId;

    const [project] = await api.db
      .select()
      .from(projects)
      .where(and(eq(projects.id, id), eq(projects.organizationId, orgId)))
      .limit(1);

    if (!project) {
      return c.json(
        { error: { code: "not_found", message: "Project not found.", requestId } },
        404,
      );
    }

    const [planCtx, mappedSvcs, monitorRows, engineHealth, projSyncRaw, orgSyncRaw] =
      await Promise.all([
        getOrgPlanContext(api.db, orgId),
        api.db
          .select({
            id: services.id,
            name: services.name,
            provider: services.provider,
            kind: services.kind,
            url: services.url,
            status: services.status,
            lastSeenAt: services.lastSeenAt,
          })
          .from(projectServices)
          .innerJoin(services, eq(projectServices.serviceId, services.id))
          .where(
            and(
              eq(projectServices.organizationId, orgId),
              eq(projectServices.projectId, id),
              eq(services.organizationId, orgId),
            ),
          ),
        api.db
          .select({
            id: monitors.id,
            kind: monitors.kind,
            config: monitors.config,
            serviceId: projectServices.serviceId,
          })
          .from(monitors)
          .innerJoin(projectServices, eq(monitors.linkId, projectServices.id))
          .where(
            and(
              eq(monitors.organizationId, orgId),
              eq(projectServices.organizationId, orgId),
              eq(projectServices.projectId, id),
            ),
          ),
        api.telemetry.checkHealth().catch(() => ({ metricsOnline: false, logsOnline: false })),
        api.redis.get(`telemetry:last-synced:${orgId}:${id}`).catch(() => null),
        api.redis.get(`telemetry:last-synced:${orgId}`).catch(() => null),
      ]);

    const settings = normalizeProjectSettings(project.settings);

    let lastSyncedAt: string | null = null;
    let lastSyncStats: ProjectSettingsLastSyncStats | null = null;
    const rawSync = projSyncRaw ?? orgSyncRaw;
    if (rawSync) {
      try {
        const parsed = JSON.parse(rawSync) as {
          at?: string;
          mode?: string;
          metricsWritten?: number;
          logsWritten?: number;
          routeEventsWritten?: number;
          probesRecorded?: number;
        };
        if (typeof parsed.at === "string") lastSyncedAt = parsed.at;
        lastSyncStats = {
          mode: parsed.mode === "manual" ? "manual" : "auto",
          metricsWritten: Number(parsed.metricsWritten ?? 0),
          logsWritten: Number(parsed.logsWritten ?? 0),
          routeEventsWritten: Number(parsed.routeEventsWritten ?? 0),
          probesRecorded: Number(parsed.probesRecorded ?? 0),
        };
      } catch {
        lastSyncedAt = null;
        lastSyncStats = null;
      }
    }

    const keysBySvc = new Set<string>();
    const channelCounts = new Map<AlertRule["channel"], number>();
    let activeRuleCount = 0;
    for (const m of monitorRows) {
      if (m.kind === "key") {
        keysBySvc.add(m.serviceId);
      } else if (m.kind === "rule") {
        activeRuleCount++;
        const ch = (m.config as { channel?: AlertRule["channel"] }).channel ?? "webhook";
        channelCounts.set(ch, (channelCounts.get(ch) ?? 0) + 1);
      }
    }

    const serviceCoverage = mappedSvcs
      .filter((s) => s.kind !== "repo")
      .map((s) => ({
        serviceId: s.id,
        serviceName: s.name,
        provider: s.provider,
        kind: s.kind,
        status: s.status,
        collectsLogs: LOG_CAPABLE_PROVIDERS.has(s.provider),
        collectsProviderMetrics: METRIC_CAPABLE_PROVIDERS.has(s.provider),
        collectsSyntheticProbes: Boolean(s.url && /^https?:\/\//i.test(s.url)),
        hasIngestKey: keysBySvc.has(s.id),
        lastSeenAt: s.lastSeenAt.toISOString(),
      }));

    const payload: ProjectSettingsSummary = {
      polling: {
        configuredIntervalSeconds: settings.pollIntervalSeconds,
        effectiveIntervalSeconds: settings.pollIntervalSeconds,
        scheduler: api.inngestEnabled
          ? "inngest"
          : api.backgroundPollingExternal
            ? "worker"
            : "built_in_loop",
        lastSyncedAt,
        lastSyncStats,
        backfillDays: Math.min(settings.backfillDays, planCtx.entitlements.metricRetentionDays),
      },
      stores: {
        metricsOnline: engineHealth.metricsOnline,
        logsOnline: engineHealth.logsOnline,
        planTier: planCtx.plan,
        planName: planCtx.entitlements.name,
        metricRetentionDays: planCtx.entitlements.metricRetentionDays,
        logRetentionDays: planCtx.entitlements.logRetentionDays,
      },
      notifications: {
        emailDeliveryConfigured: Boolean(api.emailSender),
        defaultNotificationEmail: settings.defaultNotificationEmail ?? null,
        notifyOnDeployFailure: settings.notifyOnDeployFailure,
        notifyOnSpikes: settings.notifyOnSpikes,
        activeRuleCount,
        channelSummary: Array.from(channelCounts.entries()).map(([channel, count]) => ({
          channel,
          count,
        })),
      },
      serviceCoverage,
    };

    return c.json(payload);
  });

  router.delete("/:id", requireOrgAuth(api, { project: ["delete"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");
    const id = c.req.param("id");
    const orgId = actor.organizationId;

    const [existing] = await api.db
      .select({ id: projects.id, slug: projects.slug })
      .from(projects)
      .where(and(eq(projects.id, id), eq(projects.organizationId, orgId)))
      .limit(1);

    if (!existing) {
      return c.json(
        { error: { code: "not_found", message: "Project not found.", requestId } },
        404,
      );
    }

    // Identify services exclusively belonging to this project vs shared with other projects.
    const [directSvcs, linkedRows, otherLinkRows] = await Promise.all([
      api.db
        .select({ id: services.id, kind: services.kind })
        .from(services)
        .where(and(eq(services.organizationId, orgId), eq(services.projectId, id))),
      api.db
        .select({ serviceId: projectServices.serviceId })
        .from(projectServices)
        .where(and(eq(projectServices.organizationId, orgId), eq(projectServices.projectId, id))),
      api.db
        .select({
          serviceId: projectServices.serviceId,
          projectId: projectServices.projectId,
        })
        .from(projectServices)
        .where(and(eq(projectServices.organizationId, orgId), ne(projectServices.projectId, id))),
    ]);

    const otherProjectBySvc = new Map<string, string>();
    for (const r of otherLinkRows) {
      if (!otherProjectBySvc.has(r.serviceId)) {
        otherProjectBySvc.set(r.serviceId, r.projectId);
      }
    }

    const projectSvcIdSet = new Set<string>([
      ...directSvcs.map((s) => s.id),
      ...linkedRows.map((r) => r.serviceId),
    ]);
    const exclusiveSvcIds = Array.from(projectSvcIdSet).filter(
      (sid) => !otherProjectBySvc.has(sid),
    );
    const sharedPrimarySvcs = directSvcs.filter((s) => otherProjectBySvc.has(s.id));
    const exclusiveRepoSvcIds = directSvcs
      .filter((s) => s.kind === "repo" && !otherProjectBySvc.has(s.id))
      .map((s) => s.id);

    // Purge ALL project-scoped records (incidents, deployments, spend, probes, board edges)
    // including any orphaned records tied to services exclusively mapped to this project
    // so re-creating the project later never resurrects old resolved incidents or stale history.
    await Promise.all([
      api.db
        .delete(incidents)
        .where(
          and(
            eq(incidents.organizationId, orgId),
            exclusiveSvcIds.length > 0
              ? or(eq(incidents.projectId, id), inArray(incidents.serviceId, exclusiveSvcIds))
              : eq(incidents.projectId, id),
          ),
        ),
      api.db
        .delete(deployments)
        .where(
          and(
            eq(deployments.organizationId, orgId),
            exclusiveSvcIds.length > 0
              ? or(eq(deployments.projectId, id), inArray(deployments.serviceId, exclusiveSvcIds))
              : eq(deployments.projectId, id),
          ),
        ),
      api.db
        .delete(spendSnapshots)
        .where(and(eq(spendSnapshots.organizationId, orgId), eq(spendSnapshots.projectId, id))),
      api.db
        .delete(syntheticProbes)
        .where(
          and(
            eq(syntheticProbes.organizationId, orgId),
            exclusiveSvcIds.length > 0
              ? or(
                  eq(syntheticProbes.projectId, id),
                  inArray(syntheticProbes.serviceId, exclusiveSvcIds),
                )
              : eq(syntheticProbes.projectId, id),
          ),
        ),
      api.db
        .delete(serviceEdges)
        .where(and(eq(serviceEdges.organizationId, orgId), eq(serviceEdges.projectId, id))),
    ]);

    // Remove project-only GitHub repo nodes and detach exclusive cloud resources cleanly;
    // re-home shared infrastructure services (e.g. shared Postgres/Redis) to another linked project.
    if (exclusiveRepoSvcIds.length > 0) {
      await api.db
        .delete(services)
        .where(
          and(eq(services.organizationId, orgId), inArray(services.id, exclusiveRepoSvcIds)),
        );
    }
    const remainingExclusiveIds = exclusiveSvcIds.filter(
      (sid) => !exclusiveRepoSvcIds.includes(sid),
    );
    if (remainingExclusiveIds.length > 0) {
      await api.db
        .update(services)
        .set({ projectId: null, positionX: null, positionY: null, updatedAt: new Date() })
        .where(
          and(eq(services.organizationId, orgId), inArray(services.id, remainingExclusiveIds)),
        );
    }
    for (const shared of sharedPrimarySvcs) {
      const nextProj = otherProjectBySvc.get(shared.id);
      if (nextProj) {
        await api.db
          .update(services)
          .set({ projectId: nextProj, updatedAt: new Date() })
          .where(and(eq(services.id, shared.id), eq(services.organizationId, orgId)));
      }
    }

    const [deleted] = await api.db
      .delete(projects)
      .where(and(eq(projects.id, id), eq(projects.organizationId, orgId)))
      .returning({ id: projects.id, slug: projects.slug });

    if (!deleted) {
      return c.json(
        { error: { code: "not_found", message: "Project not found.", requestId } },
        404,
      );
    }

    // Best-effort purge of ClickHouse logs/routes/traces and Redis cursors for this project
    void api.telemetry.clickhouse
      .deleteProjectData({
        orgId,
        projectId: id,
        exclusiveServiceIds: exclusiveSvcIds,
      })
      .catch(() => undefined);

    const redisKeys = [
      `telemetry:last-synced:${orgId}:${id}`,
      ...exclusiveSvcIds.flatMap((sid) => [
        `telemetry:log-cursor:${sid}`,
        `telemetry:log-seen:${sid}`,
        `telemetry:log-pending:${sid}`,
        `telemetry:log-backfill:${sid}`,
        `telemetry:log-deep-cooldown:${sid}`,
      ]),
    ];
    if (redisKeys.length > 0) {
      await api.redis.del(...redisKeys).catch(() => undefined);
    }

    await recordAuditEvent(api.db, {
      organizationId: orgId,
      actorUserId: actor.userId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      action: "project.deleted",
      resourceType: "project",
      resourceId: deleted.id,
      requestId,
      metadata: {
        slug: deleted.slug,
        purgedExclusiveServices: exclusiveSvcIds.length,
      },
    });

    api.posthog.capture({
      distinctId: actor.userId ?? actor.actorId,
      event: "project_deleted",
      organizationId: orgId,
      properties: {
        project_id: deleted.id,
        project_slug: deleted.slug,
        purged_exclusive_services: exclusiveSvcIds.length,
      },
    });

    return c.json({ ok: true, id: deleted.id });
  });

  router.get(
    "/:id/linkable-resources",
    requireOrgAuth(api, { project: ["read"] }),
    async (c) => {
      const actor = c.get("actor");
      const id = c.req.param("id");
      const [allSvcs, psLinks, orgProjects] = await Promise.all([
        api.db
          .select()
          .from(services)
          .where(
            and(
              eq(services.organizationId, actor.organizationId),
              ne(services.provider, "github"),
            ),
          )
          .orderBy(desc(services.lastSeenAt)),
        api.db
          .select({
            projectId: projectServices.projectId,
            serviceId: projectServices.serviceId,
          })
          .from(projectServices)
          .where(eq(projectServices.organizationId, actor.organizationId)),
        api.db
          .select({ id: projects.id, name: projects.name })
          .from(projects)
          .where(eq(projects.organizationId, actor.organizationId)),
      ]);

      const projectNameById = new Map(orgProjects.map((p) => [p.id, p.name]));
      const alreadyOnThisProject = new Set<string>();
      const otherProjectsByService = new Map<string, string[]>();

      for (const link of psLinks) {
        if (link.projectId === id) {
          alreadyOnThisProject.add(link.serviceId);
        } else {
          const pName = projectNameById.get(link.projectId);
          if (pName) {
            const list = otherProjectsByService.get(link.serviceId) ?? [];
            if (!list.includes(pName)) list.push(pName);
            otherProjectsByService.set(link.serviceId, list);
          }
        }
      }

      const rows = allSvcs.filter((s) => !alreadyOnThisProject.has(s.id));

      return c.json({
        items: rows.map((s) => ({
          ...s,
          lastSeenAt: s.lastSeenAt.toISOString(),
          createdAt: s.createdAt.toISOString(),
          updatedAt: s.updatedAt.toISOString(),
          sharedProjectNames: otherProjectsByService.get(s.id) ?? [],
        })),
      });
    },
  );

  return router;
}
