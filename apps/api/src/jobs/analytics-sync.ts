import { randomUUID } from "node:crypto";
import { getConnector, type SyncedService } from "@stepfield/connectors";
import type { ProviderId } from "@stepfield/contracts";
import {
  deployments,
  incidents,
  projects,
  projectServices,
  providerConnections,
  services,
  spendSnapshots,
  syntheticProbes,
} from "@stepfield/db/schema";
import { and, desc, eq, gte, inArray, ne } from "@stepfield/db/operators";
import {
  detectTelemetrySpikes,
  extractLogBatchDedupeKeys,
  normalizeConnectorSamples,
  normalizeLogBatch,
  queryMetricRanges,
  type VmSeriesResult,
  type DetectedSpike,
  type NormalizedLogEvent,
  type NormalizedMetricPoint,
  type NormalizedRouteEvent,
  type PendingHttpRequest,
  type ServiceLookupMeta,
  type ServiceSpikeMetricsInput,
} from "@stepfield/telemetry";
import type { ApiServices } from "../context";
import { makeStreamEvent } from "../events";
import { getOrgPlanContext } from "../lib/billing";
import { getFreshCredentials } from "../lib/credentials";
import { enforceLogIngestionQuota } from "../lib/log-quota";
import { syncConnectionSpend } from "../lib/spend-sync";
import { reconcileServiceHealthIncident, upsertScopedDeployment } from "./processor";
import { runOrganizationSyntheticProbes } from "./synthetic-probes";

const MANUAL_COOLDOWN_SEC = 10;
const LOG_COLLECT_PROVIDERS = new Set<ProviderId>([
  "coolify",
  "vercel",
  "render",
  "railway",
  "fly",
  "supabase",
]);
const DEPLOY_POLL_PROVIDERS = new Set<ProviderId>([
  "github",
  "vercel",
  "render",
  "railway",
  "fly",
  "coolify",
  "netlify",
]);

function readPollIntervalSeconds(rawSettings: unknown): number {
  if (!rawSettings || typeof rawSettings !== "object") return 30;
  const val = (rawSettings as Record<string, unknown>).pollIntervalSeconds;
  if (val === 30 || val === 60 || val === 120 || val === 300 || val === 600) {
    return val;
  }
  return 30;
}

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/**
 * Reconciles detected telemetry spikes against `incidents` (`source = "telemetry_spike"`),
 * correlating spikes with the most recent deployment within 60 minutes and auto-resolving
 * spikes once metrics recover.
 */
async function reconcileTelemetrySpikeIncidents(
  api: ApiServices,
  organizationId: string,
  spikes: readonly DetectedSpike[],
): Promise<{ opened: number; resolved: number }> {
  const openRows = await api.db
    .select()
    .from(incidents)
    .where(
      and(
        eq(incidents.organizationId, organizationId),
        eq(incidents.source, "telemetry_spike"),
        ne(incidents.status, "resolved"),
      ),
    );

  const recentWindow = new Date(Date.now() - 60 * 60_000);
  const recentDeps =
    spikes.length > 0
      ? await api.db
          .select()
          .from(deployments)
          .where(
            and(
              eq(deployments.organizationId, organizationId),
              gte(deployments.startedAt, recentWindow),
            ),
          )
          .orderBy(desc(deployments.startedAt))
          .limit(50)
      : [];

  const openByKey = new Map<string, typeof openRows[number]>();
  for (const row of openRows) {
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    const key = typeof meta.spikeKey === "string" ? meta.spikeKey : null;
    if (key) openByKey.set(key, row);
  }

  const activeKeys = new Set(spikes.map((s) => s.key));
  const now = new Date();
  let opened = 0;
  let resolved = 0;
  const newlyOpened: DetectedSpike[] = [];

  // Zero-false-positive grace guard: skip opening new spike incidents for newly created
  // projects (< 15 min old) or projects currently running historical backfill.
  const spikeProjectIds = Array.from(
    new Set(spikes.map((s) => s.projectId).filter((id): id is string => Boolean(id))),
  );
  const suppressedProjects = new Set<string>();
  if (spikeProjectIds.length > 0) {
    const [projRows, bfFlags] = await Promise.all([
      api.db
        .select({ id: projects.id, createdAt: projects.createdAt })
        .from(projects)
        .where(eq(projects.organizationId, organizationId)),
      Promise.all(
        spikeProjectIds.map((pid) =>
          api.redis
            .get(`telemetry:project-backfill:${pid}`)
            .then((raw) => ({ pid, raw }))
            .catch(() => ({ pid, raw: null })),
        ),
      ),
    ]);
    const graceCutoffMs = Date.now() - 15 * 60_000;
    for (const p of projRows) {
      if (p.createdAt.getTime() > graceCutoffMs) suppressedProjects.add(p.id);
    }
    for (const { pid, raw } of bfFlags) {
      if (!raw) continue;
      try {
        if ((JSON.parse(raw) as { state?: string }).state === "running") {
          suppressedProjects.add(pid);
        }
      } catch {
        // ignore malformed status payload
      }
    }
  }

  for (const spike of spikes) {
    if (spike.projectId && suppressedProjects.has(spike.projectId)) continue;
    const matchedDep =
      recentDeps.find((d) => d.serviceId === spike.serviceId) ??
      (spike.projectId ? recentDeps.find((d) => d.projectId === spike.projectId) : undefined);

    const existing = openByKey.get(spike.key);
    const meta = {
      spikeKey: spike.key,
      category: spike.category,
      provider: spike.provider,
      metricName: spike.metricName,
      currentValue: spike.currentValue,
      baselineValue: spike.baselineValue,
      unit: spike.unit,
      badge: spike.badge,
      routePattern: spike.routePattern ?? null,
      method: spike.method ?? null,
    };

    if (existing) {
      await api.db
        .update(incidents)
        .set({
          severity: spike.severity,
          title: spike.title,
          summary: spike.summary,
          rootCauseCommitSha: existing.rootCauseCommitSha ?? matchedDep?.commitSha ?? null,
          deploymentId: existing.deploymentId ?? matchedDep?.id ?? null,
          metadata: meta,
          updatedAt: now,
        })
        .where(eq(incidents.id, existing.id));
    } else {
      await api.db.insert(incidents).values({
        id: randomUUID(),
        organizationId,
        projectId: spike.projectId,
        serviceId: spike.serviceId,
        deploymentId: matchedDep?.id ?? null,
        severity: spike.severity,
        status: "open",
        title: spike.title,
        summary: matchedDep?.commitSha
          ? `${spike.summary} Started shortly after deploy ${matchedDep.commitSha.slice(0, 7)}.`
          : spike.summary,
        rootCauseCommitSha: matchedDep?.commitSha ?? null,
        source: "telemetry_spike",
        metadata: meta,
        detectedAt: now,
        updatedAt: now,
      });
      opened++;
      newlyOpened.push(spike);
    }
  }

  for (const [key, row] of openByKey.entries()) {
    if (!activeKeys.has(key)) {
      await api.db
        .update(incidents)
        .set({ status: "resolved", resolvedAt: now, updatedAt: now })
        .where(eq(incidents.id, row.id));
      resolved++;
    }
  }

  if (opened > 0 || resolved > 0) {
    api.events.publish(
      makeStreamEvent(organizationId, "incident.updated", { opened, resolved }),
    );
  }

  // Send concise email alerts for newly opened spikes when project settings opt in
  if (newlyOpened.length > 0 && api.emailSender) {
    try {
      const orgProjects = await api.db
        .select({ id: projects.id, name: projects.name, settings: projects.settings })
        .from(projects)
        .where(eq(projects.organizationId, organizationId));
      const projectMeta = new Map(orgProjects.map((p) => [p.id, p]));
      for (const spike of newlyOpened) {
        if (!spike.projectId) continue;
        const proj = projectMeta.get(spike.projectId);
        if (!proj) continue;
        const settings = (proj.settings ?? {}) as Record<string, unknown>;
        if (settings.notifyOnSpikes === false) continue;
        const to =
          typeof settings.defaultNotificationEmail === "string"
            ? settings.defaultNotificationEmail.trim()
            : "";
        if (!to || !to.includes("@")) continue;
        const guardKey = `alerts:spike-email:${proj.id}:${spike.key}`;
        const canSend = await api.redis
          .set(guardKey, "1", "EX", 900, "NX")
          .then((r) => r === "OK")
          .catch(() => false);
        if (!canSend) continue;
        const subject = `Stepfield spike alert · ${proj.name} · ${spike.title}`;
        const text = `Stepfield detected a ${spike.severity} spike in ${proj.name}: ${spike.title}. ${spike.summary}`;
        await api.emailSender
          .sendRendered({
            to,
            email: {
              subject,
              text,
              html: `<p>${escapeHtml(text)}</p>`,
            },
          })
          .catch(() => undefined);
      }
    } catch {
      // Non-fatal
    }
  }

  return { opened, resolved };
}

/**
 * Queries VictoriaMetrics + ClickHouse for the latest 24h series and evaluates
 * statistical + saturation spike rules for all active services in an org.
 */
async function runSpikeDetectionForOrg(
  api: ApiServices,
  organizationId: string,
  orgSvcs: ReadonlyArray<typeof services.$inferSelect>,
  primaryProjectByService: ReadonlyMap<string, string>,
): Promise<{ detected: number; opened: number; resolved: number }> {
  if (orgSvcs.length === 0) return { detected: 0, opened: 0, resolved: 0 };
  const vmConfigured = api.telemetry.vm.isConfigured();
  const chConfigured = api.telemetry.clickhouse.isConfigured();
  if (!vmConfigured && !chConfigured) return { detected: 0, opened: 0, resolved: 0 };

  const now = new Date();
  const nowMs = now.getTime();
  const lookbackStartMs = nowMs - 6 * 3_600_000;
  const serviceIds = orgSvcs.map((s) => s.id);

  function valuesByService(res: VmSeriesResult[]) {
    const map = new Map<string, number[]>();
    for (const s of res) {
      const sid = s.metric.service_id;
      if (!sid) continue;
      map.set(
        sid,
        s.values.map(([, v]) => v),
      );
    }
    return map;
  }

  const [ranges, routeStats, orgProjectRows, recentProbes] = await Promise.all([
    queryMetricRanges(
      vmConfigured ? api.telemetry.vm : null,
      { orgId: organizationId, serviceIds, startMs: lookbackStartMs, endMs: nowMs, stepSeconds: 300 },
      {
        cpu: "sf_compute_cpu_pct",
        memPct: "sf_compute_memory_pct",
        diskPct: "sf_compute_disk_pct",
        dbCpu: "sf_db_cpu_pct",
        dbMemPct: "sf_db_memory_pct",
        dbConn: "sf_db_connections_active",
        dbConnMax: "sf_db_connections_max",
        dbStorage: "sf_db_storage_bytes",
        dbHit: "sf_db_cache_hit_pct",
        dbDeadlock: "sf_db_deadlocks",
        dbReplLag: "sf_db_replication_lag_bytes",
        dbTxid: "sf_db_txid_exhaustion_pct",
        cacheHit: "sf_cache_hit_pct",
        cacheOps: "sf_cache_ops",
        cacheP99: "sf_cache_latency_p99_ms",
        cacheMem: "sf_cache_memory_bytes",
        cacheLimit: "sf_cache_memory_limit_bytes",
        jobsCompleted: "sf_jobs_completed",
        jobsFailed: "sf_jobs_failed",
        jobsQueued: "sf_jobs_queued",
        jobsP95: "sf_jobs_p95_ms",
        http5xx: "sf_http_5xx",
      },
    ),
    chConfigured
      ? api.telemetry.clickhouse
          .queryRouteStats({
            orgId: organizationId,
            serviceIds,
            since: new Date(nowMs - 3_600_000),
            until: now,
            baselineSince: new Date(nowMs - 25 * 3_600_000),
            limit: 30,
          })
          .catch(() => [])
      : Promise.resolve([]),
    api.db
      .select({ id: projects.id, settings: projects.settings })
      .from(projects)
      .where(eq(projects.organizationId, organizationId)),
    api.db
      .select({
        serviceId: syntheticProbes.serviceId,
        ok: syntheticProbes.ok,
        ttfbMs: syntheticProbes.ttfbMs,
        sslDaysRemaining: syntheticProbes.sslDaysRemaining,
      })
      .from(syntheticProbes)
      .where(
        and(
          eq(syntheticProbes.organizationId, organizationId),
          gte(syntheticProbes.checkedAt, new Date(nowMs - 2 * 3_600_000)),
        ),
      )
      .orderBy(desc(syntheticProbes.checkedAt))
      .limit(200),
  ]);

  const cpuMap = valuesByService(ranges.cpu);
  const memPctMap = valuesByService(ranges.memPct);
  const diskPctMap = valuesByService(ranges.diskPct);
  const dbCpuMap = valuesByService(ranges.dbCpu);
  const dbMemPctMap = valuesByService(ranges.dbMemPct);
  const dbConnMap = valuesByService(ranges.dbConn);
  const dbConnMaxMap = valuesByService(ranges.dbConnMax);
  const dbStorageMap = valuesByService(ranges.dbStorage);
  const dbHitMap = valuesByService(ranges.dbHit);
  const dbDeadlockMap = valuesByService(ranges.dbDeadlock);
  const dbReplLagMap = valuesByService(ranges.dbReplLag);
  const dbTxidMap = valuesByService(ranges.dbTxid);
  const cacheHitMap = valuesByService(ranges.cacheHit);
  const cacheOpsMap = valuesByService(ranges.cacheOps);
  const cacheP99Map = valuesByService(ranges.cacheP99);
  const cacheMemMap = valuesByService(ranges.cacheMem);
  const cacheLimitMap = valuesByService(ranges.cacheLimit);
  const jobsCompletedMap = valuesByService(ranges.jobsCompleted);
  const jobsFailedMap = valuesByService(ranges.jobsFailed);
  const jobsQueuedMap = valuesByService(ranges.jobsQueued);
  const jobsP95Map = valuesByService(ranges.jobsP95);
  const http5xxMap = valuesByService(ranges.http5xx);

  const projectThresholds = new Map<string, Record<string, unknown>>();
  for (const p of orgProjectRows) {
    const s = (p.settings ?? {}) as Record<string, unknown>;
    if (s.alertThresholds && typeof s.alertThresholds === "object") {
      projectThresholds.set(p.id, s.alertThresholds as Record<string, unknown>);
    }
  }

  const probesBySvc = new Map<
    string,
    { latestTtfbMs: number | null; sslDays: number | null; consecutiveFailures: number; countingFails: boolean }
  >();
  for (const p of recentProbes) {
    const cur = probesBySvc.get(p.serviceId) ?? {
      latestTtfbMs: p.ttfbMs,
      sslDays: p.sslDaysRemaining,
      consecutiveFailures: 0,
      countingFails: true,
    };
    if (cur.countingFails) {
      if (!p.ok) cur.consecutiveFailures += 1;
      else cur.countingFails = false;
    }
    probesBySvc.set(p.serviceId, cur);
  }

  const lastVal = (m: Map<string, number[]>, sid: string): number | null => {
    const arr = m.get(sid);
    return arr && arr.length > 0 ? arr[arr.length - 1]! : null;
  };
  const sumVal = (m: Map<string, number[]>, sid: string): number | null => {
    const arr = m.get(sid);
    return arr && arr.length > 0 ? arr.reduce((a, b) => a + b, 0) : null;
  };

  const spikeInputs: ServiceSpikeMetricsInput[] = orgSvcs.map((svc) => {
    const mem = lastVal(cacheMemMap, svc.id);
    const lim = lastVal(cacheLimitMap, svc.id);
    const cacheMemPct = mem !== null && lim !== null && lim > 0 ? (mem / lim) * 100 : null;
    const meta = (svc.metadata ?? {}) as Record<string, unknown>;
    const rawStorageLimit = meta.storageLimitBytes ?? meta.maxStorageBytes;
    const dbStorageLimitBytes =
      typeof rawStorageLimit === "number" && Number.isFinite(rawStorageLimit)
        ? rawStorageLimit
        : null;
    const pid = svc.projectId ?? primaryProjectByService.get(svc.id) ?? null;
    const probe = probesBySvc.get(svc.id);
    return {
      serviceId: svc.id,
      serviceName: svc.name,
      provider: svc.provider as ProviderId,
      projectId: pid,
      kind: svc.kind,
      cpuPctSeries: cpuMap.get(svc.id),
      memoryPctSeries: memPctMap.get(svc.id),
      diskPctLatest: lastVal(diskPctMap, svc.id),
      dbCpuPctSeries: dbCpuMap.get(svc.id),
      dbMemoryPctSeries: dbMemPctMap.get(svc.id),
      dbConnectionsActive: lastVal(dbConnMap, svc.id),
      dbConnectionsMax: lastVal(dbConnMaxMap, svc.id),
      dbStorageBytes: lastVal(dbStorageMap, svc.id),
      dbStorageLimitBytes,
      dbCacheHitPct: lastVal(dbHitMap, svc.id),
      dbDeadlocks: lastVal(dbDeadlockMap, svc.id),
      dbReplicationLagBytes: lastVal(dbReplLagMap, svc.id),
      dbTxidExhaustionPct: lastVal(dbTxidMap, svc.id),
      cacheHitPct: lastVal(cacheHitMap, svc.id),
      cacheOpsLatest: lastVal(cacheOpsMap, svc.id),
      cacheLatencyP99Ms: lastVal(cacheP99Map, svc.id),
      cacheMemoryPct: cacheMemPct,
      jobsCompleted: sumVal(jobsCompletedMap, svc.id),
      jobsFailed: sumVal(jobsFailedMap, svc.id),
      jobsQueued: lastVal(jobsQueuedMap, svc.id),
      jobsP95Ms: lastVal(jobsP95Map, svc.id),
      syntheticTtfbMs: probe?.latestTtfbMs ?? null,
      sslDaysRemaining: probe?.sslDays ?? null,
      probeFailureCount: probe?.consecutiveFailures ?? null,
      http5xxSeries: http5xxMap.get(svc.id),
      thresholds: pid ? projectThresholds.get(pid) ?? null : null,
    };
  });

  const spikes = detectTelemetrySpikes({
    services: spikeInputs,
    routes: routeStats,
    now,
  });

  const reconciled = await reconcileTelemetrySpikeIncidents(api, organizationId, spikes);
  return { detected: spikes.length, ...reconciled };
}

/**
 * Plan-aware telemetry ingestion across all connected providers for an organization:
 *  - Pulls provider CPU/memory/disk/network/DB/cache/HTTP metrics -> VictoriaMetrics
 *  - Pulls incremental redacted logs + HTTP route events -> ClickHouse (per-row plan TTL)
 *  - Runs read-only synthetic edge probes -> Postgres + VictoriaMetrics
 *  - Runs statistical & saturation spike detection -> Postgres `incidents` + SSE
 */
export async function syncOrganizationAnalytics(
  api: ApiServices,
  organizationId: string,
  options?: { force?: boolean; days?: number; projectId?: string | null },
): Promise<{
  ok: boolean;
  metricsWritten: number;
  logsWritten: number;
  routeEventsWritten: number;
  duplicatesSkipped: number;
  spendUpserted: number;
  probesRecorded: number;
  spikesDetected: number;
  providerErrors: Array<{ provider: ProviderId; message: string }>;
  providerNotes: Array<{ provider: ProviderId; message: string }>;
  /** Legacy response alias kept for console compatibility */
  snapshotsUpserted: number;
  endpointsUpserted: number;
  skipped?: boolean;
}> {
  const planCtx = await getOrgPlanContext(api.db, organizationId);
  const entitlements = planCtx.entitlements;

  const activeProjects = await api.db
    .select({ id: projects.id, settings: projects.settings })
    .from(projects)
    .where(and(eq(projects.organizationId, organizationId), eq(projects.status, "active")));
  const targetProjects = options?.projectId
    ? activeProjects.filter((p) => p.id === options.projectId)
    : activeProjects;
  const planFloorSec = Math.max(30, entitlements.telemetryPollIntervalMinutes * 60);
  const intervals = targetProjects.map((p) => readPollIntervalSeconds(p.settings));
  const projectPrefSec = intervals.length > 0 ? Math.min(...intervals) : planFloorSec;
  const effectivePollSec = Math.max(planFloorSec, Math.min(600, projectPrefSec));

  const scopeSuffix = options?.projectId ? `:${options.projectId}` : "";
  const cooldownKey = options?.force
    ? `telemetry:sync:manual:${organizationId}${scopeSuffix}`
    : `telemetry:sync:auto:${organizationId}`;
  const ttl = options?.force ? MANUAL_COOLDOWN_SEC : Math.max(25, effectivePollSec - 5);

  const acquired = await api.redis
    .set(cooldownKey, "1", "EX", ttl, "NX")
    .then((res) => res === "OK")
    .catch(() => true);

  if (!acquired) {
    return {
      ok: true,
      metricsWritten: 0,
      logsWritten: 0,
      routeEventsWritten: 0,
      duplicatesSkipped: 0,
      spendUpserted: 0,
      probesRecorded: 0,
      spikesDetected: 0,
      providerErrors: [],
      providerNotes: [],
      snapshotsUpserted: 0,
      endpointsUpserted: 0,
      skipped: true,
    };
  }

  const maxPlanDays = Math.min(30, entitlements.metricRetentionDays);
  const days = Math.max(1, Math.min(maxPlanDays, options?.days ?? 1));
  const until = new Date();
  const since = new Date(until.getTime() - days * 24 * 60 * 60 * 1000);

  const [conns, orgSvcs, mappedLinks, inFlightRows] = await Promise.all([
    api.db
      .select()
      .from(providerConnections)
      .where(
        and(
          eq(providerConnections.organizationId, organizationId),
          eq(providerConnections.status, "active"),
        ),
      ),
    api.db
      .select()
      .from(services)
      .where(eq(services.organizationId, organizationId)),
    api.db
      .select({ serviceId: projectServices.serviceId, projectId: projectServices.projectId })
      .from(projectServices)
      .where(eq(projectServices.organizationId, organizationId)),
    api.db
      .select({
        serviceId: deployments.serviceId,
        provider: deployments.provider,
      })
      .from(deployments)
      .where(
        and(
          eq(deployments.organizationId, organizationId),
          inArray(deployments.status, ["building", "queued"]),
        ),
      )
      .limit(50),
  ]);
  const inFlightProviders = new Set(inFlightRows.map((r) => r.provider as ProviderId));

  const primaryProjectByService = new Map<string, string>();
  const projectLinkedSvcIds = new Set<string>();
  for (const l of mappedLinks) {
    if (!primaryProjectByService.has(l.serviceId)) {
      primaryProjectByService.set(l.serviceId, l.projectId);
    }
    if (options?.projectId && l.projectId === options.projectId) {
      projectLinkedSvcIds.add(l.serviceId);
    }
  }

  // When refreshing a specific project, scope to services & providers belonging to that project
  // so manual refresh returns in ~3–5s instead of blocking on unrelated org providers.
  const scopedSvcs = options?.projectId
    ? orgSvcs.filter(
        (s) => s.projectId === options.projectId || projectLinkedSvcIds.has(s.id),
      )
    : orgSvcs;
  const scopedProviders = options?.projectId
    ? new Set(scopedSvcs.map((s) => s.provider))
    : null;
  const targetConns = scopedProviders
    ? conns.filter((c) => scopedProviders.has(c.provider))
    : conns;

  const allMetricPoints: NormalizedMetricPoint[] = [];
  const allLogEvents: NormalizedLogEvent[] = [];
  const allRouteEvents: NormalizedRouteEvent[] = [];
  const providerErrors: Array<{ provider: ProviderId; message: string }> = [];
  const providerNotes: Array<{ provider: ProviderId; message: string }> = [];
  let duplicatesSkipped = 0;
  let spendUpserted = 0;

  // Parallelize all provider connections cleanly so slow providers never serialize the whole org sync.
  await Promise.allSettled(
    targetConns.map(async (conn) => {
      const provider = conn.provider as ProviderId;
      const connector = getConnector(provider);
      const providerSvcs = scopedSvcs.filter((s) => s.provider === provider);
      const svcLookup = new Map<string, ServiceLookupMeta>();
      for (const s of providerSvcs) {
        svcLookup.set(s.externalId, {
          id: s.id,
          projectId: s.projectId ?? primaryProjectByService.get(s.id) ?? null,
          kind: s.kind,
        });
      }
      const resourceIds = providerSvcs.map((s) => s.externalId);

      const logEligibleKinds = new Set([
        "proxy",
        "api",
        "fullstack",
        "frontend",
        "worker",
        "db_proxy",
        "database",
        "cache",
        "queue",
      ]);
      const shouldCollectLogs =
        LOG_COLLECT_PROVIDERS.has(provider) &&
        providerSvcs.some(
          (s) =>
            Boolean(s.projectId || primaryProjectByService.has(s.id)) &&
            logEligibleKinds.has(s.kind),
        );

      const shouldPollDeployments =
        DEPLOY_POLL_PROVIDERS.has(provider) &&
        providerSvcs.some((s) => Boolean(s.projectId || primaryProjectByService.has(s.id)));

      if (!connector.fetchAnalytics && !connector.fetchSpend && !shouldCollectLogs && !shouldPollDeployments) {
        return;
      }

      let analyticsBlockedByGate = false;

      try {
        const creds = await getFreshCredentials(api, conn);

        // Live health recovery check: when refreshing manually OR when any service
        // on this connection is currently down/degraded (5m cooldown on auto-polls),
        // re-check connector.listResources so recovered services flip back to healthy
        // and open `service_health` incidents auto-resolve promptly.
        const hasUnhealthySvc = providerSvcs.some((s) => s.status !== "healthy");
        if (connector.listResources && (options?.force || hasUnhealthySvc)) {
          const healthKey = `telemetry:health-refresh:${conn.id}`;
          const shouldRefreshHealth = options?.force
            ? true
            : await api.redis
                .set(healthKey, "1", "EX", 300, "NX")
                .then((r) => r === "OK")
                .catch(() => false);
          if (shouldRefreshHealth) {
            try {
              const liveResources = await connector.listResources(creds);
              const existingByExt = new Map(providerSvcs.map((s) => [s.externalId, s]));
              const nowHealth = new Date();
              for (const live of liveResources) {
                const cur = existingByExt.get(live.externalId);
                if (!cur) continue;
                const curMeta = (cur.metadata ?? {}) as Record<string, unknown>;
                const nextMeta: Record<string, unknown> = {
                  ...curMeta,
                  ...live.metadata,
                };
                if (
                  cur.status !== live.status ||
                  cur.url !== live.url ||
                  curMeta.healthCode !== nextMeta.healthCode ||
                  curMeta.healthReason !== nextMeta.healthReason
                ) {
                  await api.db
                    .update(services)
                    .set({
                      status: live.status,
                      url: live.url,
                      region: live.region,
                      metadata: nextMeta,
                      lastSeenAt: nowHealth,
                      updatedAt: nowHealth,
                    })
                    .where(eq(services.id, cur.id));
                  cur.status = live.status;
                  cur.url = live.url;
                  cur.metadata = nextMeta;
                }
                await reconcileServiceHealthIncident(api, {
                  organizationId,
                  projectId: cur.projectId ?? primaryProjectByService.get(cur.id) ?? null,
                  serviceId: cur.id,
                  provider,
                  serviceName: live.name || cur.name,
                  status: live.status,
                  metadata: nextMeta,
                });
              }
            } catch {
              // Non-fatal: keep existing health state if provider API call fails.
            }
          }
        }

        if (connector.fetchAnalytics) {
          const rawSamples = await connector.fetchAnalytics(creds, {
            resourceIds,
            since,
            until,
          });

          const normalized = normalizeConnectorSamples({
            orgId: organizationId,
            provider,
            samples: rawSamples,
            serviceByExternalId: svcLookup,
            retentionDays: entitlements.logRetentionDays,
          });
          allMetricPoints.push(...normalized.metrics);
          allRouteEvents.push(...normalized.routeEvents);

          // Persist compact provider diagnostics (e.g. Upstash top/slow commands,
          // Inngest registered functions & account usage) into `services.metadata`.
          const snapshots = new Map<
            string,
            { key: "cacheTelemetry" | "jobsTelemetry"; data: Record<string, unknown> }
          >();
          for (const sample of rawSamples) {
            if (sample.metadataSnapshot && sample.serviceExternalId) {
              snapshots.set(sample.serviceExternalId, sample.metadataSnapshot);
            }
          }
          if (snapshots.size > 0) {
            const nowSnap = new Date();
            for (const [extId, snap] of snapshots.entries()) {
              const matched = providerSvcs.find((s) => s.externalId === extId);
              if (!matched) continue;
              const curMeta = (matched.metadata ?? {}) as Record<string, unknown>;
              const merged = { ...curMeta, [snap.key]: snap.data };
              await api.db
                .update(services)
                .set({ metadata: merged, updatedAt: nowSnap })
                .where(eq(services.id, matched.id))
                .catch(() => undefined);
              matched.metadata = merged;
            }
          }

          if (provider === "coolify" && providerSvcs.length > 0 && rawSamples.length === 0) {
            providerNotes.push({
              provider: "coolify",
              message:
                "Coolify v4 API provides logs and deployments; container CPU/RAM requires the Stepfield host agent or OTLP.",
            });
          }
        }

        // Lightweight active deployment/build sync (ensures latest GitHub commits and
        // building/queued -> ready/error transitions never stall if a webhook is dropped).
        if (shouldPollDeployments) {
          const deployPollKey = `telemetry:deploy-poll:${conn.id}`;
          const deployCooldownSec = inFlightProviders.has(provider) ? 45 : 180;
          const canPollDeploys = options?.force
            ? true
            : await api.redis
                .set(deployPollKey, "1", "EX", deployCooldownSec, "NX")
                .then((r) => r === "OK")
                .catch(() => false);
          if (canPollDeploys) {
            const depEligible = providerSvcs
              .filter((s) => {
                const pid = s.projectId ?? primaryProjectByService.get(s.id);
                if (!pid) return false;
                if (provider === "github") return s.kind === "repo";
                return (
                  s.kind === "frontend" ||
                  s.kind === "fullstack" ||
                  s.kind === "api" ||
                  s.kind === "worker" ||
                  s.kind === "proxy"
                );
              })
              .slice(0, 12);
            for (const svc of depEligible) {
              const pid = svc.projectId ?? primaryProjectByService.get(svc.id);
              if (!pid) continue;
              try {
                const deps = await connector.listDeployments(creds, {
                  resourceId: svc.externalId,
                  limit: 10,
                });
                for (const dep of deps) {
                  await upsertScopedDeployment(api, {
                    organizationId,
                    projectId: pid,
                    serviceId: svc.id,
                    provider,
                    origin: provider === "github" ? "github_repo" : "provider_sync",
                    dep,
                  });
                }
              } catch {
                // Non-fatal: keep other services and telemetry syncing cleanly.
              }
            }
          }
        }

        if (connector.fetchSpend) {
          spendUpserted += await syncConnectionSpend(
            api,
            organizationId,
            conn,
            creds,
            svcLookup,
          );
        }

        // Plan-bounded incremental log tailing -> ClickHouse (parallel concurrency 4)
        if (shouldCollectLogs && !analyticsBlockedByGate) {
          const targetSvcs = providerSvcs
            .filter(
              (s) =>
                Boolean(s.projectId || primaryProjectByService.has(s.id)) &&
                logEligibleKinds.has(s.kind),
            )
            .slice(0, 40);

          const logQueue = [...targetSvcs];
          const logWorkers = Array.from(
            { length: Math.min(4, Math.max(1, logQueue.length)) },
            async () => {
              while (logQueue.length > 0 && !analyticsBlockedByGate) {
                const svc = logQueue.shift();
                if (!svc) break;
                try {
                  const cursorKey = `telemetry:log-cursor:${svc.id}`;
                  const seenKey = `telemetry:log-seen:${svc.id}`;
                  const pendingKey = `telemetry:log-pending:${svc.id}`;
                  const backfillKey = `telemetry:log-backfill:${svc.id}`;
                  const deepCooldownKey = `telemetry:log-deep-cooldown:${svc.id}`;

                  const [lastCursorIso, pendingRaw, backfillDone, deepCooldown] =
                    await Promise.all([
                      api.redis.get(cursorKey).catch(() => null),
                      api.redis.get(pendingKey).catch(() => null),
                      api.redis.get(backfillKey).catch(() => null),
                      api.redis.get(deepCooldownKey).catch(() => null),
                    ]);

                  const shouldDeepBackfill =
                    !backfillDone ||
                    Boolean(options?.force && days >= 7 && !deepCooldown);

                  const lastCursorMs = lastCursorIso ? Date.parse(lastCursorIso) : 0;
                  const overlapSince = shouldDeepBackfill
                    ? new Date(Date.now() - days * 86_400_000)
                    : Number.isFinite(lastCursorMs) && lastCursorMs > 0
                      ? new Date(lastCursorMs - 2000)
                      : undefined;
                  let pendingRequests: Record<string, PendingHttpRequest> = {};
                  if (pendingRaw) {
                    try {
                      const parsed = JSON.parse(pendingRaw);
                      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                        pendingRequests = parsed as Record<string, PendingHttpRequest>;
                      }
                    } catch {
                      pendingRequests = {};
                    }
                  }

                  const rawMeta = (svc.metadata ?? {}) as Record<string, unknown>;
                  const logLimit = shouldDeepBackfill
                    ? Math.min(5000, Math.max(2500, entitlements.maxLogLinesPerPoll * 5))
                    : Math.min(5000, entitlements.maxLogLinesPerPoll);

                  const logBatch = await connector.tailLogs(creds, {
                    resourceId: svc.externalId,
                    limit: logLimit,
                    since: overlapSince,
                    serviceKind: svc.kind as SyncedService["kind"],
                    runtimeOnly: true,
                    metadata: { ...rawMeta, serviceName: svc.name },
                  });
                  if (shouldDeepBackfill) {
                    await Promise.all([
                      api.redis.set(backfillKey, "complete", "EX", 7 * 86_400).catch(() => undefined),
                      api.redis.set(deepCooldownKey, "1", "EX", 6 * 3600).catch(() => undefined),
                    ]);
                  }
                  if (logBatch.length === 0) continue;

                  // On deep backfills pass all returned lines so historical data is ingested;
                  // rely on seenKeys + ClickHouse ReplacingMergeTree dedup.
                  const candidateLogs =
                    !shouldDeepBackfill && overlapSince !== undefined
                      ? logBatch.filter((l) => {
                          const t = Date.parse(l.timestamp);
                          return Number.isNaN(t) || t >= overlapSince.getTime();
                        })
                      : logBatch;

                  if (candidateLogs.length === 0) continue;

                  // Targeted Redis SMISMEMBER lookup for ONLY this batch's candidate keys
                  // instead of fetching up to 12,000 members with SMEMBERS on every poll.
                  const candidateKeys = extractLogBatchDedupeKeys(candidateLogs, svc.id);
                  const seenKeys = new Set<string>();
                  for (let i = 0; i < candidateKeys.length; i += 500) {
                    const chunk = candidateKeys.slice(i, i + 500);
                    if (chunk.length === 0) continue;
                    const hits = await api.redis
                      .smismember(seenKey, ...chunk)
                      .catch(() => [] as number[]);
                    for (let j = 0; j < hits.length; j++) {
                      if (hits[j] === 1 && chunk[j]) seenKeys.add(chunk[j]!);
                    }
                  }

                  const normalizedLogs = normalizeLogBatch({
                    logs: candidateLogs,
                    orgId: organizationId,
                    projectId: svc.projectId ?? primaryProjectByService.get(svc.id) ?? null,
                    serviceId: svc.id,
                    serviceName: svc.name,
                    serviceKind: svc.kind,
                    provider,
                    retentionDays: entitlements.logRetentionDays,
                    seenKeys,
                    pendingRequests,
                  });

                  duplicatesSkipped += normalizedLogs.duplicatesSkipped;
                  allLogEvents.push(...normalizedLogs.logEvents);
                  allRouteEvents.push(...normalizedLogs.routeEvents);
                  allMetricPoints.push(...normalizedLogs.httpMetrics);

                  if (normalizedLogs.newSeenKeys.length > 0) {
                    const currentCard = await api.redis.scard(seenKey).catch(() => 0);
                    if (currentCard > 12000) {
                      await api.redis.del(seenKey).catch(() => undefined);
                    }
                    for (let i = 0; i < normalizedLogs.newSeenKeys.length; i += 250) {
                      const chunk = normalizedLogs.newSeenKeys.slice(i, i + 250);
                      await api.redis.sadd(seenKey, ...chunk).catch(() => undefined);
                    }
                    await api.redis.expire(seenKey, 48 * 3600).catch(() => undefined);
                  }

                  if (Object.keys(normalizedLogs.pendingRequests).length > 0) {
                    await api.redis
                      .set(
                        pendingKey,
                        JSON.stringify(normalizedLogs.pendingRequests),
                        "EX",
                        180,
                      )
                      .catch(() => undefined);
                  } else {
                    await api.redis.del(pendingKey).catch(() => undefined);
                  }

                  const maxTs = normalizedLogs.logEvents.reduce(
                    (acc, ev) => (ev.ts.getTime() > acc ? ev.ts.getTime() : acc),
                    lastCursorMs || 0,
                  );
                  if (maxTs > lastCursorMs) {
                    await api.redis
                      .set(cursorKey, new Date(maxTs).toISOString(), "EX", 7 * 86_400)
                      .catch(() => null);
                  }
                } catch (logErr) {
                  if (
                    logErr instanceof Error &&
                    /cloudflare access|html login page/i.test(logErr.message)
                  ) {
                    analyticsBlockedByGate = true;
                    throw logErr;
                  }
                }
              }
            },
          );
          await Promise.all(logWorkers);
        }

        // Clear any stale telemetry warning in Redis on successful connection sync
        await api.redis.del(`telemetry:provider-error:${conn.id}`).catch(() => undefined);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Telemetry sync failed";
        providerErrors.push({ provider, message: msg });
        if (/cloudflare access|html login page|rejected|unauthorized|forbidden/i.test(msg)) {
          await api.redis
            .set(
              `telemetry:provider-error:${conn.id}`,
              JSON.stringify({ message: msg, detectedAt: new Date().toISOString() }),
              "EX",
              6 * 3600,
            )
            .catch(() => undefined);
        }
      }
    }),
  );

  // Enforce generous per-tier monthly & hourly burst log caps before ClickHouse insert
  const quotaDecision = await enforceLogIngestionQuota(
    api.redis,
    organizationId,
    allLogEvents,
    entitlements,
  );
  if (quotaDecision.dropped > 0) {
    providerNotes.push({
      provider: "coolify",
      message:
        quotaDecision.limitHit === "monthly"
          ? `Monthly log cap reached (${quotaDecision.monthlyLimit.toLocaleString()} logs/mo on ${entitlements.name}). Upgrade for higher volume.`
          : `Hourly log burst guard triggered (${entitlements.maxLogsPerHour.toLocaleString()} logs/hr on ${entitlements.name}). Excess info logs trimmed.`,
    });
  }

  // Batch-write normalized telemetry into VictoriaMetrics & ClickHouse
  const [metricsWritten, logsWritten, routeEventsWritten] = await Promise.all([
    api.telemetry.vm.isConfigured() && allMetricPoints.length > 0
      ? api.telemetry.vm.writeMetrics(allMetricPoints).catch(() => 0)
      : Promise.resolve(0),
    api.telemetry.clickhouse.isConfigured() && quotaDecision.allowed.length > 0
      ? api.telemetry.clickhouse.insertLogs(quotaDecision.allowed).catch(() => 0)
      : Promise.resolve(0),
    api.telemetry.clickhouse.isConfigured() && allRouteEvents.length > 0
      ? api.telemetry.clickhouse.insertRouteEvents(allRouteEvents).catch(() => 0)
      : Promise.resolve(0),
  ]);

  // Run read-only synthetic probes + spike detection in parallel where independent
  let probesRecorded = 0;
  try {
    const probeRes = await runOrganizationSyntheticProbes(api, organizationId);
    probesRecorded = probeRes.probed;
  } catch {
    // Non-fatal
  }

  let spikesDetected = 0;
  try {
    const spikeRes = await runSpikeDetectionForOrg(
      api,
      organizationId,
      scopedSvcs,
      primaryProjectByService,
    );
    spikesDetected = spikeRes.detected;
  } catch {
    // Non-fatal
  }

  const lastSyncPayload = JSON.stringify({
    at: new Date().toISOString(),
    mode: options?.force ? "manual" : "auto",
    metricsWritten,
    logsWritten,
    routeEventsWritten,
    probesRecorded,
  });
  await api.redis
    .set(`telemetry:last-synced:${organizationId}`, lastSyncPayload, "EX", 7 * 86_400)
    .catch(() => undefined);
  const touchedProjectIds = options?.projectId
    ? [options.projectId]
    : Array.from(new Set(targetProjects.map((p) => p.id)));
  await Promise.all(
    touchedProjectIds.map((projId) =>
      api.redis
        .set(
          `telemetry:last-synced:${organizationId}:${projId}`,
          lastSyncPayload,
          "EX",
          7 * 86_400,
        )
        .catch(() => undefined),
    ),
  );

  api.events.publish(
    makeStreamEvent(organizationId, "analytics.synced", {
      metricsWritten,
      logsWritten,
      routeEventsWritten,
      spendUpserted,
      probesRecorded,
      spikesDetected,
    }),
  );

  return {
    ok: true,
    metricsWritten,
    logsWritten,
    routeEventsWritten,
    duplicatesSkipped,
    spendUpserted,
    probesRecorded,
    spikesDetected,
    providerErrors,
    providerNotes,
    snapshotsUpserted: metricsWritten,
    endpointsUpserted: routeEventsWritten,
  };
}

/**
 * Scheduled continuous poller (called by Inngest cron or self-hosted Redis-locked loop).
 * Respects each organization's subscribed plan cadence (`telemetryPollIntervalMinutes`)
 * so Starter polls every 10m, Pro every 5m, and Team every 2m with zero user code changes.
 */
export async function pollDueOrganizationsTelemetry(api: ApiServices): Promise<{
  checkedOrgs: number;
  syncedOrgs: number;
}> {
  const lockAcquired = await api.redis
    .set("telemetry:global-poll-lock", "1", "EX", 55, "NX")
    .then((res) => res === "OK")
    .catch(() => false);
  if (!lockAcquired) return { checkedOrgs: 0, syncedOrgs: 0 };

  const activeConnOrgs = await api.db
    .selectDistinct({ organizationId: providerConnections.organizationId })
    .from(providerConnections)
    .where(eq(providerConnections.status, "active"));

  const orgQueue = activeConnOrgs.map((r) => r.organizationId);
  const checkedOrgs = orgQueue.length;
  let syncedOrgs = 0;

  const workers = Array.from({ length: Math.min(4, Math.max(1, orgQueue.length)) }, async () => {
    while (orgQueue.length > 0) {
      const orgId = orgQueue.shift();
      if (!orgId) break;
      try {
        const res = await syncOrganizationAnalytics(api, orgId, { force: false, days: 1 });
        if (!res.skipped) syncedOrgs++;
      } catch {
        // Isolate individual org failures
      }
    }
  });
  await Promise.all(workers);

  return { checkedOrgs, syncedOrgs };
}
