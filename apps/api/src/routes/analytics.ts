import {
  AnalyticsGranularitySchema,
  AnalyticsLayerSchema,
  AnalyticsRangeSchema,
  type ActiveSpike,
  type AnalyticsGranularity,
  type AnalyticsLayer,
  type AnalyticsModuleId,
  type AnalyticsRange,
  type AnalyticsSummary,
  type CacheCommandCount,
  type CacheLuaScript,
  type CacheSlowCommand,
  type JobsAccountUsage,
  type OverviewPulse,
  type ContainerTelemetryRow,
  type ProjectStackProfile,
  type ProviderId,
  type RiskRadarItem,
  type ServiceDomainHighlight,
  type ServiceDomainMetricTile,
  type ServiceDomainQuotaBar,
  type ServiceDomainSummary,
  type ServiceMetricsDetail,
  type StackArchetype,
} from "@stepfield/contracts";
import {
  deployments,
  incidents,
  projectServices,
  projects,
  providerConnections,
  services,
  spendSnapshots,
  syntheticProbes,
} from "@stepfield/db/schema";
import { and, desc, eq, gte, inArray, isNotNull, lte, ne, or, sql } from "@stepfield/db/operators";
import { queryMetricRanges, type VmSeriesResult } from "@stepfield/telemetry";
import { Hono } from "hono";
import type { ApiEnvVariables, ApiServices } from "../context";
import { evaluateAlerts } from "../jobs/alerts";
import { syncOrganizationAnalytics } from "../jobs/analytics-sync";
import { backfillProviderMetrics } from "../jobs/backfill";
import { getOrgPlanContext } from "../lib/billing";
import { requireOrgAuth } from "../middleware/auth";

const TRAFFIC_PROVIDERS: readonly ProviderId[] = ["posthog", "google_analytics"];
const ERROR_PROVIDERS: readonly ProviderId[] = ["sentry"];
const UPTIME_PROVIDERS: readonly ProviderId[] = ["better_stack"];
const EMAIL_PROVIDERS: readonly ProviderId[] = ["resend"];
const DATABASE_PROVIDERS: readonly ProviderId[] = ["neon", "supabase"];
const CACHE_PROVIDERS: readonly ProviderId[] = ["upstash"];
const JOB_PROVIDERS: readonly ProviderId[] = ["inngest", "trigger_dev"];
const COMPUTE_PROVIDERS: readonly ProviderId[] = ["render", "railway", "fly", "coolify", "vercel"];
const SPEND_PROVIDERS: readonly ProviderId[] = [
  "neon",
  "upstash",
  "vercel",
  "render",
  "railway",
  "supabase",
];

const LAYER_KIND_MAP: Record<Exclude<AnalyticsLayer, "overview">, readonly string[]> = {
  api: ["api", "proxy", "fullstack"],
  frontend: ["frontend", "fullstack", "dns"],
  database: ["database", "db_proxy"],
  cache: ["cache"],
  jobs: ["worker", "queue"],
};

export interface AnalyticsWindowOptions {
  from?: string | null;
  to?: string | null;
  granularity?: AnalyticsGranularity | null;
  autoRange?: boolean;
  layer?: AnalyticsLayer | null;
}

function recommendWindowFromSpan(
  dataSpanHours: number,
  maxMetricDays: number,
): { range: AnalyticsRange; granularity: AnalyticsGranularity } {
  if (dataSpanHours <= 36) {
    return { range: "24h", granularity: "hour" };
  }
  if (dataSpanHours <= 168 || maxMetricDays <= 7) {
    return { range: "7d", granularity: dataSpanHours <= 72 ? "hour" : "day" };
  }
  if (dataSpanHours <= 336 || maxMetricDays <= 14) {
    return { range: "14d", granularity: "day" };
  }
  return { range: "30d", granularity: "day" };
}

function requestedDays(range: AnalyticsRange): number {
  switch (range) {
    case "24h":
      return 1;
    case "7d":
      return 7;
    case "14d":
      return 14;
    case "30d":
      return 30;
    case "90d":
      return 90;
    default:
      return 14;
  }
}

function parseIsoBoundary(raw: string | null | undefined, endOfDay: boolean): Date | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const dt = new Date(`${trimmed}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  const dt = new Date(trimmed);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

const utcDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function bucketKeyForDate(dt: Date, stepSec: number): string {
  if (stepSec === 86400) {
    return dt.toISOString().slice(0, 10);
  }
  const stepMs = stepSec * 1000;
  return String(Math.floor(dt.getTime() / stepMs) * stepMs);
}

function resolveAnalyticsWindow(
  range: AnalyticsRange,
  opts: AnalyticsWindowOptions | undefined,
  maxMetricDays: number,
  maxLogDays: number,
): {
  now: Date;
  nowMs: number;
  since: Date;
  until: Date;
  logSince: Date;
  effectiveMetricDays: number;
  granularity: AnalyticsGranularity;
  stepSec: number;
  buckets: Array<{ key: string; label: string; start: Date }>;
} {
  const now = new Date();
  const nowMs = now.getTime();
  const maxRetentionMs = Math.max(1, maxMetricDays) * 86_400_000;
  const maxWindowMs = Math.max(90, maxMetricDays) * 86_400_000;

  let sinceMs: number;
  let untilMs: number = nowMs;

  const customFrom = range === "custom" ? parseIsoBoundary(opts?.from, false) : null;
  const customTo = range === "custom" ? parseIsoBoundary(opts?.to, true) : null;

  if (range === "custom" && customFrom && customTo && customFrom.getTime() < customTo.getTime()) {
    untilMs = Math.min(nowMs, customTo.getTime());
    const floorMs = Math.max(nowMs - maxRetentionMs, untilMs - maxWindowMs);
    sinceMs = Math.max(floorMs, Math.min(customFrom.getTime(), untilMs - 3_600_000));
  } else {
    const days = Math.min(requestedDays(range), maxMetricDays);
    sinceMs = nowMs - days * 86_400_000;
  }

  const spanMs = Math.max(3_600_000, untilMs - sinceMs);
  const spanDays = spanMs / 86_400_000;
  const effectiveMetricDays = Math.max(1, Number(spanDays.toFixed(2)));
  const logFloorMs = nowMs - Math.max(1, maxLogDays) * 86_400_000;
  const logSinceMs = Math.min(untilMs, Math.max(sinceMs, logFloorMs));

  const granularity: AnalyticsGranularity =
    opts?.granularity ?? (spanDays <= 1.5 ? "hour" : spanDays >= 45 ? "week" : "day");

  const stepSec =
    granularity === "hour"
      ? spanDays <= 3
        ? 3600
        : spanDays <= 7
          ? 10800
          : spanDays <= 14
            ? 21600
            : 43200
      : granularity === "week"
        ? 604800
        : 86400;

  const stepMs = stepSec * 1000;
  const startSlot = Math.floor(sinceMs / stepMs) * stepMs;
  const endSlot = Math.floor(untilMs / stepMs) * stepMs;

  const buckets: Array<{ key: string; label: string; start: Date }> = [];
  const totalSlots = Math.max(1, Math.min(120, Math.floor((endSlot - startSlot) / stepMs) + 1));
  const firstSlot = endSlot - (totalSlots - 1) * stepMs;

  for (let i = 0; i < totalSlots; i++) {
    const slotMs = firstSlot + i * stepMs;
    const dt = new Date(slotMs);
    const label =
      stepSec < 86400
        ? spanDays <= 1.5
          ? `${String(dt.getUTCHours()).padStart(2, "0")}:00`
          : `${utcDay.format(dt)} ${String(dt.getUTCHours()).padStart(2, "0")}:00`
        : utcDay.format(dt);
    buckets.push({
      key: bucketKeyForDate(dt, stepSec),
      label,
      start: dt,
    });
  }

  return {
    now,
    nowMs,
    since: new Date(sinceMs),
    until: new Date(untilMs),
    logSince: new Date(logSinceMs),
    effectiveMetricDays,
    granularity,
    stepSec,
    buckets,
  };
}

function numOrNull(val: unknown): number | null {
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

function strOrNull(val: unknown): string | null {
  return typeof val === "string" && val.trim().length > 0 ? val.trim() : null;
}

function classifyStackProfile(
  svcRows: ReadonlyArray<typeof services.$inferSelect>,
  hasHttpData: boolean,
  hasComputeData: boolean,
  hasTraffic: boolean,
  hasErrors: boolean,
  hasEmail: boolean,
  hasSpend: boolean,
): ProjectStackProfile {
  const counts: Record<string, number> = {};
  const frameworks = new Set<string>();

  for (const s of svcRows) {
    if (s.kind === "repo") continue;
    counts[s.kind] = (counts[s.kind] ?? 0) + 1;
    const cfg = (s.config ?? {}) as Record<string, unknown>;
    const meta = (s.metadata ?? {}) as Record<string, unknown>;
    const fw =
      strOrNull(cfg.frameworkLabel) ??
      strOrNull(meta.frameworkLabel) ??
      strOrNull(cfg.framework);
    if (fw) frameworks.add(fw);
  }

  const apiCount = counts.api ?? 0;
  const feCount = counts.frontend ?? 0;
  const fsCount = counts.fullstack ?? 0;
  const dbCount = counts.database ?? 0;
  const cacheCount = counts.cache ?? 0;
  const jobCount = (counts.queue ?? 0) + (counts.worker ?? 0);
  const dnsCount = counts.dns ?? 0;

  let archetype: StackArchetype = "mixed";
  let archetypeLabel = "Production Stack";

  if ((feCount > 0 || fsCount > 0) && (apiCount > 0 || dbCount > 0 || cacheCount > 0 || jobCount > 0)) {
    archetype = "fullstack_saas";
    archetypeLabel = "Fullstack SaaS";
  } else if (apiCount > 0 && feCount === 0 && fsCount === 0) {
    archetype = "api_service";
    archetypeLabel = "API Platform";
  } else if (dbCount > 0 && apiCount === 0 && feCount === 0 && fsCount === 0) {
    archetype = "database_heavy";
    archetypeLabel = "Data & Storage";
  } else if (jobCount > 0 && apiCount === 0 && feCount === 0 && fsCount === 0) {
    archetype = "worker_pipeline";
    archetypeLabel = "Worker Pipeline";
  } else if (feCount > 0 || fsCount > 0 || dnsCount > 0) {
    archetype = "frontend_edge";
    archetypeLabel = "Frontend & Edge";
  }

  const activeModules: AnalyticsModuleId[] = [];
  if (apiCount > 0 || fsCount > 0 || feCount > 0 || dnsCount > 0 || hasHttpData) {
    activeModules.push("http_api");
  }
  if (dbCount > 0) activeModules.push("database");
  if (cacheCount > 0) activeModules.push("cache");
  if (jobCount > 0) activeModules.push("jobs");
  if (hasComputeData || apiCount > 0 || fsCount > 0 || jobCount > 0 || dbCount > 0) {
    activeModules.push("compute");
  }
  if (dnsCount > 0) activeModules.push("edge_dns");
  activeModules.push("deployments");
  if (hasTraffic) activeModules.push("product_analytics");
  if (hasErrors) activeModules.push("errors");
  if (hasEmail) activeModules.push("email");
  if (hasSpend) activeModules.push("spend");

  return {
    archetype,
    archetypeLabel,
    activeModules,
    frameworks: Array.from(frameworks).slice(0, 6),
    serviceCountsByKind: counts,
  };
}

function buildActiveSpikesFromIncidents(
  incRows: ReadonlyArray<typeof incidents.$inferSelect>,
  svcById: ReadonlyMap<string, typeof services.$inferSelect>,
): ActiveSpike[] {
  const out: ActiveSpike[] = [];
  for (const inc of incRows) {
    if (inc.status === "resolved" || inc.source !== "telemetry_spike") continue;
    const meta = (inc.metadata ?? {}) as Record<string, unknown>;
    const svc = inc.serviceId ? svcById.get(inc.serviceId) : undefined;
    const rawCat = String(meta.category ?? "compute");
    const category: ActiveSpike["category"] =
      rawCat === "database" ||
      rawCat === "cache" ||
      rawCat === "http_route" ||
      rawCat === "http_errors" ||
      rawCat === "jobs" ||
      rawCat === "synthetic"
        ? rawCat
        : "compute";

    out.push({
      id: inc.id,
      severity: inc.severity === "critical" ? "critical" : "warning",
      category,
      serviceId: inc.serviceId ?? "unknown",
      serviceName: svc?.name ?? strOrNull(meta.provider) ?? "service",
      provider: (svc?.provider ?? strOrNull(meta.provider) ?? "coolify") as ProviderId,
      projectId: inc.projectId,
      title: inc.title,
      summary: inc.summary,
      metricBadge: strOrNull(meta.badge) ?? (inc.severity === "critical" ? "Critical" : "Spike"),
      routePattern: strOrNull(meta.routePattern),
      suspectedCommitSha: inc.rootCauseCommitSha ? inc.rootCauseCommitSha.slice(0, 7) : null,
      detectedAt: inc.detectedAt.toISOString(),
    });
  }
  return out;
}

async function loadAnalyticsScope(
  api: ApiServices,
  organizationId: string,
  projectId: string | null,
) {
  const [planCtx, psRows] = await Promise.all([
    getOrgPlanContext(api.db, organizationId),
    api.db
      .select({
        projectId: projectServices.projectId,
        serviceId: projectServices.serviceId,
      })
      .from(projectServices)
      .where(
        projectId
          ? and(
              eq(projectServices.organizationId, organizationId),
              eq(projectServices.projectId, projectId),
            )
          : eq(projectServices.organizationId, organizationId),
      ),
  ]);

  const projectToServiceIds = new Map<string, Set<string>>();
  const mappedServiceIdSet = new Set<string>();
  for (const row of psRows) {
    mappedServiceIdSet.add(row.serviceId);
    let set = projectToServiceIds.get(row.projectId);
    if (!set) {
      set = new Set<string>();
      projectToServiceIds.set(row.projectId, set);
    }
    set.add(row.serviceId);
  }
  const mappedServiceIds = Array.from(mappedServiceIdSet);

  const projectScopeFilter = <TCol, TCol2>(projCol: TCol, svcCol: TCol2) => {
    if (!projectId) return undefined;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pEq = eq(projCol as any, projectId);
    if (mappedServiceIds.length === 0) return pEq;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return or(pEq, inArray(svcCol as any, mappedServiceIds));
  };

  function filters({ since, until, nowMs }: ReturnType<typeof resolveAnalyticsWindow>) {
    const heatmapSince = new Date(nowMs - 28 * 86_400_000);
    const depScopedClause = projectId
      ? and(
          eq(deployments.organizationId, organizationId),
          projectScopeFilter(deployments.projectId, deployments.serviceId),
          ne(deployments.origin, "legacy_unscoped"),
          gte(deployments.startedAt, since),
          lte(deployments.startedAt, until),
        )
      : and(
          eq(deployments.organizationId, organizationId),
          ne(deployments.origin, "legacy_unscoped"),
          isNotNull(deployments.projectId),
          gte(deployments.startedAt, since),
          lte(deployments.startedAt, until),
        );

    const incidentFilter = and(
      eq(incidents.organizationId, organizationId),
      projectScopeFilter(incidents.projectId, incidents.serviceId),
      gte(incidents.detectedAt, heatmapSince),
    );
    const probeFilter = and(
      eq(syntheticProbes.organizationId, organizationId),
      projectScopeFilter(syntheticProbes.projectId, syntheticProbes.serviceId),
      gte(syntheticProbes.checkedAt, heatmapSince),
    );
    return { depScopedClause, incidentFilter, probeFilter };
  }
  return { planCtx, projectToServiceIds, mappedServiceIds, projectScopeFilter, filters };
}

function summarizeDeployments(
  depRows: (Pick<typeof deployments.$inferSelect, "provider" | "status" | "startedAt"> &
    Partial<Pick<typeof deployments.$inferSelect, "durationMs" | "commitSha">>)[],
  { buckets, stepSec }: ReturnType<typeof resolveAnalyticsWindow>,
  includeMarkers: boolean,
) {
  const depBuckets = new Map(
    buckets.map((b) => [b.key, { bucket: b.key, label: b.label, ready: 0, error: 0, building: 0 }]),
  );
  const deployMarkersByBucket = new Map<
    string,
    Array<{ sha: string | null; status: string; provider: string }>
  >();

  let nonJobDeployCount = 0;
  let readyCount = 0;
  let failedDepCount = 0;
  let terminalCount = 0;
  let durationSumMs = 0;
  let durationSamples = 0;

  for (const dep of depRows) {
    const isJobRun = dep.provider === "inngest" || dep.provider === "trigger_dev";
    if (!isJobRun) {
      nonJobDeployCount++;
      if (dep.status === "ready") {
        readyCount++;
        terminalCount++;
      } else if (dep.status === "error") {
        failedDepCount++;
        terminalCount++;
      }
      if (typeof dep.durationMs === "number" && dep.durationMs >= 0) {
        durationSumMs += dep.durationMs;
        durationSamples++;
      }
      const key = bucketKeyForDate(dep.startedAt, stepSec);
      const pt = depBuckets.get(key);
      if (pt) {
        if (dep.status === "ready") pt.ready++;
        else if (dep.status === "error") pt.error++;
        else if (dep.status === "building" || dep.status === "queued") pt.building++;
      }
      if (!includeMarkers) continue;
      const list = deployMarkersByBucket.get(key) ?? [];
      if (list.length < 3) {
        list.push({
          sha: dep.commitSha ? dep.commitSha.slice(0, 7) : null,
          status: dep.status,
          provider: dep.provider,
        });
        deployMarkersByBucket.set(key, list);
      }
    }
  }

  return {
    depBuckets,
    deployMarkersByBucket,
    nonJobDeployCount,
    readyCount,
    terminalCount,
    failedDepCount,
    durationSumMs,
    durationSamples,
  };
}

// The overview needs only one metric and four narrow SQL reads. Keep the same
// row limits, project membership, retention and fallback semantics as /summary.
export async function computeOverviewPulse(
  api: ApiServices,
  organizationId: string,
  projectId: string | null,
): Promise<OverviewPulse> {
  const scope = await loadAnalyticsScope(api, organizationId, projectId);
  const {
    mappedServiceIds,
    planCtx: { entitlements },
  } = scope;
  const win = resolveAnalyticsWindow(
    "7d",
    undefined,
    entitlements.metricRetentionDays,
    entitlements.logRetentionDays,
  );
  const { depScopedClause, incidentFilter, probeFilter } = scope.filters(win);
  const [svcs, deps, recent, probes] = await Promise.all([
    mappedServiceIds.length
      ? api.db
          .select({ id: services.id, status: services.status })
          .from(services)
          .where(
            and(
              eq(services.organizationId, organizationId),
              inArray(services.id, mappedServiceIds),
            ),
          )
      : [],
    api.db
      .select({
        provider: deployments.provider,
        status: deployments.status,
        startedAt: deployments.startedAt,
      })
      .from(deployments)
      .where(depScopedClause)
      .orderBy(desc(deployments.startedAt))
      .limit(1000),
    api.db
      .select({ status: incidents.status })
      .from(incidents)
      .where(incidentFilter)
      .orderBy(desc(incidents.detectedAt))
      .limit(500),
    api.db
      .select({ checkedAt: syntheticProbes.checkedAt, ok: syntheticProbes.ok })
      .from(syntheticProbes)
      .where(probeFilter)
      .orderBy(desc(syntheticProbes.checkedAt))
      .limit(3000),
  ]);
  const { depBuckets, nonJobDeployCount, readyCount, terminalCount } = summarizeDeployments(
    deps,
    win,
    false,
  );
  let sum = 0;
  let count = 0;
  if (!projectId || svcs.length) {
    const vm = api.telemetry.vm;
    const selector = vm.buildScopedSelector(
      "sf_uptime_pct",
      organizationId,
      projectId ? svcs.map((s) => s.id) : undefined,
    );
    const series = await vm
      .queryRange(selector, win.since.getTime(), win.until.getTime(), win.stepSec)
      .catch(() => []);
    for (const row of series) {
      for (const [, value] of row.values) {
        sum += value;
        count++;
      }
    }
  }
  if (!count) {
    for (const probe of probes) {
      if (probe.checkedAt < win.since || probe.checkedAt > win.until) continue;
      if (probe.ok) sum += 100;
      count++;
    }
  }
  return {
    range: "7d",
    kpis: {
      totalDeployments: nonJobDeployCount,
      deploySuccessRate: terminalCount ? Math.round((readyCount / terminalCount) * 100) : null,
      onlineServices: svcs.filter((s) => s.status === "healthy").length,
      totalServices: svcs.length,
      openIncidents: recent.filter((i) => i.status !== "resolved").length,
      uptimePct: count ? Number((sum / count).toFixed(2)) : null,
    },
    series: { deployments: Array.from(depBuckets.values()) },
  };
}

export async function computeAnalyticsSummary(
  api: ApiServices,
  organizationId: string,
  requestedRange: AnalyticsRange,
  projectId: string | null,
  windowOpts?: AnalyticsWindowOptions,
): Promise<AnalyticsSummary> {
  const [scope, engineHealth] = await Promise.all([
    loadAnalyticsScope(api, organizationId, projectId),
    api.telemetry.checkHealth(),
  ]);
  const { planCtx, projectToServiceIds, mappedServiceIds, projectScopeFilter } = scope;
  const entitlements = planCtx.entitlements;

  // Detect actual collected data span so auto-selection matches real history instead of hardcoding 14d/day.
  const [chCoverage, earliestDepRow, earliestProbeRow] = await Promise.all([
    engineHealth.logsOnline
      ? api.telemetry.clickhouse
          .queryDataCoverage({
            orgId: organizationId,
            projectId,
            serviceIds: projectId ? mappedServiceIds : undefined,
          })
          .catch(() => ({ earliestAt: null }))
      : Promise.resolve({ earliestAt: null }),
    api.db
      .select({ earliest: sql<Date | null>`min(${deployments.startedAt})` })
      .from(deployments)
      .where(
        projectId
          ? and(
              eq(deployments.organizationId, organizationId),
              projectScopeFilter(deployments.projectId, deployments.serviceId),
              ne(deployments.origin, "legacy_unscoped"),
            )
          : and(
              eq(deployments.organizationId, organizationId),
              ne(deployments.origin, "legacy_unscoped"),
              isNotNull(deployments.projectId),
            ),
      )
      .catch(() => [{ earliest: null }]),
    api.db
      .select({ earliest: sql<Date | null>`min(${syntheticProbes.checkedAt})` })
      .from(syntheticProbes)
      .where(
        projectId
          ? and(
              eq(syntheticProbes.organizationId, organizationId),
              projectScopeFilter(syntheticProbes.projectId, syntheticProbes.serviceId),
            )
          : eq(syntheticProbes.organizationId, organizationId),
      )
      .catch(() => [{ earliest: null }]),
  ]);

  const earliestCandidates: number[] = [];
  if (chCoverage.earliestAt) earliestCandidates.push(chCoverage.earliestAt.getTime());
  const depEarliest = earliestDepRow[0]?.earliest ? new Date(earliestDepRow[0].earliest).getTime() : NaN;
  const probeEarliest = earliestProbeRow[0]?.earliest
    ? new Date(earliestProbeRow[0].earliest).getTime()
    : NaN;
  // Prefer actual telemetry (logs/routes/probes) over old GitHub deployment history when computing data span
  const telemetryCandidates = [
    chCoverage.earliestAt ? chCoverage.earliestAt.getTime() : NaN,
    probeEarliest,
  ].filter((ms) => Number.isFinite(ms) && ms > 0);
  if (telemetryCandidates.length > 0) {
    earliestCandidates.push(Math.min(...telemetryCandidates));
  } else if (Number.isFinite(depEarliest) && depEarliest > 0) {
    earliestCandidates.push(depEarliest);
  }
  const earliestMs = earliestCandidates.length > 0 ? Math.min(...earliestCandidates) : null;
  const dataSpanHours =
    earliestMs !== null ? Math.max(0, Number(((Date.now() - earliestMs) / 3_600_000).toFixed(1))) : 0;
  const recommended = recommendWindowFromSpan(dataSpanHours, entitlements.metricRetentionDays);

  const isAutoSelected = Boolean(windowOpts?.autoRange);
  const range: AnalyticsRange = isAutoSelected ? recommended.range : requestedRange;
  const effectiveWindowOpts: AnalyticsWindowOptions | undefined = isAutoSelected
    ? {
        ...windowOpts,
        granularity: windowOpts?.granularity ?? recommended.granularity,
      }
    : windowOpts;

  const win = resolveAnalyticsWindow(
    range,
    effectiveWindowOpts,
    entitlements.metricRetentionDays,
    entitlements.logRetentionDays,
  );
  const {
    now,
    nowMs,
    since,
    until,
    logSince,
    effectiveMetricDays,
    granularity,
    stepSec,
    buckets,
  } = win;
  const untilMs = until.getTime();
  const { depScopedClause, incidentFilter, probeFilter } = scope.filters(win);

  const [
    activeProjects,
    activeConns,
    svcRows,
    depRows,
    recentIncRows,
    spendRows,
    probeRows,
  ] = await Promise.all([
    api.db
      .select()
      .from(projects)
      .where(and(eq(projects.organizationId, organizationId), eq(projects.status, "active")))
      .orderBy(desc(projects.updatedAt)),
    api.db
      .select()
      .from(providerConnections)
      .where(
        and(
          eq(providerConnections.organizationId, organizationId),
          eq(providerConnections.status, "active"),
        ),
      ),
    mappedServiceIds.length > 0
      ? api.db
          .select()
          .from(services)
          .where(
            and(
              eq(services.organizationId, organizationId),
              inArray(services.id, mappedServiceIds),
            ),
          )
      : Promise.resolve([]),
    api.db
      .select()
      .from(deployments)
      .where(depScopedClause)
      .orderBy(desc(deployments.startedAt))
      .limit(1000),
    api.db
      .select()
      .from(incidents)
      .where(incidentFilter)
      .orderBy(desc(incidents.detectedAt))
      .limit(500),
    api.db
      .select()
      .from(spendSnapshots)
      .where(
        projectId
          ? and(
              eq(spendSnapshots.organizationId, organizationId),
              eq(spendSnapshots.projectId, projectId),
              gte(spendSnapshots.periodEnd, since),
            )
          : and(
              eq(spendSnapshots.organizationId, organizationId),
              gte(spendSnapshots.periodEnd, since),
            ),
      )
      .orderBy(desc(spendSnapshots.recordedAt))
      .limit(400),
    api.db
      .select()
      .from(syntheticProbes)
      .where(probeFilter)
      .orderBy(desc(syntheticProbes.checkedAt))
      .limit(3000),
  ]);

  const openIncRows = recentIncRows.filter((i) => i.status !== "resolved");
  const svcById = new Map(svcRows.map((s) => [s.id, s]));
  const projectById = new Map(activeProjects.map((p) => [p.id, p]));
  const activeLayer = windowOpts?.layer && windowOpts.layer !== "overview" ? windowOpts.layer : null;
  const layerMatchingIds = activeLayer
    ? svcRows
        .filter((s) => LAYER_KIND_MAP[activeLayer].includes(s.kind))
        .map((s) => s.id)
    : null;
  // When a specific layer tab (e.g. `api` vs `frontend`) is requested, scope HTTP/route/compute
  // queries strictly to services belonging to that layer so API and Frontend never mirror each
  // other's request counts. Pass a sentinel ID when no service matches so queries return empty
  // rather than falling back to project-wide totals.
  const layerScopedServiceIds = activeLayer
    ? layerMatchingIds && layerMatchingIds.length > 0
      ? layerMatchingIds
      : ["__no_matching_service__"]
    : null;
  const scopedServiceIds = svcRows.map((s) => s.id);
  const vmServiceScope = layerScopedServiceIds ?? (projectId ? scopedServiceIds : undefined);
  const httpProbeScopeSet = layerMatchingIds ? new Set(layerMatchingIds) : null;

  // Query VictoriaMetrics + ClickHouse in parallel (gracefully returns empty when stores offline)
  const vm = engineHealth.metricsOnline ? api.telemetry.vm : null;
  const metricScope = {
    orgId: organizationId,
    serviceIds: vmServiceScope,
    startMs: since.getTime(),
    endMs: untilMs,
    stepSeconds: stepSec,
  };
  const sparkStartMs = nowMs - Math.min(effectiveMetricDays, 1) * 6 * 3_600_000;
  const sparkStepSec = 1800; // 12 sparkline points across last 6h

  const [
    {
      vmCpu,
      vmMemBytes,
      vmMemLimit,
      vmMemPct,
      vmDiskPct,
      vmNetRx,
      vmNetTx,
      vmLoad1m,
      vmHttpReq,
      vmHttp2xx,
      vmHttp4xx,
      vmHttp5xx,
      vmHttpP50,
      vmHttpP95,
      vmHttpP99,
      vmHttpCached,
      vmDbCpu,
      vmDbMemPct,
      vmDbConn,
      vmDbConnMax,
      vmDbCacheHit,
      vmDbStorage,
      vmDbComputeSec,
      vmDbTransfer,
      vmDbDeadlocks,
      vmDbSeqScans,
      vmDbTxid,
      vmDbReplLag,
      vmDbAdvisors,
      vmCacheHit,
      vmCacheOps,
      vmCacheHits,
      vmCacheMisses,
      vmCacheReads,
      vmCacheWrites,
      vmCacheP50,
      vmCacheP99,
      vmCacheMem,
      vmCacheMemLimit,
      vmCacheConns,
      vmCacheKeys,
      vmCacheOpsPerSec,
      vmJobsComp,
      vmJobsFail,
      vmJobsRetry,
      vmJobsP95,
      vmTrafficPv,
      vmTrafficVis,
      vmTrafficSes,
      vmErrorsCnt,
      vmErrorsUnres,
      vmUptime,
      vmEmailDel,
      vmEmailBnc,
    },
    { vmCpuSpark, vmMemSpark },
    chRouteStats,
    chHttpBuckets,
  ] = await Promise.all([
    queryMetricRanges(vm, metricScope, {
      vmCpu: "sf_compute_cpu_pct",
      vmMemBytes: "sf_compute_memory_bytes",
      vmMemLimit: "sf_compute_memory_limit_bytes",
      vmMemPct: "sf_compute_memory_pct",
      vmDiskPct: "sf_compute_disk_pct",
      vmNetRx: "sf_compute_network_rx_bps",
      vmNetTx: "sf_compute_network_tx_bps",
      vmLoad1m: "sf_compute_load_1m",
      vmHttpReq: "sf_http_requests",
      vmHttp2xx: "sf_http_2xx",
      vmHttp4xx: "sf_http_4xx",
      vmHttp5xx: "sf_http_5xx",
      vmHttpP50: "sf_http_latency_p50_ms",
      vmHttpP95: "sf_http_latency_p95_ms",
      vmHttpP99: "sf_http_latency_p99_ms",
      vmHttpCached: "sf_http_cached_requests",
      vmDbCpu: "sf_db_cpu_pct",
      vmDbMemPct: "sf_db_memory_pct",
      vmDbConn: "sf_db_connections_active",
      vmDbConnMax: "sf_db_connections_max",
      vmDbCacheHit: "sf_db_cache_hit_pct",
      vmDbStorage: "sf_db_storage_bytes",
      vmDbComputeSec: "sf_db_compute_seconds",
      vmDbTransfer: "sf_db_transfer_bytes",
      vmDbDeadlocks: "sf_db_deadlocks",
      vmDbSeqScans: "sf_db_seq_scans",
      vmDbTxid: "sf_db_txid_exhaustion_pct",
      vmDbReplLag: "sf_db_replication_lag_bytes",
      vmDbAdvisors: "sf_db_advisors_count",
      vmCacheHit: "sf_cache_hit_pct",
      vmCacheOps: "sf_cache_ops",
      vmCacheHits: "sf_cache_hits",
      vmCacheMisses: "sf_cache_misses",
      vmCacheReads: "sf_cache_reads",
      vmCacheWrites: "sf_cache_writes",
      vmCacheP50: "sf_cache_latency_p50_ms",
      vmCacheP99: "sf_cache_latency_p99_ms",
      vmCacheMem: "sf_cache_memory_bytes",
      vmCacheMemLimit: "sf_cache_memory_limit_bytes",
      vmCacheConns: "sf_cache_connections_active",
      vmCacheKeys: "sf_cache_keys_total",
      vmCacheOpsPerSec: "sf_cache_ops_per_sec",
      vmJobsComp: "sf_jobs_completed",
      vmJobsFail: "sf_jobs_failed",
      vmJobsRetry: "sf_jobs_retried",
      vmJobsP95: "sf_jobs_p95_ms",
      vmTrafficPv: "sf_traffic_pageviews",
      vmTrafficVis: "sf_traffic_visitors",
      vmTrafficSes: "sf_traffic_sessions",
      vmErrorsCnt: "sf_errors_count",
      vmErrorsUnres: "sf_errors_unresolved",
      vmUptime: "sf_uptime_pct",
      vmEmailDel: "sf_email_delivered",
      vmEmailBnc: "sf_email_bounced",
    }),
    queryMetricRanges(
      vm,
      { ...metricScope, startMs: sparkStartMs, stepSeconds: sparkStepSec },
      {
        vmCpuSpark: "sf_compute_cpu_pct",
        vmMemSpark: "sf_compute_memory_pct",
      },
    ),
    engineHealth.logsOnline
      ? api.telemetry.clickhouse
          .queryRouteStats({
            orgId: organizationId,
            serviceIds: vmServiceScope,
            since: logSince,
            until,
            baselineSince: new Date(logSince.getTime() - 24 * 3_600_000),
            limit: 50,
          })
          .catch(() => [])
      : Promise.resolve([]),
    engineHealth.logsOnline
      ? api.telemetry.clickhouse
          .queryHttpBuckets({
            orgId: organizationId,
            serviceIds: vmServiceScope,
            since: logSince,
            until,
            bucketSeconds: stepSec,
          })
          .catch(() => [])
      : Promise.resolve([]),
  ]);

  // Helper extractors on VictoriaMetrics series
  const latestBySvc = (list: readonly VmSeriesResult[]): Map<string, number> => {
    const m = new Map<string, number>();
    for (const s of list) {
      const sid = s.metric.service_id;
      const last = s.values[s.values.length - 1];
      if (sid && last) m.set(sid, last[1]);
    }
    return m;
  };
  const peakBySvc = (list: readonly VmSeriesResult[]): Map<string, number> => {
    const m = new Map<string, number>();
    for (const s of list) {
      const sid = s.metric.service_id;
      if (!sid || s.values.length === 0) continue;
      m.set(sid, Math.max(...s.values.map(([, v]) => v)));
    }
    return m;
  };
  const sparkBySvc = (list: readonly VmSeriesResult[]): Map<string, number[]> => {
    const m = new Map<string, number[]>();
    for (const s of list) {
      const sid = s.metric.service_id;
      if (!sid) continue;
      m.set(
        sid,
        s.values.slice(-14).map(([, v]) => Number(v.toFixed(1))),
      );
    }
    return m;
  };

  // Connected provider inventories
  const scopedProviders = new Set<ProviderId>(
    projectId
      ? svcRows.map((s) => s.provider as ProviderId)
      : activeConns.map((c) => c.provider as ProviderId),
  );
  const connectedTraffic = TRAFFIC_PROVIDERS.filter((p) => scopedProviders.has(p));
  const connectedErrors = ERROR_PROVIDERS.filter((p) => scopedProviders.has(p));
  const connectedUptime = UPTIME_PROVIDERS.filter((p) => scopedProviders.has(p));
  const connectedEmail = EMAIL_PROVIDERS.filter((p) => scopedProviders.has(p));
  const connectedSpend = SPEND_PROVIDERS.filter((p) => scopedProviders.has(p));
  const connectedDatabase = Array.from(
    new Set(
      svcRows
        .filter((s) => s.kind === "database" || DATABASE_PROVIDERS.includes(s.provider as ProviderId))
        .map((s) => s.provider as ProviderId),
    ),
  );
  const connectedCache = Array.from(
    new Set(
      svcRows
        .filter((s) => s.kind === "cache" || CACHE_PROVIDERS.includes(s.provider as ProviderId))
        .map((s) => s.provider as ProviderId),
    ),
  );
  const connectedJobs = Array.from(
    new Set(
      svcRows
        .filter(
          (s) =>
            s.kind === "queue" ||
            s.kind === "worker" ||
            JOB_PROVIDERS.includes(s.provider as ProviderId),
        )
        .map((s) => s.provider as ProviderId),
    ),
  );
  const connectedCompute = COMPUTE_PROVIDERS.filter((p) => scopedProviders.has(p));

  // Deployment KPIs, DORA metrics, & bucket markers
  const {
    depBuckets, deployMarkersByBucket, nonJobDeployCount, readyCount, terminalCount,
    failedDepCount, durationSumMs, durationSamples,
  } = summarizeDeployments(depRows, win, true);

  const resolvedIncs = recentIncRows.filter(
    (i) => i.status === "resolved" && i.resolvedAt && i.detectedAt >= since,
  );
  const mttrMinutes =
    resolvedIncs.length > 0
      ? Math.round(
          resolvedIncs.reduce(
            (sum, i) =>
              sum + Math.max(1, (i.resolvedAt!.getTime() - i.detectedAt.getTime()) / 60_000),
            0,
          ) / resolvedIncs.length,
        )
      : null;

  const dora = {
    deployFrequencyPerDay: Number((nonJobDeployCount / Math.max(1, effectiveMetricDays)).toFixed(2)),
    changeFailureRatePct:
      terminalCount > 0 ? Number(((failedDepCount / terminalCount) * 100).toFixed(1)) : null,
    avgBuildSeconds:
      durationSamples > 0 ? Math.round(durationSumMs / durationSamples / 1000) : null,
    mttrMinutes,
  };

  // Active spikes from `telemetry_spike` incidents
  const activeSpikes = buildActiveSpikesFromIncidents(openIncRows, svcById);
  const spikeCountBySvc = new Map<string, number>();
  const spikeBuckets = new Set<string>();
  for (const sp of activeSpikes) {
    spikeCountBySvc.set(sp.serviceId, (spikeCountBySvc.get(sp.serviceId) ?? 0) + 1);
    spikeBuckets.add(bucketKeyForDate(new Date(sp.detectedAt), stepSec));
  }

  // Per-container / service fleet telemetry rows (covers compute, database, cache, workers)
  const cpuLatest = latestBySvc(vmCpu);
  const cpuPeak = peakBySvc(vmCpu);
  const dbCpuLatest = latestBySvc(vmDbCpu);
  const dbCpuPeak = peakBySvc(vmDbCpu);
  const memBytesLatest = latestBySvc(vmMemBytes);
  const memLimitLatest = latestBySvc(vmMemLimit);
  const memPctLatest = latestBySvc(vmMemPct);
  const dbMemPctLatest = latestBySvc(vmDbMemPct);
  const diskLatest = latestBySvc(vmDiskPct);
  const netRxLatest = latestBySvc(vmNetRx);
  const netTxLatest = latestBySvc(vmNetTx);
  const loadLatest = latestBySvc(vmLoad1m);
  const dbConnLatest = latestBySvc(vmDbConn);
  const dbConnMaxLatest = latestBySvc(vmDbConnMax);
  const cacheConnLatest = latestBySvc(vmCacheConns);
  const cacheMemLatest = latestBySvc(vmCacheMem);
  const cacheLimitLatest = latestBySvc(vmCacheMemLimit);
  const cpuSparks = sparkBySvc(vmCpuSpark);
  const memSparks = sparkBySvc(vmMemSpark);

  const containers: ContainerTelemetryRow[] = svcRows
    .filter((s) => s.kind !== "repo" && s.kind !== "dns" && s.kind !== "observability")
    .map((s) => {
      const meta = (s.metadata ?? {}) as Record<string, unknown>;
      const isDb = s.kind === "database";
      const isCache = s.kind === "cache";
      const cpu = cpuLatest.get(s.id) ?? (isDb ? dbCpuLatest.get(s.id) : undefined) ?? null;
      const peakCpu = cpuPeak.get(s.id) ?? (isDb ? dbCpuPeak.get(s.id) : undefined) ?? null;
      const memBytes =
        memBytesLatest.get(s.id) ??
        (isCache ? cacheMemLatest.get(s.id) ?? numOrNull(meta.currentStorage) : undefined) ??
        null;
      const memLim =
        memLimitLatest.get(s.id) ??
        (isCache ? cacheLimitLatest.get(s.id) ?? numOrNull(meta.maxDataSize) : undefined) ??
        null;
      let memPct = memPctLatest.get(s.id) ?? (isDb ? dbMemPctLatest.get(s.id) : undefined) ?? null;
      if (memPct === null && memBytes !== null && memLim !== null && memLim > 0) {
        memPct = Number(Math.min(100, (memBytes / memLim) * 100).toFixed(1));
      }
      return {
        serviceId: s.id,
        serviceName: s.name,
        provider: s.provider as ProviderId,
        kind: s.kind,
        region: s.region,
        status: s.status,
        statusReason: strOrNull(meta.healthReason),
        cpuPct: cpu !== null ? Number(cpu.toFixed(1)) : null,
        peakCpuPct: peakCpu !== null ? Number(peakCpu.toFixed(1)) : null,
        memoryBytes: memBytes !== null ? Math.round(memBytes) : null,
        memoryLimitBytes: memLim !== null ? Math.round(memLim) : null,
        memoryPct: memPct !== null ? Number(memPct.toFixed(1)) : null,
        diskPct: diskLatest.has(s.id) ? Number(diskLatest.get(s.id)!.toFixed(1)) : null,
        networkRxBps: netRxLatest.has(s.id) ? Math.round(netRxLatest.get(s.id)!) : null,
        networkTxBps: netTxLatest.has(s.id) ? Math.round(netTxLatest.get(s.id)!) : null,
        load1m: loadLatest.has(s.id) ? Number(loadLatest.get(s.id)!.toFixed(2)) : null,
        activeConnections:
          dbConnLatest.get(s.id) ?? (isCache ? cacheConnLatest.get(s.id) : undefined) ?? null,
        maxConnections: dbConnMaxLatest.get(s.id) ?? null,
        cpuSparkline: cpuSparks.get(s.id) ?? [],
        memorySparkline: memSparks.get(s.id) ?? [],
        activeSpikeCount: spikeCountBySvc.get(s.id) ?? 0,
      };
    })
    .sort((a, b) => b.activeSpikeCount - a.activeSpikeCount || (b.cpuPct ?? -1) - (a.cpuPct ?? -1));

  // Bucketed Compute Series (CPU %, RAM MB, RAM %, Disk %, Net TX KB/s)
  const computeBuckets = new Map(
    buckets.map((b) => [
      b.key,
      {
        bucket: b.key,
        label: b.label,
        cpuSum: 0,
        cpuCount: 0,
        memMbSum: 0,
        memMbCount: 0,
        memPctSum: 0,
        memPctCount: 0,
        diskSum: 0,
        diskCount: 0,
        netTxSum: 0,
        netTxCount: 0,
      },
    ]),
  );

  const cpuValues: number[] = [];
  const memMbValues: number[] = [];
  const memPctValues: number[] = [];
  const diskPctValues: number[] = [];

  for (const s of [...vmCpu, ...vmDbCpu]) {
    for (const [tsMs, val] of s.values) {
      cpuValues.push(val);
      const pt = computeBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) {
        pt.cpuSum += val;
        pt.cpuCount++;
      }
    }
  }
  for (const s of vmMemBytes) {
    for (const [tsMs, val] of s.values) {
      const mb = val / (1024 * 1024);
      memMbValues.push(mb);
      const pt = computeBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) {
        pt.memMbSum += mb;
        pt.memMbCount++;
      }
    }
  }
  for (const s of [...vmMemPct, ...vmDbMemPct]) {
    for (const [tsMs, val] of s.values) {
      memPctValues.push(val);
      const pt = computeBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) {
        pt.memPctSum += val;
        pt.memPctCount++;
      }
    }
  }
  for (const s of vmDiskPct) {
    for (const [tsMs, val] of s.values) {
      diskPctValues.push(val);
      const pt = computeBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) {
        pt.diskSum += val;
        pt.diskCount++;
      }
    }
  }
  for (const s of vmNetTx) {
    for (const [tsMs, val] of s.values) {
      const pt = computeBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) {
        pt.netTxSum += val / 1024;
        pt.netTxCount++;
      }
    }
  }
  const hasComputeData =
    cpuValues.length > 0 || memMbValues.length > 0 || memPctValues.length > 0 || diskPctValues.length > 0;

  // Bucketed HTTP Series (merging ClickHouse route events + VictoriaMetrics provider HTTP metrics)
  const httpBuckets = new Map(
    buckets.map((b) => [
      b.key,
      {
        bucket: b.key,
        label: b.label,
        requests: 0,
        count2xx: 0,
        count4xx: 0,
        count5xx: 0,
        p50Sum: 0,
        p50Count: 0,
        p95Max: 0,
        p95Has: false,
        p99Max: 0,
        p99Has: false,
      },
    ]),
  );

  const httpSources = new Set<string>();
  let httpTotalReq = 0;
  let http2xx = 0;
  let http4xx = 0;
  let http5xx = 0;
  let httpCachedReq = 0;
  const httpP50Values: number[] = [];
  const httpP95Values: number[] = [];
  const httpP99Values: number[] = [];

  if (chHttpBuckets.length > 0) {
    httpSources.add("clickhouse_apm");
    for (const b of chHttpBuckets) {
      const key = bucketKeyForDate(new Date(b.bucketMs), stepSec);
      const pt = httpBuckets.get(key);
      httpTotalReq += b.requests;
      http2xx += b.count2xx;
      http4xx += b.count4xx;
      http5xx += b.count5xx;
      if (b.p50Ms !== null) httpP50Values.push(b.p50Ms);
      if (b.p95Ms !== null) httpP95Values.push(b.p95Ms);
      if (b.p99Ms !== null) httpP99Values.push(b.p99Ms);
      if (pt) {
        pt.requests += b.requests;
        pt.count2xx += b.count2xx;
        pt.count4xx += b.count4xx;
        pt.count5xx += b.count5xx;
        if (b.p50Ms !== null) {
          pt.p50Sum += b.p50Ms;
          pt.p50Count++;
        }
        if (b.p95Ms !== null) {
          pt.p95Max = Math.max(pt.p95Max, b.p95Ms);
          pt.p95Has = true;
        }
        if (b.p99Ms !== null) {
          pt.p99Max = Math.max(pt.p99Max, b.p99Ms);
          pt.p99Has = true;
        }
      }
    }
  } else {
    // Use VictoriaMetrics HTTP series when ClickHouse has no direct route events yet
    for (const s of vmHttpReq) {
      if (s.metric.provider) httpSources.add(s.metric.provider);
      for (const [tsMs, val] of s.values) {
        httpTotalReq += Math.round(val);
        const pt = httpBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
        if (pt) pt.requests += Math.round(val);
      }
    }
    for (const s of vmHttp2xx) {
      for (const [tsMs, val] of s.values) {
        http2xx += Math.round(val);
        const pt = httpBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
        if (pt) pt.count2xx += Math.round(val);
      }
    }
    for (const s of vmHttp4xx) {
      for (const [tsMs, val] of s.values) {
        http4xx += Math.round(val);
        const pt = httpBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
        if (pt) pt.count4xx += Math.round(val);
      }
    }
    for (const s of vmHttp5xx) {
      for (const [tsMs, val] of s.values) {
        http5xx += Math.round(val);
        const pt = httpBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
        if (pt) pt.count5xx += Math.round(val);
      }
    }
    for (const s of vmHttpP50) {
      for (const [tsMs, val] of s.values) {
        httpP50Values.push(val);
        const pt = httpBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
        if (pt) {
          pt.p50Sum += val;
          pt.p50Count++;
        }
      }
    }
    for (const s of vmHttpP95) {
      for (const [tsMs, val] of s.values) {
        httpP95Values.push(val);
        const pt = httpBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
        if (pt) {
          pt.p95Max = Math.max(pt.p95Max, val);
          pt.p95Has = true;
        }
      }
    }
    for (const s of vmHttpP99) {
      for (const [tsMs, val] of s.values) {
        httpP99Values.push(val);
        const pt = httpBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
        if (pt) {
          pt.p99Max = Math.max(pt.p99Max, val);
          pt.p99Has = true;
        }
      }
    }
  }
  for (const s of vmHttpCached) {
    for (const [, val] of s.values) httpCachedReq += Math.round(val);
  }

  // Per-endpoint ranked rows from ClickHouse (with 24h baseline delta & regression flag!)
  const endpoints = chRouteStats.map((r) => {
    const svc = svcById.get(r.serviceId);
    const cfg = (svc?.config ?? {}) as Record<string, unknown>;
    const rootDir =
      typeof cfg.rootDirectory === "string" && cfg.rootDirectory !== "."
        ? cfg.rootDirectory
        : null;
    const errCount = r.count4xx + r.count5xx;
    return {
      serviceId: r.serviceId,
      serviceName: svc?.name ?? r.provider,
      provider: r.provider,
      method: r.method,
      routePattern: r.routePattern,
      repoFilePath: rootDir,
      requestCount: r.requestCount,
      count2xx: r.count2xx,
      count4xx: r.count4xx,
      count5xx: r.count5xx,
      errorRatePct:
        r.requestCount > 0 ? Number(((errCount / r.requestCount) * 100).toFixed(1)) : 0,
      p50Ms: r.p50Ms,
      p95Ms: r.p95Ms,
      p99Ms: r.p99Ms,
      baselineP95Ms: r.baselineP95Ms,
      p95DeltaPct: r.p95DeltaPct,
      isRegressed: r.isRegressed,
      source: "clickhouse_apm",
    };
  });

  // Synthetic probes & 28-day reliability heatmap
  const probesInRange = probeRows.filter(
    (p) =>
      p.checkedAt >= since &&
      p.checkedAt <= until &&
      (!httpProbeScopeSet || httpProbeScopeSet.has(p.serviceId)),
  );
  const probeLatestBySvc = new Map<string, typeof probeRows[number]>();
  const probeCountsBySvc = new Map<string, { ok: number; total: number }>();
  const ttfbSamples: number[] = [];

  for (const p of probesInRange) {
    if (!probeLatestBySvc.has(p.serviceId)) probeLatestBySvc.set(p.serviceId, p);
    const c = probeCountsBySvc.get(p.serviceId) ?? { ok: 0, total: 0 };
    c.total++;
    if (p.ok) c.ok++;
    probeCountsBySvc.set(p.serviceId, c);
    if (p.ttfbMs !== null && p.ttfbMs > 0) ttfbSamples.push(p.ttfbMs);
  }

  const syntheticProbeList = Array.from(probeLatestBySvc.values()).map((p) => {
    const svc = svcById.get(p.serviceId);
    const counts = probeCountsBySvc.get(p.serviceId);
    return {
      serviceId: p.serviceId,
      serviceName: svc?.name ?? p.url,
      provider: (svc?.provider ?? "vercel") as ProviderId,
      url: p.url,
      ok: p.ok,
      statusCode: p.statusCode,
      ttfbMs: p.ttfbMs,
      sslDaysRemaining: p.sslDaysRemaining,
      availabilityPct:
        counts && counts.total > 0
          ? Number(((counts.ok / counts.total) * 100).toFixed(2))
          : null,
      checkedAt: p.checkedAt.toISOString(),
    };
  });

  const sslValues = syntheticProbeList
    .map((p) => p.sslDaysRemaining)
    .filter((v): v is number => typeof v === "number");
  const syntheticTotalOk = probesInRange.filter((p) => p.ok).length;
  const syntheticAvailabilityPct =
    probesInRange.length > 0
      ? Number(((syntheticTotalOk / probesInRange.length) * 100).toFixed(2))
      : null;
  const syntheticAvgTtfbMs =
    ttfbSamples.length > 0
      ? Math.round(ttfbSamples.reduce((a, b) => a + b, 0) / ttfbSamples.length)
      : null;
  if (probesInRange.length > 0) httpSources.add("synthetic");

  const heatmapDays = new Map<
    string,
    { date: string; label: string; checks: number; failures: number; incidents: number }
  >();
  const todayUtc = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  for (let i = 27; i >= 0; i--) {
    const dt = new Date(todayUtc.getTime() - i * 86_400_000);
    const key = dt.toISOString().slice(0, 10);
    heatmapDays.set(key, {
      date: key,
      label: utcDay.format(dt),
      checks: 0,
      failures: 0,
      incidents: 0,
    });
  }
  for (const p of probeRows) {
    const cell = heatmapDays.get(p.checkedAt.toISOString().slice(0, 10));
    if (cell) {
      cell.checks++;
      if (!p.ok) cell.failures++;
    }
  }
  for (const inc of recentIncRows) {
    const cell = heatmapDays.get(inc.detectedAt.toISOString().slice(0, 10));
    if (cell) cell.incidents++;
  }
  const heatmap = Array.from(heatmapDays.values()).map((c) => ({
    ...c,
    uptimePct:
      c.checks > 0 ? Number((((c.checks - c.failures) / c.checks) * 100).toFixed(1)) : null,
  }));

  // Database telemetry & series from VictoriaMetrics + service metadata
  const dbCacheHitLatest = latestBySvc(vmDbCacheHit);
  const dbStorageLatest = latestBySvc(vmDbStorage);
  const dbDeadlockLatest = latestBySvc(vmDbDeadlocks);
  const dbSeqScanLatest = latestBySvc(vmDbSeqScans);
  const dbTxidLatest = latestBySvc(vmDbTxid);
  const dbReplLagLatest = latestBySvc(vmDbReplLag);
  const dbAdvisorsLatest = latestBySvc(vmDbAdvisors);

  const dbBuckets = new Map(
    buckets.map((b) => [
      b.key,
      {
        bucket: b.key,
        label: b.label,
        computeSeconds: 0,
        storageMbMax: 0,
        storageHas: false,
        transferMb: 0,
        connMax: 0,
        connHas: false,
      },
    ]),
  );
  for (const s of vmDbComputeSec) {
    for (const [tsMs, val] of s.values) {
      const pt = dbBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) pt.computeSeconds += val;
    }
  }
  for (const s of vmDbStorage) {
    for (const [tsMs, val] of s.values) {
      const pt = dbBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) {
        pt.storageMbMax = Math.max(pt.storageMbMax, Math.round(val / (1024 * 1024)));
        pt.storageHas = true;
      }
    }
  }
  for (const s of vmDbTransfer) {
    for (const [tsMs, val] of s.values) {
      const pt = dbBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) pt.transferMb += val / (1024 * 1024);
    }
  }
  for (const s of vmDbConn) {
    for (const [tsMs, val] of s.values) {
      const pt = dbBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) {
        pt.connMax = Math.max(pt.connMax, Math.round(val));
        pt.connHas = true;
      }
    }
  }

  const dbServices = svcRows
    .filter((s) => s.kind === "database" || DATABASE_PROVIDERS.includes(s.provider as ProviderId))
    .map((s) => {
      const meta = (s.metadata ?? {}) as Record<string, unknown>;
      const computeSecUsed = numOrNull(meta.computeTimeSeconds) ?? numOrNull(meta.activeTimeSeconds);
      const computeSecLimit = numOrNull(meta.computeLimitSeconds) ?? numOrNull(meta.activeTimeLimitSeconds);
      const computeHoursUsed =
        computeSecUsed !== null ? Number((computeSecUsed / 3600).toFixed(2)) : null;
      const computeHoursLimit =
        computeSecLimit !== null && computeSecLimit > 0
          ? Number((computeSecLimit / 3600).toFixed(2))
          : null;
      const storageBytes = dbStorageLatest.get(s.id) ?? numOrNull(meta.storageBytes);
      const storageLimitBytes = numOrNull(meta.storageLimitBytes);
      const transferBytes = numOrNull(meta.dataTransferBytes);
      const transferLimitBytes = numOrNull(meta.dataTransferLimitBytes);
      const activeConnections = dbConnLatest.has(s.id) ? Math.round(dbConnLatest.get(s.id)!) : null;
      const maxConnections = dbConnMaxLatest.has(s.id) ? Math.round(dbConnMaxLatest.get(s.id)!) : null;
      const cacheHitRatioPct = dbCacheHitLatest.has(s.id)
        ? Number(dbCacheHitLatest.get(s.id)!.toFixed(1))
        : null;

      const ratios: number[] = [];
      if (computeHoursUsed !== null && computeHoursLimit && computeHoursLimit > 0) {
        ratios.push(computeHoursUsed / computeHoursLimit);
      }
      if (storageBytes !== null && storageLimitBytes && storageLimitBytes > 0) {
        ratios.push(storageBytes / storageLimitBytes);
      }
      if (transferBytes !== null && transferLimitBytes && transferLimitBytes > 0) {
        ratios.push(transferBytes / transferLimitBytes);
      }
      if (activeConnections !== null && maxConnections && maxConnections > 0) {
        ratios.push(activeConnections / maxConnections);
      }
      const quotaPct = ratios.length > 0 ? Math.min(100, Math.round(Math.max(...ratios) * 100)) : null;

      let projectedDaysToLimit: number | null = null;
      if (computeHoursUsed !== null && computeHoursLimit && computeHoursLimit > 0 && computeHoursUsed > 0) {
        if (computeHoursUsed >= computeHoursLimit) {
          projectedDaysToLimit = 0;
        } else {
          const dailyBurn = computeHoursUsed / Math.max(1, now.getUTCDate());
          if (dailyBurn > 0) {
            projectedDaysToLimit = Number(((computeHoursLimit - computeHoursUsed) / dailyBurn).toFixed(1));
          }
        }
      }

      return {
        serviceId: s.id,
        serviceName: s.name,
        provider: s.provider as ProviderId,
        status: s.status,
        statusCode: strOrNull(meta.healthCode),
        statusReason: strOrNull(meta.healthReason),
        computeHoursUsed,
        computeHoursLimit,
        storageBytes: storageBytes !== null ? Math.round(storageBytes) : null,
        storageLimitBytes,
        transferBytes,
        transferLimitBytes,
        activeConnections,
        maxConnections,
        cacheHitRatioPct,
        cpuPct: dbCpuLatest.has(s.id) ? Number(dbCpuLatest.get(s.id)!.toFixed(1)) : null,
        memoryPct: dbMemPctLatest.has(s.id) ? Number(dbMemPctLatest.get(s.id)!.toFixed(1)) : null,
        deadlocks: dbDeadlockLatest.has(s.id) ? Math.round(dbDeadlockLatest.get(s.id)!) : null,
        seqScans: dbSeqScanLatest.has(s.id) ? Math.round(dbSeqScanLatest.get(s.id)!) : null,
        txidExhaustionPct: dbTxidLatest.has(s.id) ? Number(dbTxidLatest.get(s.id)!.toFixed(1)) : null,
        replicationLagBytes: dbReplLagLatest.has(s.id) ? Math.round(dbReplLagLatest.get(s.id)!) : null,
        advisorsCount: dbAdvisorsLatest.has(s.id) ? Math.round(dbAdvisorsLatest.get(s.id)!) : null,
        quotaPct,
        projectedDaysToLimit,
      };
    });

  // Cache / Redis telemetry & series from VictoriaMetrics
  const cacheHitLatest = latestBySvc(vmCacheHit);
  const cacheOpsLatest = latestBySvc(vmCacheOps);
  const cacheReadsLatest = latestBySvc(vmCacheReads);
  const cacheWritesLatest = latestBySvc(vmCacheWrites);
  const cacheP50Latest = latestBySvc(vmCacheP50);
  const cacheP99Latest = latestBySvc(vmCacheP99);
  const cacheKeysLatest = latestBySvc(vmCacheKeys);
  const cacheOpsPerSecLatest = latestBySvc(vmCacheOpsPerSec);

  const cacheBuckets = new Map(
    buckets.map((b) => [
      b.key,
      {
        bucket: b.key,
        label: b.label,
        throughput: 0,
        hits: 0,
        misses: 0,
        reads: 0,
        writes: 0,
        keysMax: null as number | null,
        hitPctSum: 0,
        hitPctCount: 0,
        p50Sum: 0,
        p50Count: 0,
        p99Max: 0,
        p99Has: false,
      },
    ]),
  );
  for (const s of vmCacheOps) {
    for (const [tsMs, val] of s.values) {
      const pt = cacheBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) pt.throughput += Math.round(val);
    }
  }
  for (const s of vmCacheHits) {
    for (const [tsMs, val] of s.values) {
      const pt = cacheBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) pt.hits += Math.round(val);
    }
  }
  for (const s of vmCacheMisses) {
    for (const [tsMs, val] of s.values) {
      const pt = cacheBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) pt.misses += Math.round(val);
    }
  }
  for (const s of vmCacheReads) {
    for (const [tsMs, val] of s.values) {
      const pt = cacheBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) pt.reads += Math.round(val);
    }
  }
  for (const s of vmCacheWrites) {
    for (const [tsMs, val] of s.values) {
      const pt = cacheBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) pt.writes += Math.round(val);
    }
  }
  for (const s of vmCacheKeys) {
    for (const [tsMs, val] of s.values) {
      const pt = cacheBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) pt.keysMax = Math.max(pt.keysMax ?? 0, Math.round(val));
    }
  }
  for (const s of vmCacheHit) {
    for (const [tsMs, val] of s.values) {
      const pt = cacheBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) {
        pt.hitPctSum += val;
        pt.hitPctCount++;
      }
    }
  }
  for (const s of vmCacheP50) {
    for (const [tsMs, val] of s.values) {
      const pt = cacheBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) {
        pt.p50Sum += val;
        pt.p50Count++;
      }
    }
  }
  for (const s of vmCacheP99) {
    for (const [tsMs, val] of s.values) {
      const pt = cacheBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) {
        pt.p99Max = Math.max(pt.p99Max, val);
        pt.p99Has = true;
      }
    }
  }

  const cacheServices = svcRows
    .filter((s) => s.kind === "cache" || CACHE_PROVIDERS.includes(s.provider as ProviderId))
    .map((s) => {
      const meta = (s.metadata ?? {}) as Record<string, unknown>;
      const ct =
        meta.cacheTelemetry && typeof meta.cacheTelemetry === "object"
          ? (meta.cacheTelemetry as Record<string, unknown>)
          : {};
      const topCommands: CacheCommandCount[] = Array.isArray(ct.topCommands)
        ? ct.topCommands
            .map((entry) => {
              const obj = entry as Record<string, unknown>;
              return {
                command: typeof obj.command === "string" ? obj.command : "",
                count: typeof obj.count === "number" ? obj.count : 0,
              };
            })
            .filter((entry) => entry.command && entry.count > 0)
            .slice(0, 12)
        : [];
      const slowCommands: CacheSlowCommand[] = Array.isArray(ct.slowCommands)
        ? ct.slowCommands
            .map((entry) => {
              const obj = entry as Record<string, unknown>;
              return {
                command: typeof obj.command === "string" ? obj.command : "",
                count: typeof obj.count === "number" ? obj.count : 0,
                maxMs: typeof obj.maxMs === "number" ? obj.maxMs : 0,
              };
            })
            .filter((entry) => entry.command && entry.count > 0)
            .slice(0, 10)
        : [];
      const luaScripts: CacheLuaScript[] = Array.isArray(ct.luaScripts)
        ? ct.luaScripts
            .map((entry) => {
              const obj = entry as Record<string, unknown>;
              return {
                name: typeof obj.name === "string" ? obj.name : "script",
                count: typeof obj.count === "number" ? obj.count : 0,
                failures: typeof obj.failures === "number" ? obj.failures : 0,
                timeouts: typeof obj.timeouts === "number" ? obj.timeouts : 0,
                avgDurationMs: typeof obj.avgDurationMs === "number" ? obj.avgDurationMs : 0,
              };
            })
            .filter((entry) => entry.count > 0)
            .slice(0, 8)
        : [];
      return {
        serviceId: s.id,
        serviceName: s.name,
        provider: s.provider as ProviderId,
        status: s.status,
        statusCode: strOrNull(meta.healthCode),
        statusReason: strOrNull(meta.healthReason),
        hitRatioPct: cacheHitLatest.has(s.id) ? Number(cacheHitLatest.get(s.id)!.toFixed(1)) : null,
        throughputOps: cacheOpsLatest.has(s.id)
          ? Math.round(cacheOpsLatest.get(s.id)!)
          : numOrNull(ct.dailyCommands),
        opsPerSec: cacheOpsPerSecLatest.has(s.id)
          ? Number(cacheOpsPerSecLatest.get(s.id)!.toFixed(2))
          : numOrNull(ct.opsPerSec),
        latencyP50Ms: cacheP50Latest.has(s.id) ? Number(cacheP50Latest.get(s.id)!.toFixed(2)) : null,
        latencyP99Ms: cacheP99Latest.has(s.id) ? Number(cacheP99Latest.get(s.id)!.toFixed(2)) : null,
        latencyMeanMs: numOrNull(ct.latencyMeanMs),
        latencyP90Ms: numOrNull(ct.latencyP90Ms),
        readLatencyP50Ms: numOrNull(ct.readLatencyP50Ms),
        readLatencyP99Ms: numOrNull(ct.readLatencyP99Ms),
        writeLatencyP50Ms: numOrNull(ct.writeLatencyP50Ms),
        writeLatencyP99Ms: numOrNull(ct.writeLatencyP99Ms),
        memoryBytes: cacheMemLatest.get(s.id) ?? numOrNull(meta.currentStorage),
        maxMemoryBytes: cacheLimitLatest.get(s.id) ?? numOrNull(meta.maxDataSize),
        monthlyRequests: numOrNull(ct.monthlyRequests),
        monthlyBudgetUsd: numOrNull(meta.budget),
        monthlyBillingUsd: numOrNull(meta.monthlyBilling),
        readOps: cacheReadsLatest.has(s.id)
          ? Math.round(cacheReadsLatest.get(s.id)!)
          : numOrNull(ct.dailyReadCommands),
        writeOps: cacheWritesLatest.has(s.id)
          ? Math.round(cacheWritesLatest.get(s.id)!)
          : numOrNull(ct.dailyWriteCommands),
        dailyCommands: numOrNull(ct.dailyCommands),
        dailyReadCommands: numOrNull(ct.dailyReadCommands),
        dailyWriteCommands: numOrNull(ct.dailyWriteCommands),
        dailyBandwidthBytes: numOrNull(ct.dailyBandwidthBytes),
        monthlyBandwidthBytes: numOrNull(ct.monthlyBandwidthBytes),
        monthlyScriptRequests: numOrNull(ct.monthlyScriptRequests),
        activeConnections: cacheConnLatest.has(s.id) ? Math.round(cacheConnLatest.get(s.id)!) : null,
        restConnections: numOrNull(ct.restConnections),
        keysTotal: cacheKeysLatest.has(s.id) ? Math.round(cacheKeysLatest.get(s.id)!) : null,
        maxCommandsPerSec: numOrNull(meta.maxCommandsPerSec),
        requestLimit: numOrNull(meta.requestLimit),
        dailyBandwidthLimitBytes: numOrNull(meta.dailyBandwidthLimitBytes),
        resourceSize: strOrNull(meta.resourceSize),
        replicas: typeof meta.replicas === "number" ? meta.replicas : null,
        tlsEnabled: typeof meta.tlsEnabled === "boolean" ? meta.tlsEnabled : null,
        evictionEnabled: typeof meta.eviction === "boolean" ? meta.eviction : null,
        topCommands,
        slowCommands,
        luaScripts,
      };
    });

  // Jobs, Traffic, Errors, Uptime, Email series from VictoriaMetrics
  const trafficBuckets = new Map(
    buckets.map((b) => [b.key, { bucket: b.key, label: b.label, pageviews: 0, visitors: 0, sessions: 0 }]),
  );
  let totalPageviews = 0;
  let totalVisitors = 0;
  let hasTrafficData = false;
  for (const s of vmTrafficPv) {
    hasTrafficData = true;
    for (const [tsMs, val] of s.values) {
      totalPageviews += Math.round(val);
      const pt = trafficBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) pt.pageviews += Math.round(val);
    }
  }
  for (const s of vmTrafficVis) {
    hasTrafficData = true;
    for (const [tsMs, val] of s.values) {
      totalVisitors += Math.round(val);
      const pt = trafficBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) pt.visitors += Math.round(val);
    }
  }
  for (const s of vmTrafficSes) {
    for (const [tsMs, val] of s.values) {
      const pt = trafficBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) pt.sessions += Math.round(val);
    }
  }

  const errorBuckets = new Map(
    buckets.map((b) => [b.key, { bucket: b.key, label: b.label, errors: 0, uptimeSum: 0, uptimeCount: 0 }]),
  );
  let totalErrors = 0;
  let totalUnresolvedIssues = 0;
  let hasErrorData = false;
  let uptimeSum = 0;
  let uptimeSamples = 0;
  for (const s of vmErrorsCnt) {
    hasErrorData = true;
    for (const [tsMs, val] of s.values) {
      totalErrors += Math.round(val);
      const pt = errorBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) pt.errors += Math.round(val);
    }
  }
  for (const s of vmErrorsUnres) {
    const last = s.values[s.values.length - 1];
    if (last) totalUnresolvedIssues += Math.round(last[1]);
  }
  for (const s of vmUptime) {
    for (const [tsMs, val] of s.values) {
      uptimeSum += val;
      uptimeSamples++;
      const pt = errorBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) {
        pt.uptimeSum += val;
        pt.uptimeCount++;
      }
    }
  }

  const emailBuckets = new Map(
    buckets.map((b) => [b.key, { bucket: b.key, label: b.label, delivered: 0, bounced: 0 }]),
  );
  let totalDelivered = 0;
  let totalBounced = 0;
  let hasEmailData = false;
  for (const s of vmEmailDel) {
    hasEmailData = true;
    for (const [tsMs, val] of s.values) {
      totalDelivered += Math.round(val);
      const pt = emailBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) pt.delivered += Math.round(val);
    }
  }
  for (const s of vmEmailBnc) {
    hasEmailData = true;
    for (const [tsMs, val] of s.values) {
      totalBounced += Math.round(val);
      const pt = emailBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) pt.bounced += Math.round(val);
    }
  }

  const jobBuckets = new Map(
    buckets.map((b) => [b.key, { bucket: b.key, label: b.label, completed: 0, failed: 0, retried: 0 }]),
  );
  let jobsCompletedTotal = 0;
  let jobsFailedTotal = 0;
  let jobsRetriedTotal = 0;
  const jobP95Values: number[] = [];
  let hasJobsData = false;

  for (const s of vmJobsComp) {
    hasJobsData = true;
    for (const [tsMs, val] of s.values) {
      jobsCompletedTotal += Math.round(val);
      const pt = jobBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) pt.completed += Math.round(val);
    }
  }
  for (const s of vmJobsFail) {
    hasJobsData = true;
    for (const [tsMs, val] of s.values) {
      jobsFailedTotal += Math.round(val);
      const pt = jobBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) pt.failed += Math.round(val);
    }
  }
  for (const s of vmJobsRetry) {
    for (const [tsMs, val] of s.values) {
      jobsRetriedTotal += Math.round(val);
      const pt = jobBuckets.get(bucketKeyForDate(new Date(tsMs), stepSec));
      if (pt) pt.retried += Math.round(val);
    }
  }
  for (const s of vmJobsP95) {
    for (const [, val] of s.values) jobP95Values.push(val);
  }

  type JobFnAcc = { name: string; provider: ProviderId; runs: number; failed: number; retried: number; durations: number[] };
  const jobFnMap = new Map<string, JobFnAcc>();
  for (const dep of depRows) {
    if (dep.provider !== "inngest" && dep.provider !== "trigger_dev") continue;
    hasJobsData = true;
    const fnName = (dep.commitMessage ?? "job").replace(/^Run\s+/i, "").trim() || "job";
    const key = `${dep.provider}:${fnName}`;
    let cur = jobFnMap.get(key);
    if (!cur) {
      cur = { name: fnName, provider: dep.provider as ProviderId, runs: 0, failed: 0, retried: 0, durations: [] };
      jobFnMap.set(key, cur);
    }
    cur.runs++;
    if (dep.status === "error") cur.failed++;
    else if (dep.status === "building" || dep.status === "queued") cur.retried++;
    const dur =
      typeof dep.durationMs === "number" && dep.durationMs > 0
        ? dep.durationMs
        : dep.finishedAt
          ? Math.max(0, dep.finishedAt.getTime() - dep.startedAt.getTime())
          : null;
    if (dur !== null) cur.durations.push(dur);

    if (jobsCompletedTotal + jobsFailedTotal + jobsRetriedTotal === 0) {
      const jb = jobBuckets.get(bucketKeyForDate(dep.startedAt, stepSec));
      if (jb) {
        if (dep.status === "ready") jb.completed++;
        else if (dep.status === "error") jb.failed++;
        else if (dep.status === "building" || dep.status === "queued") jb.retried++;
      }
    }
  }

  const jobFunctionsRaw = Array.from(jobFnMap.values()).map((f) => {
    f.durations.sort((a, b) => a - b);
    const p95 =
      f.durations.length > 0
        ? Math.round(
            f.durations[Math.min(f.durations.length - 1, Math.ceil(0.95 * f.durations.length) - 1)]!,
          )
        : null;
    return {
      name: f.name,
      provider: f.provider,
      runs: f.runs,
      failed: f.failed,
      retried: f.retried,
      failureRatePct: f.runs > 0 ? Number(((f.failed / f.runs) * 100).toFixed(1)) : 0,
      p95DurationMs: p95,
      appName: null as string | null,
      trigger: null as string | null,
      paused: false,
    };
  });

  // Merge registered job functions & account usage persisted from Inngest /v2/functions & /v2/account/usage
  let jobsQueuedTotal = 0;
  let jobsRunningTotal = 0;
  let jobsRunsPerMin: number | null = null;
  let jobsAccountUsage: JobsAccountUsage | null = null;
  const fnByName = new Map(jobFunctionsRaw.map((f) => [f.name.toLowerCase(), f]));

  for (const s of svcRows) {
    if (s.provider !== "inngest" && s.provider !== "trigger_dev" && s.kind !== "queue" && s.kind !== "worker") {
      continue;
    }
    const meta = (s.metadata ?? {}) as Record<string, unknown>;
    const jt =
      meta.jobsTelemetry && typeof meta.jobsTelemetry === "object"
        ? (meta.jobsTelemetry as Record<string, unknown>)
        : null;
    if (!jt) continue;
    if (typeof jt.queuedRuns === "number") jobsQueuedTotal += Math.round(jt.queuedRuns);
    if (typeof jt.runningRuns === "number") jobsRunningTotal += Math.round(jt.runningRuns);
    if (typeof jt.runsPerMin === "number") {
      jobsRunsPerMin = Number(((jobsRunsPerMin ?? 0) + jt.runsPerMin).toFixed(2));
    }
    if (!jobsAccountUsage && jt.accountUsage && typeof jt.accountUsage === "object") {
      const au = jt.accountUsage as Record<string, unknown>;
      if (typeof au.monthlyExecutions === "number") {
        jobsAccountUsage = {
          monthlyExecutions: Math.round(au.monthlyExecutions),
          monthlyLimit: typeof au.monthlyLimit === "number" ? Math.round(au.monthlyLimit) : null,
          seatsUsed: typeof au.seatsUsed === "number" ? Math.round(au.seatsUsed) : null,
          seatLimit: typeof au.seatLimit === "number" ? Math.round(au.seatLimit) : null,
        };
      }
    }
    if (Array.isArray(jt.registeredFunctions)) {
      for (const entry of jt.registeredFunctions) {
        const obj = entry as Record<string, unknown>;
        const name = typeof obj.name === "string" ? obj.name.trim() : "";
        if (!name) continue;
        const existing = fnByName.get(name.toLowerCase());
        const appName = typeof obj.appName === "string" ? obj.appName : s.name;
        const trigger = typeof obj.trigger === "string" ? obj.trigger : null;
        const paused = Boolean(obj.paused);
        if (existing) {
          existing.appName = existing.appName ?? appName;
          existing.trigger = existing.trigger ?? trigger;
          existing.paused = existing.paused || paused;
        } else {
          const added = {
            name,
            provider: s.provider as ProviderId,
            runs: 0,
            failed: 0,
            retried: 0,
            failureRatePct: 0,
            p95DurationMs: null,
            appName,
            trigger,
            paused,
          };
          jobFunctionsRaw.push(added);
          fnByName.set(name.toLowerCase(), added);
        }
      }
    }
  }

  const jobFunctions = jobFunctionsRaw
    .sort((a, b) => b.failed - a.failed || b.runs - a.runs || a.name.localeCompare(b.name))
    .slice(0, 40);

  const effectiveJobTotal =
    jobsCompletedTotal + jobsFailedTotal + jobsRetriedTotal > 0
      ? jobsCompletedTotal + jobsFailedTotal + jobsRetriedTotal
      : jobFunctions.reduce((s, f) => s + f.runs, 0);
  const effectiveJobFailed =
    jobsCompletedTotal + jobsFailedTotal + jobsRetriedTotal > 0
      ? jobsFailedTotal
      : jobFunctions.reduce((s, f) => s + f.failed, 0);
  const effectiveJobRetried =
    jobsCompletedTotal + jobsFailedTotal + jobsRetriedTotal > 0
      ? jobsRetriedTotal
      : jobFunctions.reduce((s, f) => s + f.retried, 0);
  if (jobsRunsPerMin === null && effectiveJobTotal > 0) {
    jobsRunsPerMin = Number(
      (effectiveJobTotal / Math.max(1, (untilMs - since.getTime()) / 60_000)).toFixed(2),
    );
  }

  // Spend snapshots
  const latestSpendByKey = new Map<string, typeof spendRows[number]>();
  for (const sp of spendRows) {
    const k = `${sp.provider}:${sp.projectId ?? "org"}`;
    if (!latestSpendByKey.has(k)) latestSpendByKey.set(k, sp);
  }
  const spendByProviderMap = new Map<ProviderId, { amountCents: number; currency: string }>();
  let totalSpendCents = 0;
  let hasSpendData = false;
  for (const sp of latestSpendByKey.values()) {
    hasSpendData = true;
    totalSpendCents += sp.amountCents;
    const prov = sp.provider as ProviderId;
    const cur = spendByProviderMap.get(prov) ?? { amountCents: 0, currency: sp.currency };
    cur.amountCents += sp.amountCents;
    spendByProviderMap.set(prov, cur);
  }

  // Build deterministic Risk Radar
  const riskRadar: RiskRadarItem[] = [];
  for (const inc of openIncRows.slice(0, 5)) {
    const svc = inc.serviceId ? svcById.get(inc.serviceId) : null;
    const proj = inc.projectId ? projectById.get(inc.projectId) : null;
    const meta = (inc.metadata ?? {}) as Record<string, unknown>;
    riskRadar.push({
      id: `inc:${inc.id}`,
      severity: inc.severity === "critical" ? "critical" : "warning",
      category: inc.source === "telemetry_spike" ? "api" : "incident",
      projectId: inc.projectId,
      projectName: proj?.name ?? null,
      serviceId: inc.serviceId,
      serviceName: svc?.name ?? null,
      title: inc.title,
      detail: inc.summary || "Open production anomaly detected by Stepfield telemetry.",
      metricBadge: strOrNull(meta.badge) ?? (inc.severity === "critical" ? "Critical" : "Open"),
    });
  }
  for (const db of dbServices) {
    const svc = svcById.get(db.serviceId);
    const proj = svc?.projectId ? projectById.get(svc.projectId) : null;
    if (db.quotaPct !== null && db.quotaPct >= 75) {
      riskRadar.push({
        id: `db-quota:${db.serviceId}`,
        severity: db.quotaPct >= 95 || db.status === "down" ? "critical" : "warning",
        category: "quota",
        projectId: svc?.projectId ?? null,
        projectName: proj?.name ?? null,
        serviceId: db.serviceId,
        serviceName: db.serviceName,
        title: `${db.serviceName} approaching quota limit`,
        detail:
          db.projectedDaysToLimit !== null && db.projectedDaysToLimit > 0
            ? `Currently at ${db.quotaPct}% utilization — projected to exhaust in ~${db.projectedDaysToLimit} days.`
            : `Database utilization reached ${db.quotaPct}% of active plan quota.`,
        metricBadge:
          db.projectedDaysToLimit !== null && db.projectedDaysToLimit > 0
            ? `${db.quotaPct}% · ~${db.projectedDaysToLimit}d left`
            : `${db.quotaPct}% used`,
      });
    }
  }
  const LONG_LIVED_ROUTE_RE =
    /(?:^|\/)(?:inngest|stream|sse|events|ws|websocket|mcp)(?:$|\/)/i;
  for (const ep of endpoints) {
    if (ep.isRegressed) {
      if (LONG_LIVED_ROUTE_RE.test(ep.routePattern) && ep.count5xx < 3) continue;
      const svc = svcById.get(ep.serviceId);
      const proj = svc?.projectId ? projectById.get(svc.projectId) : null;
      riskRadar.push({
        id: `ep-reg:${ep.serviceId}:${ep.method}:${ep.routePattern}`,
        severity: (ep.p95Ms ?? 0) >= 2000 || ep.errorRatePct >= 10 ? "critical" : "warning",
        category: "api",
        projectId: svc?.projectId ?? null,
        projectName: proj?.name ?? null,
        serviceId: ep.serviceId,
        serviceName: ep.serviceName,
        title: `Latency or error spike on ${ep.method} ${ep.routePattern}`,
        detail:
          ep.p95DeltaPct !== null && ep.p95DeltaPct > 0
            ? `p95 reached ${ep.p95Ms}ms (+${ep.p95DeltaPct}% vs 24h baseline) across ${ep.requestCount} calls.`
            : `p95 ${ep.p95Ms ?? "—"}ms · ${ep.errorRatePct}% error rate across ${ep.requestCount} calls.`,
        metricBadge: ep.p95Ms !== null ? `p95 ${Math.round(ep.p95Ms)}ms` : `${ep.errorRatePct}% err`,
      });
      break;
    }
  }
  for (const probe of syntheticProbeList) {
    const svc = svcById.get(probe.serviceId);
    const proj = svc?.projectId ? projectById.get(svc.projectId) : null;
    if (!probe.ok) {
      riskRadar.push({
        id: `probe-down:${probe.serviceId}`,
        severity: "critical",
        category: "api",
        projectId: svc?.projectId ?? null,
        projectName: proj?.name ?? null,
        serviceId: probe.serviceId,
        serviceName: probe.serviceName,
        title: `${probe.serviceName} failed live edge probe`,
        detail: `Synthetic check returned ${probe.statusCode ? `HTTP ${probe.statusCode}` : "unreachable"} on ${probe.url}.`,
        metricBadge: probe.statusCode ? `HTTP ${probe.statusCode}` : "Down",
      });
    } else if (probe.sslDaysRemaining !== null && probe.sslDaysRemaining <= 21) {
      riskRadar.push({
        id: `ssl-exp:${probe.serviceId}`,
        severity: probe.sslDaysRemaining <= 7 ? "critical" : "warning",
        category: "ssl",
        projectId: svc?.projectId ?? null,
        projectName: proj?.name ?? null,
        serviceId: probe.serviceId,
        serviceName: probe.serviceName,
        title: `TLS certificate expiring soon on ${probe.serviceName}`,
        detail: `Certificate on ${probe.url} expires in ${probe.sslDaysRemaining} day${probe.sslDaysRemaining === 1 ? "" : "s"}.`,
        metricBadge: `${probe.sslDaysRemaining}d SSL`,
      });
    }
  }

  const severityRank = { critical: 0, warning: 1, info: 2 };
  riskRadar.sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);

  const onlineServices = svcRows.filter((s) => s.status === "healthy").length;
  const httpErrCount = http4xx + http5xx;
  const httpAvgP50 =
    httpP50Values.length > 0
      ? Number((httpP50Values.reduce((a, b) => a + b, 0) / httpP50Values.length).toFixed(1))
      : syntheticAvgTtfbMs;
  const httpPeakP95 =
    httpP95Values.length > 0 ? Number(Math.max(...httpP95Values).toFixed(1)) : syntheticAvgTtfbMs;
  const httpPeakP99 =
    httpP99Values.length > 0 ? Number(Math.max(...httpP99Values).toFixed(1)) : null;
  const hasHttpData =
    httpTotalReq > 0 || endpoints.length > 0 || httpP95Values.length > 0 || probesInRange.length > 0;

  const stackProfile = classifyStackProfile(
    svcRows,
    hasHttpData,
    hasComputeData,
    hasTrafficData || connectedTraffic.length > 0,
    hasErrorData || connectedErrors.length > 0,
    hasEmailData || connectedEmail.length > 0,
    hasSpendData || connectedSpend.length > 0,
  );

  // Per-project breakdown for All-Projects Dashboard
  const projectBreakdown: AnalyticsSummary["projectBreakdown"] = [];
  if (!projectId) {
    for (const proj of activeProjects) {
      const pSvcIds = projectToServiceIds.get(proj.id) ?? new Set<string>();
      const pSvcs = svcRows.filter((s) => pSvcIds.has(s.id));
      const pDeps = depRows.filter(
        (d) =>
          (d.projectId === proj.id || (d.serviceId && pSvcIds.has(d.serviceId))) &&
          d.provider !== "inngest" &&
          d.provider !== "trigger_dev",
      );
      const pIncs = openIncRows.filter(
        (i) => i.projectId === proj.id || (i.serviceId && pSvcIds.has(i.serviceId)),
      );
      const pSpend = Array.from(latestSpendByKey.values()).filter((s) => s.projectId === proj.id);
      const pProbes = probesInRange.filter(
        (p) => p.projectId === proj.id || pSvcIds.has(p.serviceId),
      );
      const pEndpoints = endpoints.filter((e) => pSvcIds.has(e.serviceId));

      const pReady = pDeps.filter((d) => d.status === "ready").length;
      const pTerm = pDeps.filter((d) => d.status === "ready" || d.status === "error").length;
      const pReqTotal = pEndpoints.reduce((s, r) => s + r.requestCount, 0);
      const pHttpErrs = pEndpoints.reduce((s, r) => s + r.count4xx + r.count5xx, 0);
      const pUserFacingEndpoints = pEndpoints.filter(
        (e) => !LONG_LIVED_ROUTE_RE.test(e.routePattern),
      );
      const pLatVals = [
        ...pUserFacingEndpoints
          .map((e) => e.p95Ms)
          .filter((v): v is number => typeof v === "number" && v > 0),
        ...pProbes.map((p) => p.ttfbMs).filter((v): v is number => typeof v === "number" && v > 0),
      ];
      const pSyntheticUptime =
        pProbes.length > 0
          ? Number(((pProbes.filter((p) => p.ok).length / pProbes.length) * 100).toFixed(2))
          : null;
      const pDbQuotas = dbServices
        .filter((d) => pSvcIds.has(d.serviceId) && d.quotaPct !== null)
        .map((d) => d.quotaPct!);
      const pProfile = classifyStackProfile(pSvcs, pReqTotal > 0, false, false, false, false, false);

      projectBreakdown.push({
        projectId: proj.id,
        name: proj.name,
        slug: proj.slug,
        environment: proj.environment,
        repoFullName: proj.repoFullName,
        providers: Array.from(new Set(pSvcs.map((s) => s.provider as ProviderId))),
        archetypeLabel: pProfile.archetypeLabel,
        totalServices: pSvcs.length,
        onlineServices: pSvcs.filter((s) => s.status === "healthy").length,
        deploymentsCount: pDeps.length,
        deploySuccessRate: pTerm > 0 ? Math.round((pReady / pTerm) * 100) : null,
        latestDeploymentStatus: pDeps[0]?.status ?? null,
        latestDeploymentAt: pDeps[0]?.startedAt.toISOString() ?? null,
        openIncidents: pIncs.length,
        pageviews: null,
        errorEvents: null,
        uptimePct: pSyntheticUptime,
        spendCents: pSpend.length > 0 ? pSpend.reduce((s, r) => s + r.amountCents, 0) : null,
        requests: pReqTotal > 0 ? pReqTotal : null,
        p95Ms: pLatVals.length > 0 ? Math.round(Math.max(...pLatVals)) : null,
        errorRatePct: pReqTotal > 0 ? Number(((pHttpErrs / pReqTotal) * 100).toFixed(1)) : null,
        quotaRiskPct: pDbQuotas.length > 0 ? Math.max(...pDbQuotas) : null,
      });
    }
  }

  const effectiveUptimePct =
    uptimeSamples > 0 ? Number((uptimeSum / uptimeSamples).toFixed(2)) : syntheticAvailabilityPct;

  // Actionable provider telemetry notices (e.g. Cloudflare Access blocking Coolify /api/v1/*)
  const scopedProviderSet = projectId
    ? new Set(svcRows.map((s) => s.provider))
    : null;
  const candidateNoticeConns = activeConns.filter(
    (conn) => !scopedProviderSet || scopedProviderSet.has(conn.provider),
  );
  const rawNotices = await Promise.all(
    candidateNoticeConns.map(async (conn) => {
      const raw = await api.redis
        .get(`telemetry:provider-error:${conn.id}`)
        .catch(() => null);
      if (!raw) return null;
      try {
        const parsed = JSON.parse(raw) as { message?: string; detectedAt?: string };
        const msg = typeof parsed.message === "string" ? parsed.message.trim() : "";
        if (!msg) return null;
        return {
          provider: conn.provider as ProviderId,
          displayName: conn.displayName || conn.provider,
          message: msg,
          detectedAt: typeof parsed.detectedAt === "string" ? parsed.detectedAt : null,
        };
      } catch {
        return null;
      }
    }),
  );
  const providerNotices = rawNotices.filter((n): n is NonNullable<typeof n> => n !== null);

  // 7x24 UTC activity matrix (Mon=0..Sun=6, Hour=0..23) built from HTTP buckets, probes, or deploys
  const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
  const matrixCounts = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  let activitySource: "http" | "probes" | "deploys" = "probes";
  let activityTotal = 0;

  if (chHttpBuckets.length > 0 && range === "24h") {
    activitySource = "http";
    for (const b of chHttpBuckets) {
      const dt = new Date(b.bucketMs);
      if (Number.isNaN(dt.getTime())) continue;
      const d = (dt.getUTCDay() + 6) % 7;
      const h = dt.getUTCHours();
      const cnt = Math.max(0, Math.round(b.requests));
      matrixCounts[d]![h] = (matrixCounts[d]![h] ?? 0) + cnt;
      activityTotal += cnt;
    }
  }
  if (activityTotal === 0 && probeRows.length > 0) {
    activitySource = "probes";
    for (const p of probeRows) {
      const d = (p.checkedAt.getUTCDay() + 6) % 7;
      const h = p.checkedAt.getUTCHours();
      matrixCounts[d]![h] = (matrixCounts[d]![h] ?? 0) + 1;
      activityTotal += 1;
    }
  }
  if (activityTotal === 0 && depRows.length > 0) {
    activitySource = "deploys";
    for (const dep of depRows) {
      const d = (dep.startedAt.getUTCDay() + 6) % 7;
      const h = dep.startedAt.getUTCHours();
      matrixCounts[d]![h] = (matrixCounts[d]![h] ?? 0) + 1;
      activityTotal += 1;
    }
  }

  let maxCellCount = 0;
  let busiestDay = -1;
  let busiestHour = -1;
  for (let d = 0; d < 7; d++) {
    for (let h = 0; h < 24; h++) {
      const v = matrixCounts[d]![h] ?? 0;
      if (v > maxCellCount) {
        maxCellCount = v;
        busiestDay = d;
        busiestHour = h;
      }
    }
  }
  const activityCells: Array<{
    day: number;
    hour: number;
    count: number;
    level: 0 | 1 | 2 | 3 | 4;
  }> = [];
  for (let d = 0; d < 7; d++) {
    for (let h = 0; h < 24; h++) {
      const count = matrixCounts[d]![h] ?? 0;
      let level: 0 | 1 | 2 | 3 | 4 = 0;
      if (count > 0 && maxCellCount > 0) {
        const ratio = count / maxCellCount;
        level = ratio >= 0.75 ? 4 : ratio >= 0.45 ? 3 : ratio >= 0.2 ? 2 : 1;
      }
      activityCells.push({ day: d, hour: h, count, level });
    }
  }
  const busiestLabel =
    busiestDay >= 0 && busiestHour >= 0 && maxCellCount > 0
      ? `${DAY_NAMES[busiestDay]}, ${String(busiestHour).padStart(2, "0")}:00`
      : null;

  // Daily p50 / p95 latency bars (last 7 days from HTTP metrics, falling back to edge synthetic TTFB)
  const dailyLatency: Array<{
    label: string;
    p50Ms: number | null;
    p95Ms: number | null;
    isPeak: boolean;
  }> = [];
  const sevenDayAnchor = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  const probesByDay = new Map<string, number[]>();
  for (const p of probeRows) {
    if (typeof p.ttfbMs !== "number" || p.ttfbMs <= 0) continue;
    const dk = p.checkedAt.toISOString().slice(0, 10);
    const list = probesByDay.get(dk) ?? [];
    list.push(p.ttfbMs);
    probesByDay.set(dk, list);
  }
  const percentile = (sorted: number[], p: number): number => {
    if (sorted.length === 0) return 0;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return Math.round(sorted[idx]!);
  };
  for (let i = 6; i >= 0; i--) {
    const dt = new Date(sevenDayAnchor.getTime() - i * 86_400_000);
    const dk = dt.toISOString().slice(0, 10);
    const dayLabel = DAY_NAMES[(dt.getUTCDay() + 6) % 7]!;
    const hb = httpBuckets.get(dk);
    if (hb && (hb.p50Count > 0 || hb.p95Has)) {
      const p50 = hb.p50Count > 0 ? Math.round(hb.p50Sum / hb.p50Count) : null;
      const p95 = hb.p95Has ? Math.round(hb.p95Max) : p50;
      dailyLatency.push({ label: dayLabel, p50Ms: p50, p95Ms: p95, isPeak: false });
    } else {
      const samples = (probesByDay.get(dk) ?? []).slice().sort((a, b) => a - b);
      if (samples.length > 0) {
        dailyLatency.push({
          label: dayLabel,
          p50Ms: percentile(samples, 50),
          p95Ms: percentile(samples, 95),
          isPeak: false,
        });
      } else {
        dailyLatency.push({ label: dayLabel, p50Ms: null, p95Ms: null, isPeak: false });
      }
    }
  }
  let peakLatencyIdx = -1;
  let peakLatencyVal = -1;
  dailyLatency.forEach((row, idx) => {
    const val = row.p95Ms ?? row.p50Ms ?? -1;
    if (val > peakLatencyVal) {
      peakLatencyVal = val;
      peakLatencyIdx = idx;
    }
  });
  if (peakLatencyIdx >= 0 && peakLatencyVal > 0) {
    dailyLatency[peakLatencyIdx]!.isPeak = true;
  }

  return {
    scope: projectId ? "project" : "organization",
    organizationId,
    projectId,
    range,
    granularity,
    windowStart: since.toISOString(),
    windowEnd: until.toISOString(),
    dataCoverage: {
      earliestDataAt: earliestMs !== null ? new Date(earliestMs).toISOString() : null,
      dataSpanHours,
      recommendedRange: recommended.range,
      recommendedGranularity: recommended.granularity,
      isAutoSelected,
    },
    generatedAt: now.toISOString(),
    stackProfile,
    dora,
    kpis: {
      totalProjects: activeProjects.length,
      totalDeployments: nonJobDeployCount,
      deploySuccessRate: terminalCount > 0 ? Math.round((readyCount / terminalCount) * 100) : null,
      avgBuildSeconds: dora.avgBuildSeconds,
      onlineServices,
      totalServices: svcRows.length,
      openIncidents: openIncRows.length,
      pageviews: hasTrafficData ? totalPageviews : null,
      uniqueVisitors: hasTrafficData ? totalVisitors : null,
      errorEvents: hasErrorData ? totalErrors : null,
      unresolvedIssues: hasErrorData ? totalUnresolvedIssues : null,
      uptimePct: effectiveUptimePct,
      emailsDelivered: hasEmailData ? totalDelivered : null,
      emailBounceRate:
        hasEmailData && totalDelivered + totalBounced > 0
          ? Number(((totalBounced / (totalDelivered + totalBounced)) * 100).toFixed(2))
          : null,
      totalSpendCents: hasSpendData ? totalSpendCents : null,
    },
    connectedSignals: {
      deployments: true,
      traffic: connectedTraffic,
      errors: connectedErrors,
      uptime: connectedUptime,
      email: connectedEmail,
      spend: connectedSpend,
      http: Array.from(httpSources),
      database: connectedDatabase,
      cache: connectedCache,
      jobs: connectedJobs,
      compute: connectedCompute,
    },
    series: {
      deployments: Array.from(depBuckets.values()),
      traffic: Array.from(trafficBuckets.values()),
      errors: Array.from(errorBuckets.values()).map((pt) => ({
        bucket: pt.bucket,
        label: pt.label,
        errors: pt.errors,
        uptimePct: pt.uptimeCount > 0 ? Number((pt.uptimeSum / pt.uptimeCount).toFixed(2)) : null,
      })),
      email: Array.from(emailBuckets.values()),
      spendByProvider: Array.from(spendByProviderMap.entries()).map(([provider, v]) => ({
        provider,
        amountCents: v.amountCents,
        currency: v.currency,
      })),
    },
    httpApi: {
      hasData: hasHttpData,
      sources: Array.from(httpSources),
      totalRequests: httpTotalReq,
      requestsPerMin:
        httpTotalReq > 0
          ? Number((httpTotalReq / Math.max(1, (untilMs - since.getTime()) / 60_000)).toFixed(2))
          : null,
      errorRatePct:
        httpTotalReq > 0 ? Number(((httpErrCount / httpTotalReq) * 100).toFixed(2)) : null,
      count2xx: http2xx,
      count4xx: http4xx,
      count5xx: http5xx,
      p50Ms: httpAvgP50,
      p95Ms: httpPeakP95,
      p99Ms: httpPeakP99,
      cacheHitRatioPct:
        httpTotalReq > 0 && httpCachedReq > 0
          ? Number(((httpCachedReq / httpTotalReq) * 100).toFixed(1))
          : null,
      series: Array.from(httpBuckets.values()).map((pt) => ({
        bucket: pt.bucket,
        label: pt.label,
        requests: pt.requests,
        count2xx: pt.count2xx,
        count4xx: pt.count4xx,
        count5xx: pt.count5xx,
        p50Ms: pt.p50Count > 0 ? Number((pt.p50Sum / pt.p50Count).toFixed(1)) : null,
        p95Ms: pt.p95Has ? Number(pt.p95Max.toFixed(1)) : null,
        p99Ms: pt.p99Has ? Number(pt.p99Max.toFixed(1)) : null,
        deployMarkers: deployMarkersByBucket.get(pt.bucket) ?? [],
      })),
      endpoints,
    },
    synthetic: {
      hasData: probesInRange.length > 0,
      availabilityPct: syntheticAvailabilityPct,
      avgTtfbMs: syntheticAvgTtfbMs,
      lowestSslDays: sslValues.length > 0 ? Math.min(...sslValues) : null,
      probes: syntheticProbeList,
      heatmap,
    },
    database: {
      hasData: dbServices.length > 0 || vmDbComputeSec.length > 0 || vmDbConn.length > 0,
      providers: connectedDatabase,
      services: dbServices,
      series: Array.from(dbBuckets.values()).map((pt) => ({
        bucket: pt.bucket,
        label: pt.label,
        computeSeconds: Math.round(pt.computeSeconds),
        storageMb: pt.storageHas ? pt.storageMbMax : null,
        transferMb: Number(pt.transferMb.toFixed(2)),
        activeConnections: pt.connHas ? pt.connMax : null,
      })),
    },
    cache: {
      hasData: cacheServices.length > 0 || vmCacheOps.length > 0,
      providers: connectedCache,
      services: cacheServices,
      series: Array.from(cacheBuckets.values()).map((pt) => {
        const total = pt.hits + pt.misses;
        return {
          bucket: pt.bucket,
          label: pt.label,
          throughput: pt.throughput,
          hits: pt.hits,
          misses: pt.misses,
          reads: pt.reads,
          writes: pt.writes,
          keysTotal: pt.keysMax,
          hitRatioPct:
            total > 0
              ? Number(((pt.hits / total) * 100).toFixed(1))
              : pt.hitPctCount > 0
                ? Number((pt.hitPctSum / pt.hitPctCount).toFixed(1))
                : null,
          latencyP50Ms: pt.p50Count > 0 ? Number((pt.p50Sum / pt.p50Count).toFixed(2)) : null,
          latencyP99Ms: pt.p99Has ? Number(pt.p99Max.toFixed(2)) : null,
        };
      }),
    },
    jobs: {
      hasData: hasJobsData || connectedJobs.length > 0 || jobFunctions.length > 0,
      providers: connectedJobs,
      totalRuns: effectiveJobTotal,
      failedRuns: effectiveJobFailed,
      retriedRuns: effectiveJobRetried,
      queuedRuns: jobsQueuedTotal,
      runningRuns: jobsRunningTotal,
      runsPerMin: jobsRunsPerMin,
      registeredFunctionsCount: jobFunctions.length,
      accountUsage: jobsAccountUsage,
      failureRatePct:
        effectiveJobTotal > 0 ? Number(((effectiveJobFailed / effectiveJobTotal) * 100).toFixed(1)) : null,
      p95DurationMs: jobP95Values.length > 0 ? Math.round(Math.max(...jobP95Values)) : null,
      functions: jobFunctions,
      series: Array.from(jobBuckets.values()),
    },
    compute: {
      hasData: hasComputeData,
      avgCpuPct:
        cpuValues.length > 0
          ? Number((cpuValues.reduce((a, b) => a + b, 0) / cpuValues.length).toFixed(1))
          : null,
      peakCpuPct: cpuValues.length > 0 ? Number(Math.max(...cpuValues).toFixed(1)) : null,
      avgMemoryMb:
        memMbValues.length > 0
          ? Math.round(memMbValues.reduce((a, b) => a + b, 0) / memMbValues.length)
          : null,
      peakMemoryMb: memMbValues.length > 0 ? Math.round(Math.max(...memMbValues)) : null,
      avgMemoryPct:
        memPctValues.length > 0
          ? Number((memPctValues.reduce((a, b) => a + b, 0) / memPctValues.length).toFixed(1))
          : null,
      peakDiskPct: diskPctValues.length > 0 ? Number(Math.max(...diskPctValues).toFixed(1)) : null,
      series: Array.from(computeBuckets.values()).map((pt) => ({
        bucket: pt.bucket,
        label: pt.label,
        cpuPct: pt.cpuCount > 0 ? Number((pt.cpuSum / pt.cpuCount).toFixed(1)) : null,
        memoryMb: pt.memMbCount > 0 ? Math.round(pt.memMbSum / pt.memMbCount) : null,
        memoryPct: pt.memPctCount > 0 ? Number((pt.memPctSum / pt.memPctCount).toFixed(1)) : null,
        diskPct: pt.diskCount > 0 ? Number((pt.diskSum / pt.diskCount).toFixed(1)) : null,
        networkTxKbps: pt.netTxCount > 0 ? Number((pt.netTxSum / pt.netTxCount).toFixed(1)) : null,
        deployMarkers: deployMarkersByBucket.get(pt.bucket) ?? [],
        hasSpike: spikeBuckets.has(pt.bucket),
      })),
    },
    telemetryEngine: {
      metricsOnline: engineHealth.metricsOnline,
      logsOnline: engineHealth.logsOnline,
      planTier: planCtx.plan,
      logRetentionDays: entitlements.logRetentionDays,
      metricRetentionDays: entitlements.metricRetentionDays,
      pollIntervalMinutes: entitlements.telemetryPollIntervalMinutes,
    },
    activeSpikes,
    containers,
    providerNotices,
    activityHeatmap: {
      cells: activityCells,
      busiestLabel,
      totalEvents: activityTotal,
      source: activitySource,
    },
    dailyLatency,
    riskRadar: riskRadar.slice(0, 8),
    projectBreakdown,
  };
}

function formatCompactCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(Math.round(value));
}

function formatBytesMetric(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return "—";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
}

function formatLatencyMetric(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  if (ms >= 1000) return `${(ms / 1000).toFixed(ms >= 10_000 ? 0 : 1)}s`;
  return `${Math.round(ms)}ms`;
}

/**
 * Single-service telemetry detail for the Infra Board Service Inspector Drawer `Metrics` tab.
 */
export async function computeServiceMetricsDetail(
  api: ApiServices,
  organizationId: string,
  serviceId: string,
  range: AnalyticsRange,
  windowOpts?: AnalyticsWindowOptions,
): Promise<ServiceMetricsDetail | null> {
  const [[svc], planCtx, engineHealth] = await Promise.all([
    api.db
      .select()
      .from(services)
      .where(and(eq(services.organizationId, organizationId), eq(services.id, serviceId)))
      .limit(1),
    getOrgPlanContext(api.db, organizationId),
    api.telemetry.checkHealth(),
  ]);
  if (!svc) return null;

  const entitlements = planCtx.entitlements;
  const win = resolveAnalyticsWindow(
    range,
    windowOpts,
    entitlements.metricRetentionDays,
    entitlements.logRetentionDays,
  );
  const { now, since, until, logSince, granularity, stepSec, buckets } = win;
  const untilMs = until.getTime();

  const vm = engineHealth.metricsOnline ? api.telemetry.vm : null;
  const metricScope = {
    orgId: organizationId,
    serviceIds: [serviceId],
    startMs: since.getTime(),
    endMs: untilMs,
    stepSeconds: stepSec,
  };
  const [
    {
      cpuRes,
      dbCpuRes,
      memBytesRes,
      memLimitRes,
      memPctRes,
      dbMemPctRes,
      diskRes,
      netRxRes,
      netTxRes,
      loadRes,
      dbConnRes,
      dbConnMaxRes,
      dbCacheHitRes,
      dbStorageRes,
      dbDeadlocksRes,
      cacheHitRes,
      cacheOpsRes,
      cacheOpsPerSecRes,
      cacheMemRes,
      cacheMemLimitRes,
      cacheP99Res,
      cacheKeysRes,
      jobsCompletedRes,
      jobsFailedRes,
      jobsQueuedRes,
      jobsP95Res,
      edgeReqRes,
      edge5xxRes,
      edgeCachedRes,
      errEventsRes,
      errUnresolvedRes,
      uptimeRes,
      pageviewsRes,
      visitorsRes,
      emailDeliveredRes,
      emailBouncedRes,
    },
    chRoutes,
    chHttp,
    openSpikeIncs,
    probeRows,
    recentSvcDeps,
  ] = await Promise.all([
    queryMetricRanges(vm, metricScope, {
      cpuRes: "sf_compute_cpu_pct",
      dbCpuRes: "sf_db_cpu_pct",
      memBytesRes: "sf_compute_memory_bytes",
      memLimitRes: "sf_compute_memory_limit_bytes",
      memPctRes: "sf_compute_memory_pct",
      dbMemPctRes: "sf_db_memory_pct",
      diskRes: "sf_compute_disk_pct",
      netRxRes: "sf_compute_network_rx_bps",
      netTxRes: "sf_compute_network_tx_bps",
      loadRes: "sf_compute_load_1m",
      dbConnRes: "sf_db_connections_active",
      dbConnMaxRes: "sf_db_connections_max",
      dbCacheHitRes: "sf_db_cache_hit_pct",
      dbStorageRes: "sf_db_storage_bytes",
      dbDeadlocksRes: "sf_db_deadlocks",
      cacheHitRes: "sf_cache_hit_pct",
      cacheOpsRes: "sf_cache_ops",
      cacheOpsPerSecRes: "sf_cache_ops_per_sec",
      cacheMemRes: "sf_cache_memory_bytes",
      cacheMemLimitRes: "sf_cache_memory_limit_bytes",
      cacheP99Res: "sf_cache_latency_p99_ms",
      cacheKeysRes: "sf_cache_keys_total",
      jobsCompletedRes: "sf_jobs_completed",
      jobsFailedRes: "sf_jobs_failed",
      jobsQueuedRes: "sf_jobs_queued",
      jobsP95Res: "sf_jobs_p95_ms",
      edgeReqRes: "sf_http_requests",
      edge5xxRes: "sf_http_5xx",
      edgeCachedRes: "sf_http_cached_requests",
      errEventsRes: "sf_errors_count",
      errUnresolvedRes: "sf_errors_unresolved",
      uptimeRes: "sf_uptime_pct",
      pageviewsRes: "sf_traffic_pageviews",
      visitorsRes: "sf_traffic_visitors",
      emailDeliveredRes: "sf_email_delivered",
      emailBouncedRes: "sf_email_bounced",
    }),
    engineHealth.logsOnline
      ? api.telemetry.clickhouse
          .queryRouteStats({
            orgId: organizationId,
            serviceIds: [serviceId],
            since: logSince,
            until,
            baselineSince: new Date(logSince.getTime() - 24 * 3_600_000),
            limit: 12,
          })
          .catch(() => [])
      : Promise.resolve([]),
    engineHealth.logsOnline
      ? api.telemetry.clickhouse
          .queryHttpBuckets({
            orgId: organizationId,
            serviceIds: [serviceId],
            since: logSince,
            until,
            bucketSeconds: stepSec,
          })
          .catch(() => [])
      : Promise.resolve([]),
    api.db
      .select()
      .from(incidents)
      .where(
        and(
          eq(incidents.organizationId, organizationId),
          eq(incidents.serviceId, serviceId),
          eq(incidents.source, "telemetry_spike"),
          ne(incidents.status, "resolved"),
        ),
      ),
    api.db
      .select({
        statusCode: syntheticProbes.statusCode,
        ttfbMs: syntheticProbes.ttfbMs,
        sslDaysRemaining: syntheticProbes.sslDaysRemaining,
        ok: syntheticProbes.ok,
        checkedAt: syntheticProbes.checkedAt,
      })
      .from(syntheticProbes)
      .where(
        and(
          eq(syntheticProbes.organizationId, organizationId),
          eq(syntheticProbes.serviceId, serviceId),
          gte(syntheticProbes.checkedAt, since),
        ),
      )
      .orderBy(desc(syntheticProbes.checkedAt))
      .limit(24),
    api.db
      .select({
        status: deployments.status,
        commitSha: deployments.commitSha,
        branch: deployments.branch,
        startedAt: deployments.startedAt,
        externalDeploymentId: deployments.externalDeploymentId,
      })
      .from(deployments)
      .where(
        and(
          eq(deployments.organizationId, organizationId),
          eq(deployments.serviceId, serviceId),
          ne(deployments.origin, "legacy_unscoped"),
        ),
      )
      .orderBy(desc(deployments.startedAt))
      .limit(30),
  ]);

  const seriesMap = new Map(
    buckets.map((b) => [
      b.key,
      {
        bucket: b.key,
        label: b.label,
        cpuPct: null as number | null,
        memoryMb: null as number | null,
        memoryPct: null as number | null,
        diskPct: null as number | null,
        networkTxKbps: null as number | null,
        activeConnections: null as number | null,
        latencyP95Ms: null as number | null,
        requests: 0,
        errors5xx: 0,
      },
    ]),
  );

  const applyVm = (
    list: readonly VmSeriesResult[],
    assign: (pt: NonNullable<ReturnType<typeof seriesMap.get>>, val: number) => void,
  ) => {
    for (const s of list) {
      for (const [tsMs, val] of s.values) {
        const pt = seriesMap.get(bucketKeyForDate(new Date(tsMs), stepSec));
        if (pt) assign(pt, val);
      }
    }
  };

  applyVm([...cpuRes, ...dbCpuRes], (pt, v) => {
    pt.cpuPct = Number(v.toFixed(1));
  });
  applyVm(memBytesRes, (pt, v) => {
    pt.memoryMb = Math.round(v / (1024 * 1024));
  });
  applyVm([...memPctRes, ...dbMemPctRes], (pt, v) => {
    pt.memoryPct = Number(v.toFixed(1));
  });
  applyVm(diskRes, (pt, v) => {
    pt.diskPct = Number(v.toFixed(1));
  });
  applyVm(netTxRes, (pt, v) => {
    pt.networkTxKbps = Number((v / 1024).toFixed(1));
  });
  applyVm(dbConnRes, (pt, v) => {
    pt.activeConnections = Math.round(v);
  });

  for (const hb of chHttp) {
    const pt = seriesMap.get(bucketKeyForDate(new Date(hb.bucketMs), stepSec));
    if (pt) {
      pt.requests += hb.requests;
      pt.errors5xx += hb.count5xx;
      if (hb.p95Ms !== null) pt.latencyP95Ms = hb.p95Ms;
    }
  }

  const last = (list: readonly VmSeriesResult[]): number | null => {
    const vals = list[0]?.values;
    return vals && vals.length > 0 ? vals[vals.length - 1]![1] : null;
  };
  const cpuPts = [...cpuRes, ...dbCpuRes][0]?.values.map(([, v]) => Number(v.toFixed(1))) ?? [];
  const memPts = [...memPctRes, ...dbMemPctRes][0]?.values.map(([, v]) => Number(v.toFixed(1))) ?? [];
  const memBytes = last(memBytesRes);
  const memLimit = last(memLimitRes);
  const memPct =
    last(memPctRes) ??
    last(dbMemPctRes) ??
    (memBytes !== null && memLimit && memLimit > 0 ? Number(((memBytes / memLimit) * 100).toFixed(1)) : null);

  const meta = (svc.metadata ?? {}) as Record<string, unknown>;
  const spikes = buildActiveSpikesFromIncidents(openSpikeIncs, new Map([[svc.id, svc]]));

  const valsOf = (list: readonly VmSeriesResult[]): number[] =>
    list[0]?.values.map(([, v]) => Number(v.toFixed(1))).filter((v) => Number.isFinite(v)) ?? [];
  const sumOf = (list: readonly VmSeriesResult[]): number | null => {
    const pts = valsOf(list);
    return pts.length > 0 ? pts.reduce((a, b) => a + b, 0) : null;
  };

  // HTTP aggregate from ClickHouse for this service
  const httpTotalReqs = chHttp.reduce((s, b) => s + b.requests, 0);
  const httpTotal5xx = chHttp.reduce((s, b) => s + b.count5xx, 0);
  const httpP95Candidates = chHttp
    .map((b) => b.p95Ms)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const httpP95Ms =
    httpP95Candidates.length > 0
      ? Math.round(httpP95Candidates.reduce((a, b) => a + b, 0) / httpP95Candidates.length)
      : chRoutes.length > 0
        ? chRoutes.reduce<number | null>(
            (max, r) => (r.p95Ms !== null ? (max === null ? r.p95Ms : Math.max(max, r.p95Ms)) : max),
            null,
          )
        : null;
  const httpErrPct =
    httpTotalReqs > 0 ? Number(((httpTotal5xx / httpTotalReqs) * 100).toFixed(1)) : null;
  const httpReqSpark = chHttp.slice(-14).map((b) => b.requests);

  // Synthetic probes summary for this service
  const latestProbe = probeRows[0] ?? null;
  const probeUptimePct =
    probeRows.length > 0
      ? Number(((probeRows.filter((p) => p.ok).length / probeRows.length) * 100).toFixed(1))
      : null;
  const probeTtfbSpark = [...probeRows]
    .reverse()
    .map((p) => p.ttfbMs)
    .filter((v): v is number => v !== null && Number.isFinite(v))
    .slice(-14);

  const effectiveKind = (() => {
    const sig = `${svc.name} ${String(meta.image ?? "")} ${String(meta.serviceName ?? "")} ${String(meta.dbType ?? "")}`.toLowerCase();
    if (svc.provider === "cloudflare_dns" || svc.kind === "dns") return "dns";
    if (svc.provider === "github" || svc.kind === "repo") return "repo";
    if (svc.provider === "upstash" || svc.kind === "cache") return "cache";
    if (svc.provider === "inngest" || svc.provider === "trigger_dev" || svc.kind === "queue") return "jobs";
    if (/pgbouncer|proxysql|odyssey|supavisor|pgpool/.test(sig) || svc.kind === "db_proxy") return "db_proxy";
    if (svc.kind === "database" || svc.provider === "neon" || svc.provider === "supabase") return "database";
    if (svc.kind === "observability") return "observability";
    if (svc.kind === "frontend") return "frontend";
    return svc.kind;
  })();

  const domainSummary: ServiceDomainSummary = (() => {
    const tiles: ServiceDomainMetricTile[] = [];
    const quotas: ServiceDomainQuotaBar[] = [];
    const highlights: ServiceDomainHighlight[] = [];
    let emptyHint: string | null = null;

    if (effectiveKind === "dns") {
      const edgeReqs = sumOf(edgeReqRes);
      const edge5xx = sumOf(edge5xxRes);
      const edgeCached = sumOf(edgeCachedRes);
      const cacheHitPct =
        edgeReqs && edgeReqs > 0 && edgeCached !== null
          ? Number(((edgeCached / edgeReqs) * 100).toFixed(1))
          : null;
      const recordCount = numOrNull(meta.recordCount ?? meta.dnsRecordCount);
      const proxiedCount = numOrNull(meta.proxiedCount ?? meta.proxiedRecords);
      const zonePlan = strOrNull(meta.plan ?? meta.zonePlan);
      const sslMode = strOrNull(meta.sslMode ?? meta.ssl);
      const zoneStatus = strOrNull(meta.zoneStatus) ?? (svc.status === "healthy" ? "Active" : svc.status);
      const nameServers = Array.isArray(meta.nameServers)
        ? meta.nameServers.filter((x): x is string => typeof x === "string")
        : [];

      if (edgeReqs !== null) {
        tiles.push(
          {
            id: "edge_requests",
            label: "Edge requests",
            value: formatCompactCount(edgeReqs),
            sublabel: range,
            sparkline: valsOf(edgeReqRes).slice(-14),
          },
          {
            id: "edge_cache",
            label: "Cache hit",
            value: cacheHitPct !== null ? `${cacheHitPct}%` : "—",
            tone: cacheHitPct !== null && cacheHitPct >= 70 ? "ok" : "default",
          },
          {
            id: "edge_5xx",
            label: "Edge 5xx",
            value: formatCompactCount(edge5xx ?? 0),
            tone: (edge5xx ?? 0) > 0 ? "alert" : "ok",
          },
          {
            id: "dns_records",
            label: "DNS records",
            value: recordCount !== null ? String(recordCount) : zoneStatus,
            sublabel: proxiedCount !== null ? `${proxiedCount} proxied` : zonePlan,
          },
        );
      } else {
        tiles.push(
          {
            id: "zone_status",
            label: "Zone status",
            value: zoneStatus,
            sublabel: zonePlan ? `${zonePlan} plan` : "Cloudflare DNS",
            tone: svc.status === "healthy" ? "ok" : svc.status === "down" ? "alert" : "warn",
          },
          {
            id: "dns_records",
            label: "DNS records",
            value: recordCount !== null ? String(recordCount) : "Synced",
            sublabel: proxiedCount !== null ? `${proxiedCount} proxied` : "Read-only zone",
          },
        );
        if (latestProbe) {
          tiles.push(
            {
              id: "dns_ttfb",
              label: "Edge TTFB",
              value: formatLatencyMetric(latestProbe.ttfbMs),
              sparkline: probeTtfbSpark,
            },
            {
              id: "dns_tls",
              label: "TLS expiry",
              value:
                latestProbe.sslDaysRemaining !== null
                  ? `${latestProbe.sslDaysRemaining}d`
                  : sslMode ?? "Active",
              tone:
                latestProbe.sslDaysRemaining !== null && latestProbe.sslDaysRemaining <= 14
                  ? "warn"
                  : "ok",
            },
          );
        }
        emptyHint =
          "Edge request & 5xx analytics activate automatically when Zone Analytics Read is granted on the Cloudflare connection.";
      }

      if (zonePlan) highlights.push({ label: "Plan", value: zonePlan });
      if (sslMode) highlights.push({ label: "SSL / TLS", value: sslMode });
      if (nameServers.length > 0) {
        highlights.push({
          label: "Nameservers",
          value: nameServers.slice(0, 2).join(", "),
          mono: true,
        });
      }

      return { category: "dns", headline: "DNS & edge telemetry", tiles, quotas, highlights, emptyHint };
    }

    if (effectiveKind === "repo") {
      const realDeps = recentSvcDeps.filter((d) => !d.externalDeploymentId.startsWith("gh-push:"));
      const depList = realDeps.length > 0 ? realDeps : recentSvcDeps;
      const readyCount = depList.filter((d) => d.status === "ready").length;
      const failedCount = depList.filter((d) => d.status === "error").length;
      const terminalCount = readyCount + failedCount;
      const successRate =
        terminalCount > 0 ? Math.round((readyCount / terminalCount) * 100) : null;
      const defaultBranch = strOrNull(meta.defaultBranch) ?? depList[0]?.branch ?? "main";
      const isPrivate = meta.private === true;
      const latestSha = depList[0]?.commitSha?.slice(0, 7) ?? null;

      tiles.push(
        {
          id: "repo_branch",
          label: "Default branch",
          value: defaultBranch,
          sublabel: isPrivate ? "Private repo" : "Public repo",
        },
        {
          id: "repo_runs",
          label: "CI / deploys",
          value: String(depList.length),
          sublabel: latestSha ? `HEAD ${latestSha}` : "Tracked events",
        },
        {
          id: "repo_success",
          label: "Success rate",
          value: successRate !== null ? `${successRate}%` : "—",
          tone:
            successRate === null
              ? "default"
              : successRate >= 90
                ? "ok"
                : successRate >= 70
                  ? "warn"
                  : "alert",
        },
        {
          id: "repo_failed",
          label: "Failed runs",
          value: String(failedCount),
          tone: failedCount > 0 ? "alert" : "ok",
        },
      );
      if (latestSha) highlights.push({ label: "Latest commit", value: latestSha, mono: true });
      highlights.push({ label: "Visibility", value: isPrivate ? "Private" : "Public" });
      return { category: "repo", headline: "Repository & CI activity", tiles, quotas, highlights, emptyHint };
    }

    if (effectiveKind === "cache") {
      const hitPct = last(cacheHitRes) ?? numOrNull(meta.hitRatePct);
      const opsPerSec = last(cacheOpsPerSecRes);
      const opsVal = last(cacheOpsRes) ?? numOrNull(meta.throughputRpm);
      const cacheMem = last(cacheMemRes) ?? numOrNull(meta.memoryUsedBytes) ?? memBytes;
      const cacheMemLimit = last(cacheMemLimitRes) ?? numOrNull(meta.memoryLimitBytes) ?? memLimit;
      const cacheMemPct =
        cacheMem !== null && cacheMemLimit && cacheMemLimit > 0
          ? Number(((cacheMem / cacheMemLimit) * 100).toFixed(1))
          : memPct;
      const p99Ms = last(cacheP99Res);
      const keyCount = last(cacheKeysRes);
      const topCmds = Array.isArray(meta.topCommands)
        ? (meta.topCommands as Array<{ command?: string; count?: number }>)
        : [];
      const slowCmds = Array.isArray(meta.slowCommands) ? meta.slowCommands : [];

      tiles.push(
        {
          id: "cache_hit",
          label: "Hit rate",
          value: hitPct !== null ? `${Number(hitPct).toFixed(1)}%` : "—",
          tone: hitPct !== null ? (hitPct >= 80 ? "ok" : hitPct >= 50 ? "warn" : "alert") : "default",
          sparkline: valsOf(cacheHitRes).slice(-14),
        },
        {
          id: "cache_ops",
          label: "Throughput",
          value:
            opsPerSec !== null
              ? `${formatCompactCount(opsPerSec)}/s`
              : opsVal !== null
                ? `${formatCompactCount(opsVal)} ops`
                : "—",
          sparkline: (opsPerSec !== null ? valsOf(cacheOpsPerSecRes) : valsOf(cacheOpsRes)).slice(-14),
        },
        {
          id: "cache_mem",
          label: "Memory",
          value: formatBytesMetric(cacheMem),
          sublabel: cacheMemPct !== null ? `${cacheMemPct}% of cap` : null,
        },
        {
          id: "cache_p99",
          label: p99Ms !== null ? "p99 latency" : "Keys",
          value:
            p99Ms !== null
              ? formatLatencyMetric(p99Ms)
              : keyCount !== null
                ? formatCompactCount(keyCount)
                : "—",
        },
      );
      if (cacheMem !== null) {
        quotas.push({
          label: "Cache memory",
          usedLabel: formatBytesMetric(cacheMem),
          limitLabel: cacheMemLimit ? formatBytesMetric(cacheMemLimit) : null,
          pct: cacheMemPct,
        });
      }
      if (topCmds.length > 0) {
        highlights.push({
          label: "Top commands",
          value: topCmds
            .slice(0, 4)
            .map((c) => `${c.command ?? "?"} (${formatCompactCount(c.count ?? 0)})`)
            .join(", "),
          mono: true,
        });
      }
      if (slowCmds.length > 0) {
        highlights.push({ label: "Slowlog entries", value: String(slowCmds.length) });
      }
      return { category: "cache", headline: "Cache performance", tiles, quotas, highlights, emptyHint };
    }

    if (effectiveKind === "database" || effectiveKind === "db_proxy") {
      const conns = last(dbConnRes) ?? numOrNull(meta.activeConnections);
      const maxConns = last(dbConnMaxRes) ?? numOrNull(meta.maxConnections);
      const connPct =
        conns !== null && maxConns && maxConns > 0 ? Math.round((conns / maxConns) * 100) : null;
      const dbHit = last(dbCacheHitRes);
      const storage = last(dbStorageRes) ?? numOrNull(meta.storageUsedBytes);
      const storageLimit = numOrNull(meta.storageLimitBytes ?? meta.maxStorageBytes);
      const storagePct =
        storage !== null && storageLimit && storageLimit > 0
          ? Number(((storage / storageLimit) * 100).toFixed(1))
          : null;
      const deadlocks = sumOf(dbDeadlocksRes);
      const dbCpu = cpuPts.length > 0 ? cpuPts[cpuPts.length - 1]! : null;

      tiles.push(
        {
          id: "db_conns",
          label: effectiveKind === "db_proxy" ? "Pooled conns" : "Connections",
          value: conns !== null ? String(Math.round(conns)) : "—",
          sublabel: maxConns ? `of ${Math.round(maxConns)} max` : null,
          tone: connPct !== null && connPct >= 85 ? "alert" : connPct !== null && connPct >= 70 ? "warn" : "default",
          sparkline: valsOf(dbConnRes).slice(-14),
        },
        {
          id: "db_cache",
          label: dbHit !== null ? "Cache hit" : "Storage",
          value: dbHit !== null ? `${Number(dbHit).toFixed(1)}%` : formatBytesMetric(storage),
          tone: dbHit !== null ? (dbHit >= 95 ? "ok" : "warn") : "default",
          sparkline: dbHit !== null ? valsOf(dbCacheHitRes).slice(-14) : undefined,
        },
      );
      if (dbHit !== null && storage !== null) {
        tiles.push({
          id: "db_storage",
          label: "Storage",
          value: formatBytesMetric(storage),
          sublabel: storagePct !== null ? `${storagePct}% used` : null,
        });
      }
      if (dbCpu !== null) {
        tiles.push({
          id: "db_cpu",
          label: "DB CPU",
          value: `${dbCpu}%`,
          sparkline: cpuPts.slice(-14),
        });
      } else if (deadlocks !== null) {
        tiles.push({
          id: "db_deadlocks",
          label: "Deadlocks",
          value: String(Math.round(deadlocks)),
          tone: deadlocks > 0 ? "alert" : "ok",
        });
      }
      if (conns !== null) {
        quotas.push({
          label: "Connections",
          usedLabel: String(Math.round(conns)),
          limitLabel: maxConns ? String(Math.round(maxConns)) : null,
          pct: connPct,
        });
      }
      if (storage !== null) {
        quotas.push({
          label: "Storage",
          usedLabel: formatBytesMetric(storage),
          limitLabel: storageLimit ? formatBytesMetric(storageLimit) : null,
          pct: storagePct,
        });
      }
      if (memBytes !== null) {
        quotas.push({
          label: "Memory",
          usedLabel: formatBytesMetric(memBytes),
          limitLabel: memLimit ? formatBytesMetric(memLimit) : null,
          pct: memPct,
        });
      }
      if (svc.provider === "coolify" && conns === null && storage === null && dbCpu === null) {
        emptyHint =
          "Install the read-only Stepfield host agent to collect Postgres/PgBouncer connections, cache hit ratio, and storage metrics.";
      }
      return {
        category: "database",
        headline: effectiveKind === "db_proxy" ? "Connection pooler telemetry" : "Database telemetry",
        tiles,
        quotas,
        highlights,
        emptyHint,
      };
    }

    if (effectiveKind === "jobs") {
      const completedRuns = sumOf(jobsCompletedRes);
      const failedRuns = sumOf(jobsFailedRes) ?? numOrNull(meta.failedRuns);
      const totalRuns =
        completedRuns !== null
          ? completedRuns + (failedRuns ?? 0)
          : numOrNull(meta.totalRuns);
      const queuedRuns = last(jobsQueuedRes);
      const p95Dur = last(jobsP95Res);
      const successRate =
        totalRuns !== null && totalRuns > 0 && failedRuns !== null
          ? Number((((totalRuns - failedRuns) / totalRuns) * 100).toFixed(1))
          : null;
      const fns = Array.isArray(meta.registeredFunctions)
        ? (meta.registeredFunctions as Array<{ name?: string; id?: string }>)
        : [];

      tiles.push(
        {
          id: "jobs_runs",
          label: `Runs (${range})`,
          value: totalRuns !== null ? formatCompactCount(totalRuns) : "0",
          sparkline: valsOf(jobsCompletedRes).slice(-14),
        },
        {
          id: "jobs_failed",
          label: "Failed",
          value: failedRuns !== null ? formatCompactCount(failedRuns) : "0",
          tone: (failedRuns ?? 0) > 0 ? "alert" : "ok",
        },
        {
          id: "jobs_success",
          label: "Success rate",
          value: successRate !== null ? `${successRate}%` : "—",
          tone: successRate !== null && successRate >= 95 ? "ok" : "default",
        },
        {
          id: "jobs_p95",
          label: p95Dur !== null ? "p95 duration" : "Queued",
          value:
            p95Dur !== null
              ? formatLatencyMetric(p95Dur)
              : queuedRuns !== null
                ? String(Math.round(queuedRuns))
                : String(fns.length),
          sublabel: p95Dur === null && queuedRuns === null ? "functions" : null,
        },
      );
      if (fns.length > 0) {
        highlights.push({
          label: `Functions (${fns.length})`,
          value: fns
            .slice(0, 4)
            .map((f) => f.name ?? f.id ?? "fn")
            .join(", "),
          mono: true,
        });
      }
      return { category: "jobs", headline: "Durable execution telemetry", tiles, quotas, highlights, emptyHint };
    }

    if (effectiveKind === "observability") {
      if (svc.provider === "sentry") {
        const events = sumOf(errEventsRes);
        const unresolved = last(errUnresolvedRes);
        tiles.push(
          {
            id: "err_events",
            label: `Error events (${range})`,
            value: formatCompactCount(events),
            sparkline: valsOf(errEventsRes).slice(-14),
          },
          {
            id: "err_unresolved",
            label: "Unresolved issues",
            value: formatCompactCount(unresolved),
            tone: (unresolved ?? 0) > 0 ? "warn" : "ok",
          },
        );
      } else if (svc.provider === "better_stack") {
        const up = last(uptimeRes) ?? probeUptimePct;
        tiles.push(
          {
            id: "bs_uptime",
            label: "Uptime",
            value: up !== null ? `${Number(up).toFixed(2)}%` : "—",
            tone: up !== null && up >= 99.5 ? "ok" : "warn",
            sparkline: valsOf(uptimeRes).slice(-14),
          },
          {
            id: "bs_status",
            label: "Monitor state",
            value: svc.status === "healthy" ? "Operational" : svc.status,
            tone: svc.status === "healthy" ? "ok" : "alert",
          },
        );
      } else if (svc.provider === "resend") {
        const delivered = sumOf(emailDeliveredRes);
        const bounced = sumOf(emailBouncedRes);
        const bounceRate =
          delivered && delivered > 0 && bounced !== null
            ? Number(((bounced / delivered) * 100).toFixed(2))
            : null;
        tiles.push(
          {
            id: "email_delivered",
            label: `Delivered (${range})`,
            value: formatCompactCount(delivered),
            sparkline: valsOf(emailDeliveredRes).slice(-14),
          },
          {
            id: "email_bounce",
            label: "Bounce rate",
            value: bounceRate !== null ? `${bounceRate}%` : "—",
            tone: bounceRate !== null && bounceRate > 2 ? "warn" : "ok",
          },
        );
      } else {
        const pv = sumOf(pageviewsRes);
        const vis = sumOf(visitorsRes);
        tiles.push(
          {
            id: "traffic_pv",
            label: `Pageviews (${range})`,
            value: formatCompactCount(pv),
            sparkline: valsOf(pageviewsRes).slice(-14),
          },
          {
            id: "traffic_vis",
            label: "Unique visitors",
            value: formatCompactCount(vis),
            sparkline: valsOf(visitorsRes).slice(-14),
          },
        );
      }
      return {
        category: "observability",
        headline: "Provider signal telemetry",
        tiles,
        quotas,
        highlights,
        emptyHint,
      };
    }

    if (effectiveKind === "frontend") {
      tiles.push(
        {
          id: "fe_uptime",
          label: "Uptime",
          value: probeUptimePct !== null ? `${probeUptimePct}%` : "—",
          sublabel: latestProbe?.statusCode ? `HTTP ${latestProbe.statusCode}` : null,
          tone:
            probeUptimePct !== null
              ? probeUptimePct >= 99
                ? "ok"
                : "alert"
              : "default",
        },
        {
          id: "fe_ttfb",
          label: "TTFB",
          value: formatLatencyMetric(latestProbe?.ttfbMs),
          sparkline: probeTtfbSpark,
        },
      );
      if (httpTotalReqs > 0) {
        tiles.push(
          {
            id: "fe_reqs",
            label: `Requests (${range})`,
            value: formatCompactCount(httpTotalReqs),
            sparkline: httpReqSpark,
          },
          {
            id: "fe_p95",
            label: "p95 / 5xx",
            value: formatLatencyMetric(httpP95Ms),
            sublabel: httpErrPct !== null ? `${httpErrPct}% 5xx` : null,
            tone: (httpErrPct ?? 0) > 1 ? "alert" : "default",
          },
        );
      } else if (latestProbe?.sslDaysRemaining !== null && latestProbe?.sslDaysRemaining !== undefined) {
        tiles.push({
          id: "fe_ssl",
          label: "TLS expiry",
          value: `${latestProbe.sslDaysRemaining}d`,
          tone: latestProbe.sslDaysRemaining <= 14 ? "warn" : "ok",
        });
      }
      if (cpuPts.length > 0) {
        tiles.push({
          id: "fe_cpu",
          label: "CPU",
          value: `${cpuPts[cpuPts.length - 1]}%`,
          sparkline: cpuPts.slice(-14),
        });
      }
      if (memBytes !== null) {
        quotas.push({
          label: "Memory",
          usedLabel: formatBytesMetric(memBytes),
          limitLabel: memLimit ? formatBytesMetric(memLimit) : null,
          pct: memPct,
        });
      }
      return { category: "frontend", headline: "Frontend & edge performance", tiles, quotas, highlights, emptyHint };
    }

    // Default: API / Proxy / Fullstack / Worker compute service
    const hasCompute = cpuPts.length > 0 || memBytes !== null || memPct !== null;
    if (httpTotalReqs > 0) {
      tiles.push(
        {
          id: "api_reqs",
          label: `Requests (${range})`,
          value: formatCompactCount(httpTotalReqs),
          sparkline: httpReqSpark,
        },
        {
          id: "api_p95",
          label: "p95 latency",
          value: formatLatencyMetric(httpP95Ms),
          sublabel: httpErrPct !== null ? `${httpErrPct}% 5xx` : null,
          tone: (httpErrPct ?? 0) > 1 ? "alert" : "default",
        },
      );
    }
    if (hasCompute) {
      tiles.push(
        {
          id: "compute_cpu",
          label: "CPU",
          value: cpuPts.length > 0 ? `${cpuPts[cpuPts.length - 1]}%` : "—",
          sparkline: cpuPts.slice(-14),
        },
        {
          id: "compute_ram",
          label: "RAM",
          value:
            memPct !== null
              ? `${memPct}%`
              : memBytes !== null
                ? formatBytesMetric(memBytes)
                : "—",
          sparkline: memPts.slice(-14),
        },
      );
    } else if (httpTotalReqs === 0 && latestProbe) {
      tiles.push(
        {
          id: "api_uptime",
          label: "Uptime",
          value: probeUptimePct !== null ? `${probeUptimePct}%` : "—",
          sublabel: latestProbe.statusCode ? `HTTP ${latestProbe.statusCode}` : null,
          tone: probeUptimePct !== null && probeUptimePct >= 99 ? "ok" : "warn",
        },
        {
          id: "api_ttfb",
          label: "TTFB",
          value: formatLatencyMetric(latestProbe.ttfbMs),
          sparkline: probeTtfbSpark,
        },
      );
    } else if (tiles.length === 0) {
      tiles.push(
        {
          id: "compute_cpu",
          label: "CPU",
          value: "—",
        },
        {
          id: "compute_ram",
          label: "RAM",
          value: "—",
        },
      );
    }

    if (memBytes !== null) {
      quotas.push({
        label: "Memory",
        usedLabel: formatBytesMetric(memBytes),
        limitLabel: memLimit ? formatBytesMetric(memLimit) : null,
        pct: memPct,
      });
    }
    const diskVal = last(diskRes);
    if (diskVal !== null) {
      quotas.push({
        label: "Disk",
        usedLabel: `${Number(diskVal.toFixed(1))}%`,
        limitLabel: "100%",
        pct: Number(diskVal.toFixed(1)),
      });
    }
    const connVal = last(dbConnRes);
    const connMaxVal = last(dbConnMaxRes);
    if (connVal !== null) {
      quotas.push({
        label: "Connections",
        usedLabel: String(Math.round(connVal)),
        limitLabel: connMaxVal ? String(Math.round(connMaxVal)) : null,
        pct: connMaxVal && connMaxVal > 0 ? Math.round((connVal / connMaxVal) * 100) : null,
      });
    }
    return {
      category: effectiveKind === "api" || effectiveKind === "proxy" ? "api" : "compute",
      headline: httpTotalReqs > 0 ? "API & runtime telemetry" : "Runtime telemetry",
      tiles,
      quotas,
      highlights,
      emptyHint,
    };
  })();

  return {
    serviceId: svc.id,
    serviceName: svc.name,
    provider: svc.provider as ProviderId,
    kind: svc.kind,
    range,
    granularity,
    windowStart: since.toISOString(),
    windowEnd: until.toISOString(),
    generatedAt: now.toISOString(),
    telemetryEngine: {
      metricsOnline: engineHealth.metricsOnline,
      logsOnline: engineHealth.logsOnline,
      planTier: planCtx.plan,
      logRetentionDays: entitlements.logRetentionDays,
      metricRetentionDays: entitlements.metricRetentionDays,
      pollIntervalMinutes: entitlements.telemetryPollIntervalMinutes,
    },
    latest: {
      serviceId: svc.id,
      serviceName: svc.name,
      provider: svc.provider as ProviderId,
      kind: svc.kind,
      region: svc.region,
      status: svc.status,
      statusReason: strOrNull(meta.healthReason),
      cpuPct: cpuPts.length > 0 ? cpuPts[cpuPts.length - 1]! : null,
      peakCpuPct: cpuPts.length > 0 ? Math.max(...cpuPts) : null,
      memoryBytes: memBytes !== null ? Math.round(memBytes) : null,
      memoryLimitBytes: memLimit !== null ? Math.round(memLimit) : null,
      memoryPct: memPct,
      diskPct: last(diskRes) !== null ? Number(last(diskRes)!.toFixed(1)) : null,
      networkRxBps: last(netRxRes) !== null ? Math.round(last(netRxRes)!) : null,
      networkTxBps: last(netTxRes) !== null ? Math.round(last(netTxRes)!) : null,
      load1m: last(loadRes) !== null ? Number(last(loadRes)!.toFixed(2)) : null,
      activeConnections: last(dbConnRes) !== null ? Math.round(last(dbConnRes)!) : null,
      maxConnections: last(dbConnMaxRes) !== null ? Math.round(last(dbConnMaxRes)!) : null,
      cpuSparkline: cpuPts.slice(-14),
      memorySparkline: memPts.slice(-14),
      activeSpikeCount: spikes.length,
    },
    series: Array.from(seriesMap.values()),
    endpoints: chRoutes.map((r) => ({
      serviceId: r.serviceId,
      serviceName: svc.name,
      provider: r.provider,
      method: r.method,
      routePattern: r.routePattern,
      repoFilePath: null,
      requestCount: r.requestCount,
      count2xx: r.count2xx,
      count4xx: r.count4xx,
      count5xx: r.count5xx,
      errorRatePct:
        r.requestCount > 0
          ? Number((((r.count4xx + r.count5xx) / r.requestCount) * 100).toFixed(1))
          : 0,
      p50Ms: r.p50Ms,
      p95Ms: r.p95Ms,
      p99Ms: r.p99Ms,
      baselineP95Ms: r.baselineP95Ms,
      p95DeltaPct: r.p95DeltaPct,
      isRegressed: r.isRegressed,
      source: "clickhouse_apm",
    })),
    spikes,
    domainSummary,
  };
}

export function createAnalyticsRouter(api: ApiServices) {
  const router = new Hono<{ Variables: ApiEnvVariables }>();

  const parseWindowParams = (c: { req: { query: (k: string) => string | undefined } }) => {
    const parsedGranularity = AnalyticsGranularitySchema.safeParse(c.req.query("granularity"));
    const parsedLayer = AnalyticsLayerSchema.safeParse(c.req.query("layer"));
    return {
      from: c.req.query("from")?.trim() || null,
      to: c.req.query("to")?.trim() || null,
      granularity: parsedGranularity.success ? parsedGranularity.data : null,
      layer: parsedLayer.success ? parsedLayer.data : null,
    } satisfies AnalyticsWindowOptions;
  };

  router.get("/summary", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const rawRange = c.req.query("range")?.trim() || "auto";
    const isAuto = rawRange === "auto";
    const parsedRange = AnalyticsRangeSchema.safeParse(isAuto ? "24h" : rawRange);
    const range: AnalyticsRange = parsedRange.success ? parsedRange.data : "14d";
    const projectId = c.req.query("projectId")?.trim() || null;
    const windowOpts: AnalyticsWindowOptions = {
      ...parseWindowParams(c),
      autoRange: isAuto,
    };

    // Non-blocking plan-cadence background telemetry sync
    if (!api.backgroundPollingExternal) void syncOrganizationAnalytics(api, actor.organizationId, { force: false });

    // Older servers ignore view and return a compatible full summary during rolling deploys.
    if (
      c.req.query("view") === "overview" && range === "7d" &&
      !windowOpts.from && !windowOpts.to && !windowOpts.granularity
    ) {
      return c.json(await computeOverviewPulse(api, actor.organizationId, projectId));
    }

    const summary = await computeAnalyticsSummary(
      api,
      actor.organizationId,
      range,
      projectId,
      windowOpts,
    );
    return c.json(summary);
  });

  router.post("/refresh", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const rawRange = c.req.query("range")?.trim() || "auto";
    const isAuto = rawRange === "auto";
    const parsedRange = AnalyticsRangeSchema.safeParse(isAuto ? "24h" : rawRange);
    const range: AnalyticsRange = parsedRange.success ? parsedRange.data : "14d";
    const projectId = c.req.query("projectId")?.trim() || null;
    const windowOpts: AnalyticsWindowOptions = {
      ...parseWindowParams(c),
      autoRange: isAuto,
    };
    const syncDays = Math.min(30, requestedDays(isAuto ? "14d" : range));

    const syncResult = await syncOrganizationAnalytics(api, actor.organizationId, {
      force: true,
      projectId,
      days: syncDays,
    });
    if (!syncResult.skipped) {
      const bf = await backfillProviderMetrics(api, syncDays, {
        organizationId: actor.organizationId,
        projectId,
      }).catch(() => ({ backfilledServices: 0, pointsWritten: 0 }));
      await evaluateAlerts(api, {
        organizationId: actor.organizationId,
        projectId,
      }).catch(() => undefined);
      if (bf.pointsWritten > 0) {
        syncResult.metricsWritten += bf.pointsWritten;
        syncResult.snapshotsUpserted += bf.pointsWritten;
      }
    }
    const summary = await computeAnalyticsSummary(
      api,
      actor.organizationId,
      range,
      projectId,
      windowOpts,
    );
    return c.json({ sync: syncResult, summary });
  });

  router.get("/services/:serviceId", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const requestId = c.get("requestId");
    const serviceId = c.req.param("serviceId");
    const parsedRange = AnalyticsRangeSchema.safeParse(c.req.query("range") ?? "24h");
    const range: AnalyticsRange = parsedRange.success ? parsedRange.data : "24h";
    const windowOpts = parseWindowParams(c);

    const detail = await computeServiceMetricsDetail(
      api,
      actor.organizationId,
      serviceId,
      range,
      windowOpts,
    );
    if (!detail) {
      return c.json(
        { error: { code: "not_found", message: "Service not found.", requestId } },
        404,
      );
    }
    return c.json(detail);
  });

  return router;
}
