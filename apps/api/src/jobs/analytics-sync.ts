import { randomUUID } from "node:crypto";
import { getConnector, type SyncedService } from "@stepfield/connectors";
import type { ProviderId } from "@stepfield/contracts";
import {
  deployments,
  incidents,
  projectServices,
  providerConnections,
  services,
  spendSnapshots,
} from "@stepfield/db/schema";
import { and, desc, eq, gte, ne } from "@stepfield/db/operators";
import {
  detectTelemetrySpikes,
  normalizeConnectorSamples,
  normalizeLogBatch,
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
import { runOrganizationSyntheticProbes } from "./synthetic-probes";

const MANUAL_COOLDOWN_SEC = 30;
const LOG_COLLECT_PROVIDERS = new Set<ProviderId>([
  "coolify",
  "vercel",
  "render",
  "railway",
  "fly",
  "supabase",
]);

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

  for (const spike of spikes) {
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

  const fetchRangeBySvc = async (
    metric: Parameters<typeof api.telemetry.vm.buildScopedSelector>[0],
  ): Promise<Map<string, number[]>> => {
    const map = new Map<string, number[]>();
    if (!vmConfigured) return map;
    const selector = api.telemetry.vm.buildScopedSelector(metric, organizationId, serviceIds);
    const res = await api.telemetry.vm
      .queryRange(selector, lookbackStartMs, nowMs, 300)
      .catch(() => []);
    for (const s of res) {
      const sid = s.metric.service_id;
      if (!sid) continue;
      map.set(
        sid,
        s.values.map(([, v]) => v),
      );
    }
    return map;
  };

  const [
    cpuMap,
    memPctMap,
    diskPctMap,
    dbCpuMap,
    dbConnMap,
    dbConnMaxMap,
    dbHitMap,
    dbDeadlockMap,
    dbTxidMap,
    cacheHitMap,
    cacheOpsMap,
    cacheP99Map,
    cacheMemMap,
    cacheLimitMap,
    http5xxMap,
    routeStats,
  ] = await Promise.all([
    fetchRangeBySvc("sf_compute_cpu_pct"),
    fetchRangeBySvc("sf_compute_memory_pct"),
    fetchRangeBySvc("sf_compute_disk_pct"),
    fetchRangeBySvc("sf_db_cpu_pct"),
    fetchRangeBySvc("sf_db_connections_active"),
    fetchRangeBySvc("sf_db_connections_max"),
    fetchRangeBySvc("sf_db_cache_hit_pct"),
    fetchRangeBySvc("sf_db_deadlocks"),
    fetchRangeBySvc("sf_db_txid_exhaustion_pct"),
    fetchRangeBySvc("sf_cache_hit_pct"),
    fetchRangeBySvc("sf_cache_ops"),
    fetchRangeBySvc("sf_cache_latency_p99_ms"),
    fetchRangeBySvc("sf_cache_memory_bytes"),
    fetchRangeBySvc("sf_cache_memory_limit_bytes"),
    fetchRangeBySvc("sf_http_5xx"),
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
  ]);

  const lastVal = (m: Map<string, number[]>, sid: string): number | null => {
    const arr = m.get(sid);
    return arr && arr.length > 0 ? arr[arr.length - 1]! : null;
  };

  const spikeInputs: ServiceSpikeMetricsInput[] = orgSvcs.map((svc) => {
    const mem = lastVal(cacheMemMap, svc.id);
    const lim = lastVal(cacheLimitMap, svc.id);
    const cacheMemPct = mem !== null && lim !== null && lim > 0 ? (mem / lim) * 100 : null;
    return {
      serviceId: svc.id,
      serviceName: svc.name,
      provider: svc.provider as ProviderId,
      projectId: svc.projectId ?? primaryProjectByService.get(svc.id) ?? null,
      kind: svc.kind,
      cpuPctSeries: cpuMap.get(svc.id),
      memoryPctSeries: memPctMap.get(svc.id),
      diskPctLatest: lastVal(diskPctMap, svc.id),
      dbCpuPctSeries: dbCpuMap.get(svc.id),
      dbConnectionsActive: lastVal(dbConnMap, svc.id),
      dbConnectionsMax: lastVal(dbConnMaxMap, svc.id),
      dbCacheHitPct: lastVal(dbHitMap, svc.id),
      dbDeadlocks: lastVal(dbDeadlockMap, svc.id),
      dbTxidExhaustionPct: lastVal(dbTxidMap, svc.id),
      cacheHitPct: lastVal(cacheHitMap, svc.id),
      cacheOpsLatest: lastVal(cacheOpsMap, svc.id),
      cacheLatencyP99Ms: lastVal(cacheP99Map, svc.id),
      cacheMemoryPct: cacheMemPct,
      http5xxSeries: http5xxMap.get(svc.id),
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
  const planPollSec = Math.max(60, entitlements.telemetryPollIntervalMinutes * 60);

  const scopeSuffix = options?.projectId ? `:${options.projectId}` : "";
  const cooldownKey = options?.force
    ? `telemetry:sync:manual:${organizationId}${scopeSuffix}`
    : `telemetry:sync:auto:${organizationId}`;
  const ttl = options?.force ? MANUAL_COOLDOWN_SEC : planPollSec;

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

  const [conns, orgSvcs, mappedLinks] = await Promise.all([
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
  ]);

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

      const logEligibleKinds = new Set(["api", "fullstack", "frontend", "worker", "database", "cache"]);
      const shouldCollectLogs =
        LOG_COLLECT_PROVIDERS.has(provider) &&
        providerSvcs.some(
          (s) =>
            Boolean(s.projectId || primaryProjectByService.has(s.id)) &&
            logEligibleKinds.has(s.kind),
        );

      if (!connector.fetchAnalytics && !connector.fetchSpend && !shouldCollectLogs) {
        return;
      }

      let analyticsBlockedByGate = false;

      try {
        const creds = await getFreshCredentials(api, conn);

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

          if (provider === "coolify" && providerSvcs.length > 0 && rawSamples.length === 0) {
            providerNotes.push({
              provider: "coolify",
              message:
                "Coolify v4 API provides logs and deployments; container CPU/RAM requires the Stepfield host agent or OTLP.",
            });
          }
        }

        if (connector.fetchSpend) {
          const spendSamples = await connector.fetchSpend(creds, { since, until });
          for (const sp of spendSamples) {
            const matchedSvc = sp.serviceExternalId ? svcLookup.get(sp.serviceExternalId) : undefined;
            await api.db.insert(spendSnapshots).values({
              id: randomUUID(),
              organizationId,
              projectId: matchedSvc?.projectId ?? null,
              providerConnectionId: conn.id,
              provider,
              periodStart: sp.periodStart,
              periodEnd: sp.periodEnd,
              currency: sp.currency,
              amountCents: sp.amountCents,
              breakdown: sp.breakdown,
            });
            spendUpserted++;
          }
        }

        // Plan-bounded incremental log tailing -> ClickHouse (parallel concurrency 4)
        if (shouldCollectLogs && !analyticsBlockedByGate) {
          const targetSvcs = providerSvcs
            .filter(
              (s) =>
                Boolean(s.projectId || primaryProjectByService.has(s.id)) &&
                logEligibleKinds.has(s.kind),
            )
            .slice(0, 8);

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

                  const [lastCursorIso, seenMembers, pendingRaw] = await Promise.all([
                    api.redis.get(cursorKey).catch(() => null),
                    api.redis.smembers(seenKey).catch(() => [] as string[]),
                    api.redis.get(pendingKey).catch(() => null),
                  ]);

                  const lastCursorMs = lastCursorIso ? Date.parse(lastCursorIso) : 0;
                  const overlapSince =
                    Number.isFinite(lastCursorMs) && lastCursorMs > 0
                      ? new Date(lastCursorMs - 1000)
                      : undefined;
                  const seenKeys = new Set(Array.isArray(seenMembers) ? seenMembers : []);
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

                  const logBatch = await connector.tailLogs(creds, {
                    resourceId: svc.externalId,
                    limit: Math.min(1000, entitlements.maxLogLinesPerPoll),
                    since: overlapSince,
                    serviceKind: svc.kind as SyncedService["kind"],
                    runtimeOnly: true,
                    metadata: (svc.metadata ?? {}) as Record<string, unknown>,
                  });
                  if (logBatch.length === 0) continue;

                  // Keep a 1s overlap window so burst lines at cursor boundary and split
                  // 2-line request/response pairs are never dropped; exact dedup runs inside normalizeLogBatch.
                  const candidateLogs =
                    overlapSince !== undefined
                      ? logBatch.filter((l) => {
                          const t = Date.parse(l.timestamp);
                          return Number.isNaN(t) || t >= overlapSince.getTime();
                        })
                      : logBatch;

                  if (candidateLogs.length === 0) continue;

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
                    if (currentCard > 5000) {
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

  // Batch-write normalized telemetry into VictoriaMetrics & ClickHouse
  const [metricsWritten, logsWritten, routeEventsWritten] = await Promise.all([
    api.telemetry.vm.isConfigured() && allMetricPoints.length > 0
      ? api.telemetry.vm.writeMetrics(allMetricPoints).catch(() => 0)
      : Promise.resolve(0),
    api.telemetry.clickhouse.isConfigured() && allLogEvents.length > 0
      ? api.telemetry.clickhouse.insertLogs(allLogEvents).catch(() => 0)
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
    .set("telemetry:global-poll-lock", "1", "EX", 95, "NX")
    .then((res) => res === "OK")
    .catch(() => false);
  if (!lockAcquired) return { checkedOrgs: 0, syncedOrgs: 0 };

  const activeConnOrgs = await api.db
    .select({ organizationId: providerConnections.organizationId })
    .from(providerConnections)
    .where(eq(providerConnections.status, "active"));

  const orgIds = Array.from(new Set(activeConnOrgs.map((r) => r.organizationId)));
  let syncedOrgs = 0;

  for (const orgId of orgIds) {
    try {
      const res = await syncOrganizationAnalytics(api, orgId, { force: false, days: 1 });
      if (!res.skipped) syncedOrgs++;
    } catch {
      // Isolate individual org failures
    }
  }

  return { checkedOrgs: orgIds.length, syncedOrgs };
}
