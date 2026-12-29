import {
  AnalyticsRangeSchema,
  type AnalyticsModuleId,
  type AnalyticsRange,
  type AnalyticsSummary,
  type ProjectStackProfile,
  type ProviderId,
  type RiskRadarItem,
  type StackArchetype,
} from "@stepfield/contracts";
import {
  analyticsSnapshots,
  deployments,
  endpointMetricsBuckets,
  incidents,
  projectServices,
  projects,
  providerConnections,
  services,
  spendSnapshots,
  syntheticProbes,
} from "@stepfield/db/schema";
import { and, desc, eq, gte, inArray, isNotNull, ne, or } from "@stepfield/db/operators";
import { Hono } from "hono";
import type { ApiEnvVariables, ApiServices } from "../context";
import { syncOrganizationAnalytics } from "../jobs/analytics-sync";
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

function rangeStart(range: AnalyticsRange): Date {
  const now = Date.now();
  const hours = range === "24h" ? 24 : range === "7d" ? 7 * 24 : 30 * 24;
  return new Date(now - hours * 60 * 60 * 1000);
}

function rangeDays(range: AnalyticsRange): number {
  return range === "24h" ? 1 : range === "7d" ? 7 : 30;
}

function buildBuckets(range: AnalyticsRange): Array<{ key: string; label: string; start: Date }> {
  const now = new Date();
  const buckets: Array<{ key: string; label: string; start: Date }> = [];

  if (range === "24h") {
    const endHour = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours()),
    );
    for (let i = 23; i >= 0; i--) {
      const dt = new Date(endHour.getTime() - i * 3_600_000);
      const key = dt.toISOString().slice(0, 13);
      const label = `${String(dt.getUTCHours()).padStart(2, "0")}:00`;
      buckets.push({ key, label, start: dt });
    }
    return buckets;
  }

  const days = range === "7d" ? 7 : 30;
  const endDay = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  for (let i = days - 1; i >= 0; i--) {
    const dt = new Date(endDay.getTime() - i * 86_400_000);
    const key = dt.toISOString().slice(0, 10);
    const label = dt.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
    buckets.push({ key, label, start: dt });
  }
  return buckets;
}

function bucketKeyForDate(dt: Date, range: AnalyticsRange): string {
  return range === "24h" ? dt.toISOString().slice(0, 13) : dt.toISOString().slice(0, 10);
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
    const fw = strOrNull(cfg.frameworkLabel) ?? strOrNull(meta.frameworkLabel) ?? strOrNull(cfg.framework);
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
  if (hasComputeData) activeModules.push("compute");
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

export async function computeAnalyticsSummary(
  api: ApiServices,
  organizationId: string,
  range: AnalyticsRange,
  projectId: string | null,
): Promise<AnalyticsSummary> {
  const since = rangeStart(range);
  const daysInRange = rangeDays(range);
  const buckets = buildBuckets(range);
  const heatmapSince = new Date(Date.now() - 28 * 86_400_000);

  const psRows = await api.db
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
    );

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

  const projectScopeFilter = <TCol, TCol2>(
    projCol: TCol,
    svcCol: TCol2,
  ) => {
    if (!projectId) return undefined;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pEq = eq(projCol as any, projectId);
    if (mappedServiceIds.length === 0) return pEq;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return or(pEq, inArray(svcCol as any, mappedServiceIds));
  };

  const depScopedClause = projectId
    ? and(
        eq(deployments.organizationId, organizationId),
        projectScopeFilter(deployments.projectId, deployments.serviceId),
        ne(deployments.origin, "legacy_unscoped"),
        gte(deployments.startedAt, since),
      )
    : and(
        eq(deployments.organizationId, organizationId),
        ne(deployments.origin, "legacy_unscoped"),
        isNotNull(deployments.projectId),
        gte(deployments.startedAt, since),
      );

  const [
    activeProjects,
    activeConns,
    svcRows,
    depRows,
    recentIncRows,
    snapRows,
    spendRows,
    endpointRows,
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
      .where(
        projectId
          ? and(
              eq(incidents.organizationId, organizationId),
              projectScopeFilter(incidents.projectId, incidents.serviceId),
              gte(incidents.detectedAt, heatmapSince),
            )
          : and(
              eq(incidents.organizationId, organizationId),
              gte(incidents.detectedAt, heatmapSince),
            ),
      )
      .orderBy(desc(incidents.detectedAt))
      .limit(500),
    api.db
      .select()
      .from(analyticsSnapshots)
      .where(
        projectId
          ? and(
              eq(analyticsSnapshots.organizationId, organizationId),
              projectScopeFilter(analyticsSnapshots.projectId, analyticsSnapshots.serviceId),
              gte(analyticsSnapshots.bucketStart, since),
            )
          : and(
              eq(analyticsSnapshots.organizationId, organizationId),
              gte(analyticsSnapshots.bucketStart, since),
            ),
      )
      .orderBy(desc(analyticsSnapshots.bucketStart))
      .limit(2500),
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
      .from(endpointMetricsBuckets)
      .where(
        projectId
          ? and(
              eq(endpointMetricsBuckets.organizationId, organizationId),
              projectScopeFilter(
                endpointMetricsBuckets.projectId,
                endpointMetricsBuckets.serviceId,
              ),
              gte(endpointMetricsBuckets.bucketStart, since),
            )
          : and(
              eq(endpointMetricsBuckets.organizationId, organizationId),
              gte(endpointMetricsBuckets.bucketStart, since),
            ),
      )
      .orderBy(desc(endpointMetricsBuckets.bucketStart))
      .limit(2500),
    api.db
      .select()
      .from(syntheticProbes)
      .where(
        projectId
          ? and(
              eq(syntheticProbes.organizationId, organizationId),
              projectScopeFilter(syntheticProbes.projectId, syntheticProbes.serviceId),
              gte(syntheticProbes.checkedAt, heatmapSince),
            )
          : and(
              eq(syntheticProbes.organizationId, organizationId),
              gte(syntheticProbes.checkedAt, heatmapSince),
            ),
      )
      .orderBy(desc(syntheticProbes.checkedAt))
      .limit(3000),
  ]);

  const openIncRows = recentIncRows.filter((i) => i.status !== "resolved");
  const svcById = new Map(svcRows.map((s) => [s.id, s]));
  const projectById = new Map(activeProjects.map((p) => [p.id, p]));

  // Determine connected providers in the active scope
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
  const depBuckets = new Map(
    buckets.map((b) => [
      b.key,
      { bucket: b.key, label: b.label, ready: 0, error: 0, building: 0 },
    ]),
  );
  const deployMarkersByBucket = new Map<
    string,
    Array<{ sha: string | null; status: string; provider: string }>
  >();

  let readyCount = 0;
  let failedDepCount = 0;
  let terminalCount = 0;
  let durationSumMs = 0;
  let durationSamples = 0;

  for (const dep of depRows) {
    // Separate job runs (Inngest / Trigger.dev) from deployment velocity when computing DORA
    const isJobRun = dep.provider === "inngest" || dep.provider === "trigger_dev";
    if (!isJobRun) {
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

      const key = bucketKeyForDate(dep.startedAt, range);
      const pt = depBuckets.get(key);
      if (pt) {
        if (dep.status === "ready") pt.ready++;
        else if (dep.status === "error") pt.error++;
        else if (dep.status === "building" || dep.status === "queued") pt.building++;
      }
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

  // MTTR from resolved incidents in range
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

  const nonJobDeployCount = depRows.filter(
    (d) => d.provider !== "inngest" && d.provider !== "trigger_dev",
  ).length;
  const dora = {
    deployFrequencyPerDay: Number((nonJobDeployCount / daysInRange).toFixed(2)),
    changeFailureRatePct:
      terminalCount > 0 ? Number(((failedDepCount / terminalCount) * 100).toFixed(1)) : null,
    avgBuildSeconds:
      durationSamples > 0 ? Math.round(durationSumMs / durationSamples / 1000) : null,
    mttrMinutes,
  };

  // External & native telemetry series accumulators
  const trafficBuckets = new Map(
    buckets.map((b) => [
      b.key,
      { bucket: b.key, label: b.label, pageviews: 0, visitors: 0, sessions: 0 },
    ]),
  );
  const errorBuckets = new Map(
    buckets.map((b) => [
      b.key,
      { bucket: b.key, label: b.label, errors: 0, uptimeSum: 0, uptimeCount: 0 },
    ]),
  );
  const emailBuckets = new Map(
    buckets.map((b) => [
      b.key,
      { bucket: b.key, label: b.label, delivered: 0, bounced: 0 },
    ]),
  );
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
  const cacheBuckets = new Map(
    buckets.map((b) => [
      b.key,
      {
        bucket: b.key,
        label: b.label,
        throughput: 0,
        hits: 0,
        misses: 0,
        hitPctSum: 0,
        hitPctCount: 0,
        p50Sum: 0,
        p50Count: 0,
        p99Max: 0,
        p99Has: false,
      },
    ]),
  );
  const jobBuckets = new Map(
    buckets.map((b) => [
      b.key,
      { bucket: b.key, label: b.label, completed: 0, failed: 0, retried: 0 },
    ]),
  );
  const computeBuckets = new Map(
    buckets.map((b) => [
      b.key,
      {
        bucket: b.key,
        label: b.label,
        cpuSum: 0,
        cpuCount: 0,
        memSum: 0,
        memCount: 0,
      },
    ]),
  );

  let totalPageviews = 0;
  let totalVisitors = 0;
  let hasTrafficData = false;
  let totalErrors = 0;
  let totalUnresolvedIssues = 0;
  let hasErrorData = false;
  let uptimeSum = 0;
  let uptimeSamples = 0;
  let totalDelivered = 0;
  let totalBounced = 0;
  let hasEmailData = false;

  const httpSources = new Set<string>();
  let httpTotalReq = 0;
  let http2xx = 0;
  let http4xx = 0;
  let http5xx = 0;
  let httpCachedReq = 0;
  let httpCachedBase = 0;
  const httpP50Values: number[] = [];
  const httpP95Values: number[] = [];
  const httpP99Values: number[] = [];

  const dbSnapByServiceId = new Map<string, Record<string, number>>();
  const cacheSnapByServiceId = new Map<string, Record<string, number>>();
  let hasDbSnapData = false;
  let hasCacheSnapData = false;
  let hasJobsData = false;
  let jobsCompletedTotal = 0;
  let jobsFailedTotal = 0;
  let jobsRetriedTotal = 0;
  const jobP95Values: number[] = [];
  let hasComputeData = false;
  const cpuValues: number[] = [];
  const memValues: number[] = [];

  for (const snap of snapRows) {
    const m = snap.metrics ?? {};
    const key = bucketKeyForDate(snap.bucketStart, range);

    if (snap.category === "traffic") {
      hasTrafficData = true;
      const pv = Number(m.pageviews ?? 0);
      const vis = Number(m.visitors ?? 0);
      const ses = Number(m.sessions ?? vis);
      totalPageviews += pv;
      totalVisitors += vis;
      const pt = trafficBuckets.get(key);
      if (pt) {
        pt.pageviews += pv;
        pt.visitors += vis;
        pt.sessions += ses;
      }
    } else if (snap.category === "errors") {
      hasErrorData = true;
      const errs = Number(m.errorCount ?? 0);
      totalErrors += errs;
      totalUnresolvedIssues += Number(m.unresolvedIssues ?? 0);
      const pt = errorBuckets.get(key);
      if (pt) pt.errors += errs;
    } else if (snap.category === "uptime") {
      const pct = Number(m.uptimePct ?? 0);
      if (pct > 0) {
        uptimeSum += pct;
        uptimeSamples++;
        const pt = errorBuckets.get(key);
        if (pt) {
          pt.uptimeSum += pct;
          pt.uptimeCount++;
        }
      }
    } else if (snap.category === "email") {
      hasEmailData = true;
      const del = Number(m.delivered ?? 0);
      const bnc = Number(m.bounced ?? 0);
      totalDelivered += del;
      totalBounced += bnc;
      const pt = emailBuckets.get(key);
      if (pt) {
        pt.delivered += del;
        pt.bounced += bnc;
      }
    } else if (snap.category === "http") {
      const reqs = Number(m.requests ?? 0);
      const c2 = Number(m.count2xx ?? 0);
      const c4 = Number(m.count4xx ?? 0);
      const c5 = Number(m.count5xx ?? 0);
      const p50 = numOrNull(m.p50Ms);
      const p95 = numOrNull(m.p95Ms);
      const p99 = numOrNull(m.p99Ms);
      if (reqs > 0 || p95 !== null) {
        httpSources.add(snap.provider === "cloudflare_dns" ? "cloudflare" : snap.provider);
      }
      httpTotalReq += reqs;
      http2xx += c2;
      http4xx += c4;
      http5xx += c5;
      if (typeof m.cachedRequests === "number" && reqs > 0) {
        httpCachedReq += m.cachedRequests;
        httpCachedBase += reqs;
      }
      if (p50 !== null && p50 > 0) httpP50Values.push(p50);
      if (p95 !== null && p95 > 0) httpP95Values.push(p95);
      if (p99 !== null && p99 > 0) httpP99Values.push(p99);

      const pt = httpBuckets.get(key);
      if (pt) {
        pt.requests += reqs;
        pt.count2xx += c2;
        pt.count4xx += c4;
        pt.count5xx += c5;
        if (p50 !== null && p50 > 0) {
          pt.p50Sum += p50;
          pt.p50Count++;
        }
        if (p95 !== null && p95 > 0) {
          pt.p95Max = Math.max(pt.p95Max, p95);
          pt.p95Has = true;
        }
        if (p99 !== null && p99 > 0) {
          pt.p99Max = Math.max(pt.p99Max, p99);
          pt.p99Has = true;
        }
      }
    } else if (snap.category === "database") {
      hasDbSnapData = true;
      if (snap.serviceId && !dbSnapByServiceId.has(snap.serviceId)) {
        dbSnapByServiceId.set(snap.serviceId, m);
      }
      const pt = dbBuckets.get(key);
      if (pt) {
        pt.computeSeconds += Number(m.computeSeconds ?? 0);
        pt.transferMb += Number(m.transferMb ?? 0);
        if (typeof m.storageMb === "number" && m.storageMb > 0) {
          pt.storageMbMax = Math.max(pt.storageMbMax, m.storageMb);
          pt.storageHas = true;
        }
        if (typeof m.activeConnections === "number") {
          pt.connMax = Math.max(pt.connMax, m.activeConnections);
          pt.connHas = true;
        }
      }
    } else if (snap.category === "cache") {
      hasCacheSnapData = true;
      if (snap.serviceId && !cacheSnapByServiceId.has(snap.serviceId)) {
        cacheSnapByServiceId.set(snap.serviceId, m);
      }
      const pt = cacheBuckets.get(key);
      if (pt) {
        pt.throughput += Number(m.commands ?? 0);
        pt.hits += Number(m.hits ?? 0);
        pt.misses += Number(m.misses ?? 0);
        if (typeof m.hitRatePct === "number" && m.hitRatePct > 0) {
          pt.hitPctSum += m.hitRatePct;
          pt.hitPctCount++;
        }
        if (typeof m.latencyP50Ms === "number" && m.latencyP50Ms > 0) {
          pt.p50Sum += m.latencyP50Ms;
          pt.p50Count++;
        }
        if (typeof m.latencyP99Ms === "number" && m.latencyP99Ms > 0) {
          pt.p99Max = Math.max(pt.p99Max, m.latencyP99Ms);
          pt.p99Has = true;
        }
      }
    } else if (snap.category === "jobs") {
      hasJobsData = true;
      const comp = Number(m.completed ?? 0);
      const fail = Number(m.failed ?? 0);
      const ret = Number(m.retried ?? 0);
      jobsCompletedTotal += comp;
      jobsFailedTotal += fail;
      jobsRetriedTotal += ret;
      if (typeof m.p95DurationMs === "number" && m.p95DurationMs > 0) {
        jobP95Values.push(m.p95DurationMs);
      }
      const pt = jobBuckets.get(key);
      if (pt) {
        pt.completed += comp;
        pt.failed += fail;
        pt.retried += ret;
      }
    } else if (snap.category === "compute") {
      hasComputeData = true;
      const cpu = numOrNull(m.cpuPct);
      const mem = numOrNull(m.memoryMb);
      if (cpu !== null) cpuValues.push(cpu);
      if (mem !== null) memValues.push(mem);
      const pt = computeBuckets.get(key);
      if (pt) {
        if (cpu !== null) {
          pt.cpuSum += cpu;
          pt.cpuCount++;
        }
        if (mem !== null) {
          pt.memSum += mem;
          pt.memCount++;
        }
      }
    }
  }

  // Aggregate per-endpoint APM table from endpoint_metrics_buckets
  type EndpointAgg = {
    serviceId: string;
    serviceName: string;
    provider: ProviderId;
    method: string;
    routePattern: string;
    repoFilePath: string | null;
    requestCount: number;
    count2xx: number;
    count4xx: number;
    count5xx: number;
    p50Sum: number;
    p50Weight: number;
    p95Max: number;
    p95Has: boolean;
    p99Max: number;
    p99Has: boolean;
    source: string;
  };
  const endpointAggMap = new Map<string, EndpointAgg>();
  for (const row of endpointRows) {
    httpSources.add(row.source);
    const key = `${row.serviceId}|${row.method}|${row.routePattern}`;
    const svc = svcById.get(row.serviceId);
    let cur = endpointAggMap.get(key);
    if (!cur) {
      cur = {
        serviceId: row.serviceId,
        serviceName: svc?.name ?? row.provider,
        provider: row.provider as ProviderId,
        method: row.method,
        routePattern: row.routePattern,
        repoFilePath: row.repoFilePath,
        requestCount: 0,
        count2xx: 0,
        count4xx: 0,
        count5xx: 0,
        p50Sum: 0,
        p50Weight: 0,
        p95Max: 0,
        p95Has: false,
        p99Max: 0,
        p99Has: false,
        source: row.source,
      };
      endpointAggMap.set(key, cur);
    }
    cur.requestCount += row.requestCount;
    cur.count2xx += row.count2xx;
    cur.count4xx += row.count4xx;
    cur.count5xx += row.count5xx;
    if (row.p50Ms !== null && row.p50Ms > 0) {
      cur.p50Sum += row.p50Ms * Math.max(1, row.requestCount);
      cur.p50Weight += Math.max(1, row.requestCount);
    }
    if (row.p95Ms !== null && row.p95Ms > 0) {
      cur.p95Max = Math.max(cur.p95Max, row.p95Ms);
      cur.p95Has = true;
    }
    if (row.p99Ms !== null && row.p99Ms > 0) {
      cur.p99Max = Math.max(cur.p99Max, row.p99Ms);
      cur.p99Has = true;
    }
  }

  const endpoints = Array.from(endpointAggMap.values())
    .map((e) => {
      const errCount = e.count4xx + e.count5xx;
      return {
        serviceId: e.serviceId,
        serviceName: e.serviceName,
        provider: e.provider,
        method: e.method,
        routePattern: e.routePattern,
        repoFilePath: e.repoFilePath,
        requestCount: e.requestCount,
        count2xx: e.count2xx,
        count4xx: e.count4xx,
        count5xx: e.count5xx,
        errorRatePct:
          e.requestCount > 0 ? Number(((errCount / e.requestCount) * 100).toFixed(1)) : 0,
        p50Ms: e.p50Weight > 0 ? Number((e.p50Sum / e.p50Weight).toFixed(1)) : null,
        p95Ms: e.p95Has ? Number(e.p95Max.toFixed(1)) : null,
        p99Ms: e.p99Has ? Number(e.p99Max.toFixed(1)) : null,
        source: e.source,
      };
    })
    .sort((a, b) => b.count5xx - a.count5xx || (b.p95Ms ?? 0) - (a.p95Ms ?? 0) || b.requestCount - a.requestCount)
    .slice(0, 30);

  // Synthetic probes & 28-day reliability heatmap
  const probesInRange = probeRows.filter((p) => p.checkedAt >= since);
  const probeLatestBySvc = new Map<string, typeof probeRows[number]>();
  const probeCountsBySvc = new Map<string, { ok: number; total: number }>();
  const ttfbSamples: number[] = [];

  for (const p of probesInRange) {
    if (!probeLatestBySvc.has(p.serviceId)) {
      probeLatestBySvc.set(p.serviceId, p);
    }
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
  if (probesInRange.length > 0) {
    httpSources.add("synthetic");
  }

  // Build 28-day reliability heatmap
  const heatmapDays = new Map<
    string,
    { date: string; label: string; checks: number; failures: number; incidents: number }
  >();
  const todayUtc = new Date(
    Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()),
  );
  for (let i = 27; i >= 0; i--) {
    const dt = new Date(todayUtc.getTime() - i * 86_400_000);
    const key = dt.toISOString().slice(0, 10);
    heatmapDays.set(key, {
      date: key,
      label: dt.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        timeZone: "UTC",
      }),
      checks: 0,
      failures: 0,
      incidents: 0,
    });
  }
  for (const p of probeRows) {
    const dayKey = p.checkedAt.toISOString().slice(0, 10);
    const cell = heatmapDays.get(dayKey);
    if (cell) {
      cell.checks++;
      if (!p.ok) cell.failures++;
    }
  }
  for (const inc of recentIncRows) {
    const dayKey = inc.detectedAt.toISOString().slice(0, 10);
    const cell = heatmapDays.get(dayKey);
    if (cell) cell.incidents++;
  }
  const heatmap = Array.from(heatmapDays.values()).map((c) => ({
    ...c,
    uptimePct:
      c.checks > 0 ? Number((((c.checks - c.failures) / c.checks) * 100).toFixed(1)) : null,
  }));

  // Database telemetry & quota runway forecasting
  const dbServices = svcRows
    .filter((s) => s.kind === "database" || DATABASE_PROVIDERS.includes(s.provider as ProviderId))
    .map((s) => {
      const meta = (s.metadata ?? {}) as Record<string, unknown>;
      const snap = dbSnapByServiceId.get(s.id) ?? {};
      const computeSecUsed = numOrNull(meta.computeTimeSeconds) ?? numOrNull(meta.activeTimeSeconds);
      const computeSecLimit = numOrNull(meta.computeLimitSeconds) ?? numOrNull(meta.activeTimeLimitSeconds);
      const computeHoursUsed =
        computeSecUsed !== null ? Number((computeSecUsed / 3600).toFixed(2)) : null;
      const computeHoursLimit =
        computeSecLimit !== null && computeSecLimit > 0
          ? Number((computeSecLimit / 3600).toFixed(2))
          : null;
      const storageBytes =
        numOrNull(meta.storageBytes) ??
        (typeof snap.storageMb === "number" ? snap.storageMb * 1024 * 1024 : null);
      const storageLimitBytes = numOrNull(meta.storageLimitBytes);
      const transferBytes = numOrNull(meta.dataTransferBytes);
      const transferLimitBytes = numOrNull(meta.dataTransferLimitBytes);
      const activeConnections = numOrNull(snap.activeConnections);
      const maxConnections = numOrNull(snap.maxConnections);
      const cacheHitRatioPct = numOrNull(snap.cacheHitRatioPct);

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
      const maxRatio = ratios.length > 0 ? Math.max(...ratios) : null;
      const quotaPct = maxRatio !== null ? Math.min(100, Math.round(maxRatio * 100)) : null;

      // Project remaining days until compute limit using current billing-month pace
      let projectedDaysToLimit: number | null = null;
      if (
        computeHoursUsed !== null &&
        computeHoursLimit &&
        computeHoursLimit > 0 &&
        computeHoursUsed > 0
      ) {
        if (computeHoursUsed >= computeHoursLimit) {
          projectedDaysToLimit = 0;
        } else {
          const dayOfMonth = Math.max(1, new Date().getUTCDate());
          const dailyBurn = computeHoursUsed / dayOfMonth;
          if (dailyBurn > 0) {
            projectedDaysToLimit = Number(
              ((computeHoursLimit - computeHoursUsed) / dailyBurn).toFixed(1),
            );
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
        storageBytes,
        storageLimitBytes,
        transferBytes,
        transferLimitBytes,
        activeConnections,
        maxConnections,
        cacheHitRatioPct,
        quotaPct,
        projectedDaysToLimit,
      };
    });

  // Cache / Redis telemetry
  const cacheServices = svcRows
    .filter((s) => s.kind === "cache" || CACHE_PROVIDERS.includes(s.provider as ProviderId))
    .map((s) => {
      const meta = (s.metadata ?? {}) as Record<string, unknown>;
      const snap = cacheSnapByServiceId.get(s.id) ?? {};
      return {
        serviceId: s.id,
        serviceName: s.name,
        provider: s.provider as ProviderId,
        status: s.status,
        statusCode: strOrNull(meta.healthCode),
        statusReason: strOrNull(meta.healthReason),
        hitRatioPct: numOrNull(snap.hitRatePct),
        throughputOps: numOrNull(snap.commands),
        latencyP50Ms: numOrNull(snap.latencyP50Ms),
        latencyP99Ms: numOrNull(snap.latencyP99Ms),
        memoryBytes: numOrNull(snap.storageBytes) ?? numOrNull(meta.currentStorage),
        maxMemoryBytes: numOrNull(meta.maxDataSize),
        monthlyRequests: numOrNull(snap.monthlyRequests),
        monthlyBudgetUsd: numOrNull(meta.budget),
        monthlyBillingUsd: numOrNull(meta.monthlyBilling),
      };
    });

  // Jobs per-function breakdown (derived from Inngest / Trigger.dev synced run deployments)
  type JobFnAcc = {
    name: string;
    provider: ProviderId;
    runs: number;
    failed: number;
    retried: number;
    durations: number[];
  };
  const jobFnMap = new Map<string, JobFnAcc>();
  for (const dep of depRows) {
    if (dep.provider !== "inngest" && dep.provider !== "trigger_dev") continue;
    hasJobsData = true;
    const fnName = (dep.commitMessage ?? "job").replace(/^Run\s+/i, "").trim() || "job";
    const key = `${dep.provider}:${fnName}`;
    let cur = jobFnMap.get(key);
    if (!cur) {
      cur = {
        name: fnName,
        provider: dep.provider as ProviderId,
        runs: 0,
        failed: 0,
        retried: 0,
        durations: [],
      };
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

    // Also fill job buckets if analytics_snapshots didn't already populate them
    if (jobsCompletedTotal + jobsFailedTotal + jobsRetriedTotal === 0) {
      const bKey = bucketKeyForDate(dep.startedAt, range);
      const jb = jobBuckets.get(bKey);
      if (jb) {
        if (dep.status === "ready") jb.completed++;
        else if (dep.status === "error") jb.failed++;
        else if (dep.status === "building" || dep.status === "queued") jb.retried++;
      }
    }
  }

  const jobFunctions = Array.from(jobFnMap.values())
    .map((f) => {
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
      };
    })
    .sort((a, b) => b.failed - a.failed || b.runs - a.runs)
    .slice(0, 15);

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

  // Deduplicate latest spend snapshot per (provider, projectId)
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

  // Build deterministic Risk Radar (real evidence-backed alerts & burn forecasts)
  const riskRadar: RiskRadarItem[] = [];

  for (const inc of openIncRows.slice(0, 5)) {
    const svc = inc.serviceId ? svcById.get(inc.serviceId) : null;
    const proj = inc.projectId ? projectById.get(inc.projectId) : null;
    riskRadar.push({
      id: `inc:${inc.id}`,
      severity: inc.severity === "critical" ? "critical" : "warning",
      category: "incident",
      projectId: inc.projectId,
      projectName: proj?.name ?? null,
      serviceId: inc.serviceId,
      serviceName: svc?.name ?? null,
      title: inc.title,
      detail: inc.summary || "Open production incident detected across synced provider health.",
      metricBadge: inc.severity === "critical" ? "Critical" : "Open",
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
            ? `Currently at ${db.quotaPct}% utilization — projected to exhaust in ~${db.projectedDaysToLimit} days at current burn rate.`
            : `Database utilization reached ${db.quotaPct}% of its active plan quota.`,
        metricBadge:
          db.projectedDaysToLimit !== null && db.projectedDaysToLimit > 0
            ? `${db.quotaPct}% · ~${db.projectedDaysToLimit}d left`
            : `${db.quotaPct}% used`,
      });
    }
  }

  for (const cache of cacheServices) {
    const svc = svcById.get(cache.serviceId);
    const proj = svc?.projectId ? projectById.get(svc.projectId) : null;
    if (
      cache.monthlyBudgetUsd &&
      cache.monthlyBudgetUsd > 0 &&
      cache.monthlyBillingUsd !== null &&
      cache.monthlyBillingUsd / cache.monthlyBudgetUsd >= 0.8
    ) {
      const pct = Math.round((cache.monthlyBillingUsd / cache.monthlyBudgetUsd) * 100);
      riskRadar.push({
        id: `cache-budget:${cache.serviceId}`,
        severity: pct >= 100 ? "critical" : "warning",
        category: "cache",
        projectId: svc?.projectId ?? null,
        projectName: proj?.name ?? null,
        serviceId: cache.serviceId,
        serviceName: cache.serviceName,
        title: `${cache.serviceName} nearing monthly budget cap`,
        detail: `Upstash Redis billing reached $${cache.monthlyBillingUsd.toFixed(2)} of $${cache.monthlyBudgetUsd.toFixed(2)} cap.`,
        metricBadge: `${pct}% cap`,
      });
    } else if (cache.hitRatioPct !== null && cache.hitRatioPct < 65 && (cache.throughputOps ?? 0) > 50) {
      riskRadar.push({
        id: `cache-hit:${cache.serviceId}`,
        severity: "warning",
        category: "cache",
        projectId: svc?.projectId ?? null,
        projectName: proj?.name ?? null,
        serviceId: cache.serviceId,
        serviceName: cache.serviceName,
        title: `Low cache hit ratio on ${cache.serviceName}`,
        detail: `Hit ratio dropped to ${cache.hitRatioPct}% — inspect cache TTLs and key cardinality to reduce DB load.`,
        metricBadge: `${cache.hitRatioPct}% hit`,
      });
    }
  }

  for (const ep of endpoints) {
    if (ep.count5xx > 0 && ep.errorRatePct >= 1) {
      const svc = svcById.get(ep.serviceId);
      const proj = svc?.projectId ? projectById.get(svc.projectId) : null;
      riskRadar.push({
        id: `ep-5xx:${ep.serviceId}:${ep.method}:${ep.routePattern}`,
        severity: ep.errorRatePct >= 5 ? "critical" : "warning",
        category: "api",
        projectId: svc?.projectId ?? null,
        projectName: proj?.name ?? null,
        serviceId: ep.serviceId,
        serviceName: ep.serviceName,
        title: `5xx errors on ${ep.method} ${ep.routePattern}`,
        detail: `${ep.count5xx} server error${ep.count5xx === 1 ? "" : "s"} (${ep.errorRatePct}% error rate across ${ep.requestCount} requests).`,
        metricBadge: `${ep.errorRatePct}% err`,
      });
      break;
    }
  }

  for (const ep of endpoints) {
    if (ep.p95Ms !== null && ep.p95Ms >= 800 && ep.requestCount >= 3) {
      const svc = svcById.get(ep.serviceId);
      const proj = svc?.projectId ? projectById.get(svc.projectId) : null;
      riskRadar.push({
        id: `ep-slow:${ep.serviceId}:${ep.method}:${ep.routePattern}`,
        severity: ep.p95Ms >= 2000 ? "critical" : "warning",
        category: "api",
        projectId: svc?.projectId ?? null,
        projectName: proj?.name ?? null,
        serviceId: ep.serviceId,
        serviceName: ep.serviceName,
        title: `High tail latency on ${ep.method} ${ep.routePattern}`,
        detail: `p95 latency reached ${ep.p95Ms}ms across ${ep.requestCount} observed requests.`,
        metricBadge: `p95 ${Math.round(ep.p95Ms)}ms`,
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

  // Services health
  const onlineServices = svcRows.filter((s) => s.status === "healthy").length;

  // Compute aggregated HTTP KPIs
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

  // Per-project breakdown for the All-Projects Dashboard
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
      const pSnaps = snapRows.filter(
        (s) => s.projectId === proj.id || (s.serviceId && pSvcIds.has(s.serviceId)),
      );
      const pSpend = Array.from(latestSpendByKey.values()).filter((s) => s.projectId === proj.id);
      const pProbes = probesInRange.filter(
        (p) => p.projectId === proj.id || pSvcIds.has(p.serviceId),
      );
      const pEndpoints = endpointRows.filter(
        (e) => e.projectId === proj.id || pSvcIds.has(e.serviceId),
      );

      const pReady = pDeps.filter((d) => d.status === "ready").length;
      const pTerm = pDeps.filter((d) => d.status === "ready" || d.status === "error").length;
      const pTraffic = pSnaps.filter((s) => s.category === "traffic");
      const pErrors = pSnaps.filter((s) => s.category === "errors");
      const pUptime = pSnaps.filter((s) => s.category === "uptime");
      const pHttp = pSnaps.filter((s) => s.category === "http");

      const pReqTotal = pHttp.reduce((s, r) => s + Number((r.metrics ?? {}).requests ?? 0), 0);
      const pHttpErrs = pHttp.reduce(
        (s, r) => s + Number((r.metrics ?? {}).count4xx ?? 0) + Number((r.metrics ?? {}).count5xx ?? 0),
        0,
      );
      const pLatVals = [
        ...pEndpoints.map((e) => e.p95Ms).filter((v): v is number => typeof v === "number" && v > 0),
        ...pProbes.map((p) => p.ttfbMs).filter((v): v is number => typeof v === "number" && v > 0),
      ];
      const pSyntheticUptime =
        pProbes.length > 0
          ? Number(((pProbes.filter((p) => p.ok).length / pProbes.length) * 100).toFixed(2))
          : null;
      const pBetterStackUptime =
        pUptime.length > 0
          ? Number(
              (
                pUptime.reduce((s, r) => s + Number((r.metrics ?? {}).uptimePct ?? 0), 0) /
                pUptime.length
              ).toFixed(2),
            )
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
        pageviews:
          pTraffic.length > 0
            ? pTraffic.reduce((s, r) => s + Number((r.metrics ?? {}).pageviews ?? 0), 0)
            : null,
        errorEvents:
          pErrors.length > 0
            ? pErrors.reduce((s, r) => s + Number((r.metrics ?? {}).errorCount ?? 0), 0)
            : null,
        uptimePct: pBetterStackUptime ?? pSyntheticUptime,
        spendCents:
          pSpend.length > 0 ? pSpend.reduce((s, r) => s + r.amountCents, 0) : null,
        requests: pReqTotal > 0 ? pReqTotal : null,
        p95Ms: pLatVals.length > 0 ? Math.round(Math.max(...pLatVals)) : null,
        errorRatePct:
          pReqTotal > 0 ? Number(((pHttpErrs / pReqTotal) * 100).toFixed(1)) : null,
        quotaRiskPct: pDbQuotas.length > 0 ? Math.max(...pDbQuotas) : null,
      });
    }
  }

  const effectiveUptimePct =
    uptimeSamples > 0
      ? Number((uptimeSum / uptimeSamples).toFixed(2))
      : syntheticAvailabilityPct;

  return {
    scope: projectId ? "project" : "organization",
    organizationId,
    projectId,
    range,
    generatedAt: new Date().toISOString(),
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
        uptimePct:
          pt.uptimeCount > 0 ? Number((pt.uptimeSum / pt.uptimeCount).toFixed(2)) : null,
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
        httpTotalReq > 0 ? Number((httpTotalReq / (daysInRange * 24 * 60)).toFixed(2)) : null,
      errorRatePct:
        httpTotalReq > 0 ? Number(((httpErrCount / httpTotalReq) * 100).toFixed(2)) : null,
      count2xx: http2xx,
      count4xx: http4xx,
      count5xx: http5xx,
      p50Ms: httpAvgP50,
      p95Ms: httpPeakP95,
      p99Ms: httpPeakP99,
      cacheHitRatioPct:
        httpCachedBase > 0 ? Number(((httpCachedReq / httpCachedBase) * 100).toFixed(1)) : null,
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
      hasData: hasDbSnapData || dbServices.length > 0,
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
      hasData: hasCacheSnapData || cacheServices.length > 0,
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
          hitRatioPct:
            total > 0
              ? Number(((pt.hits / total) * 100).toFixed(1))
              : pt.hitPctCount > 0
                ? Number((pt.hitPctSum / pt.hitPctCount).toFixed(1))
                : null,
          latencyP50Ms:
            pt.p50Count > 0 ? Number((pt.p50Sum / pt.p50Count).toFixed(2)) : null,
          latencyP99Ms: pt.p99Has ? Number(pt.p99Max.toFixed(2)) : null,
        };
      }),
    },
    jobs: {
      hasData: hasJobsData || connectedJobs.length > 0,
      providers: connectedJobs,
      totalRuns: effectiveJobTotal,
      failedRuns: effectiveJobFailed,
      retriedRuns: effectiveJobRetried,
      failureRatePct:
        effectiveJobTotal > 0
          ? Number(((effectiveJobFailed / effectiveJobTotal) * 100).toFixed(1))
          : null,
      p95DurationMs:
        jobP95Values.length > 0 ? Math.round(Math.max(...jobP95Values)) : null,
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
        memValues.length > 0
          ? Math.round(memValues.reduce((a, b) => a + b, 0) / memValues.length)
          : null,
      peakMemoryMb: memValues.length > 0 ? Math.round(Math.max(...memValues)) : null,
      series: Array.from(computeBuckets.values()).map((pt) => ({
        bucket: pt.bucket,
        label: pt.label,
        cpuPct: pt.cpuCount > 0 ? Number((pt.cpuSum / pt.cpuCount).toFixed(1)) : null,
        memoryMb: pt.memCount > 0 ? Math.round(pt.memSum / pt.memCount) : null,
      })),
    },
    riskRadar: riskRadar.slice(0, 8),
    projectBreakdown,
  };
}

export function createAnalyticsRouter(api: ApiServices) {
  const router = new Hono<{ Variables: ApiEnvVariables }>();

  router.get("/summary", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const parsedRange = AnalyticsRangeSchema.safeParse(c.req.query("range") ?? "7d");
    const range: AnalyticsRange = parsedRange.success ? parsedRange.data : "7d";
    const projectId = c.req.query("projectId")?.trim() || null;

    // Kick off non-blocking background analytics sync (guarded by 5-min Redis cooldown)
    void syncOrganizationAnalytics(api, actor.organizationId, { force: false });

    const summary = await computeAnalyticsSummary(
      api,
      actor.organizationId,
      range,
      projectId,
    );
    return c.json(summary);
  });

  router.post("/refresh", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const parsedRange = AnalyticsRangeSchema.safeParse(c.req.query("range") ?? "7d");
    const range: AnalyticsRange = parsedRange.success ? parsedRange.data : "7d";
    const projectId = c.req.query("projectId")?.trim() || null;

    const syncResult = await syncOrganizationAnalytics(api, actor.organizationId, {
      force: true,
    });
    const summary = await computeAnalyticsSummary(
      api,
      actor.organizationId,
      range,
      projectId,
    );
    return c.json({ sync: syncResult, summary });
  });

  return router;
}
