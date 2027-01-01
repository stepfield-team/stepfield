import type { ProviderId } from "@stepfield/contracts";
import {
  computeExpiryDate,
  type NormalizedMetricPoint,
  type NormalizedRouteEvent,
  type RawProviderAnalyticsSample,
  type TelemetryLabels,
  type TelemetryMetricName,
} from "./schema";
import { normalizeRoutePattern } from "./log-parser";

export interface ServiceLookupMeta {
  id: string;
  projectId: string | null;
  kind: string;
}

function finite(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function clampPct(v: number): number {
  return Number(Math.min(100, Math.max(0, v)).toFixed(2));
}

function pushPoint(
  out: NormalizedMetricPoint[],
  metric: TelemetryMetricName,
  value: number | null,
  timestampMs: number,
  labels: TelemetryLabels,
) {
  if (value === null || !Number.isFinite(value)) return;
  out.push({ metric, value, timestampMs, labels });
}

/**
 * Translates raw connector analytics samples from any Stepfield provider
 * into canonical VictoriaMetrics time-series points + optional ClickHouse route events.
 */
export function normalizeConnectorSamples(args: {
  orgId: string;
  provider: ProviderId;
  samples: readonly RawProviderAnalyticsSample[];
  serviceByExternalId: ReadonlyMap<string, ServiceLookupMeta>;
  retentionDays: number;
}): {
  metrics: NormalizedMetricPoint[];
  routeEvents: NormalizedRouteEvent[];
} {
  const { orgId, provider, samples, serviceByExternalId, retentionDays } = args;
  const metrics: NormalizedMetricPoint[] = [];
  const routeEvents: NormalizedRouteEvent[] = [];

  for (const sample of samples) {
    const svc = sample.serviceExternalId
      ? serviceByExternalId.get(sample.serviceExternalId)
      : undefined;
    const timestampMs = sample.bucketStart.getTime();
    if (!Number.isFinite(timestampMs)) continue;

    const normRoute = sample.routePattern ? normalizeRoutePattern(sample.routePattern) : null;
    const labels: TelemetryLabels = {
      org_id: orgId,
      project_id: svc?.projectId ?? "",
      service_id: svc?.id ?? (sample.serviceExternalId ?? provider),
      provider,
      service_kind: svc?.kind ?? sample.category,
      ...(normRoute ? { route_pattern: normRoute } : {}),
      ...(sample.method ? { method: sample.method.toUpperCase() } : {}),
    };

    const m = sample.metrics ?? {};

    if (sample.category === "compute") {
      const cpu = finite(m.cpuPct);
      if (cpu !== null) pushPoint(metrics, "sf_compute_cpu_pct", clampPct(cpu), timestampMs, labels);

      const memBytes =
        finite(m.memoryBytes) ??
        (finite(m.memoryMb) !== null ? Math.round(finite(m.memoryMb)! * 1024 * 1024) : null);
      const memLimitBytes =
        finite(m.memoryLimitBytes) ??
        (finite(m.memoryLimitMb) !== null ? Math.round(finite(m.memoryLimitMb)! * 1024 * 1024) : null);
      let memPct = finite(m.memoryPct);
      if (memPct === null && memBytes !== null && memLimitBytes && memLimitBytes > 0) {
        memPct = clampPct((memBytes / memLimitBytes) * 100);
      }

      pushPoint(metrics, "sf_compute_memory_bytes", memBytes, timestampMs, labels);
      pushPoint(metrics, "sf_compute_memory_limit_bytes", memLimitBytes, timestampMs, labels);
      if (memPct !== null) pushPoint(metrics, "sf_compute_memory_pct", clampPct(memPct), timestampMs, labels);

      const diskPct = finite(m.diskPct);
      if (diskPct !== null) pushPoint(metrics, "sf_compute_disk_pct", clampPct(diskPct), timestampMs, labels);

      pushPoint(metrics, "sf_compute_network_rx_bps", finite(m.networkRxBps), timestampMs, labels);
      pushPoint(metrics, "sf_compute_network_tx_bps", finite(m.networkTxBps), timestampMs, labels);
      pushPoint(metrics, "sf_compute_load_1m", finite(m.load1m), timestampMs, labels);
      pushPoint(metrics, "sf_compute_active_cpu_ms", finite(m.activeCpuMs), timestampMs, labels);
    } else if (sample.category === "http" || sample.category === "dns") {
      const reqs = finite(m.requests);
      const c2 = finite(m.count2xx);
      const c4 = finite(m.count4xx);
      const c5 = finite(m.count5xx);
      const p50 = finite(m.p50Ms);
      const p95 = finite(m.p95Ms);
      const p99 = finite(m.p99Ms);

      pushPoint(metrics, "sf_http_requests", reqs, timestampMs, labels);
      pushPoint(metrics, "sf_http_2xx", c2, timestampMs, labels);
      pushPoint(metrics, "sf_http_4xx", c4, timestampMs, labels);
      pushPoint(metrics, "sf_http_5xx", c5, timestampMs, labels);
      pushPoint(metrics, "sf_http_latency_p50_ms", p50, timestampMs, labels);
      pushPoint(metrics, "sf_http_latency_p95_ms", p95, timestampMs, labels);
      pushPoint(metrics, "sf_http_latency_p99_ms", p99, timestampMs, labels);
      pushPoint(metrics, "sf_http_cached_requests", finite(m.cachedRequests), timestampMs, labels);
      pushPoint(metrics, "sf_http_bandwidth_bytes", finite(m.bytes) ?? finite(m.bandwidthBytes), timestampMs, labels);

      // If provider gave path-scoped HTTP metrics (Vercel Observability / Render path filters),
      // emit synthetic route events so ClickHouse slowest-route ranking captures them automatically.
      if (normRoute && svc) {
        const expiresAt = computeExpiryDate(sample.bucketStart, retentionDays);
        const emitCount = Math.max(1, Math.min(20, Math.round(reqs ?? 1)));
        const err5 = Math.min(emitCount, Math.round(c5 ?? 0));
        const err4 = Math.min(emitCount - err5, Math.round(c4 ?? 0));
        for (let i = 0; i < emitCount; i++) {
          const status = i < err5 ? 500 : i < err5 + err4 ? 400 : 200;
          routeEvents.push({
            org_id: orgId,
            project_id: svc.projectId ?? "",
            service_id: svc.id,
            provider,
            method: (sample.method ?? "GET").toUpperCase(),
            route_pattern: normRoute,
            status_code: status,
            duration_ms: p95 ?? p50 ?? null,
            ts: sample.bucketStart,
            expires_at: expiresAt,
          });
        }
      }
    } else if (sample.category === "database") {
      const dbCpu = finite(m.cpuPct);
      if (dbCpu !== null) pushPoint(metrics, "sf_db_cpu_pct", clampPct(dbCpu), timestampMs, labels);
      const dbMem = finite(m.memoryPct);
      if (dbMem !== null) pushPoint(metrics, "sf_db_memory_pct", clampPct(dbMem), timestampMs, labels);
      const memBytes =
        finite(m.memoryBytes) ??
        (finite(m.memoryMb) !== null ? Math.round(finite(m.memoryMb)! * 1024 * 1024) : null);
      pushPoint(metrics, "sf_compute_memory_bytes", memBytes, timestampMs, labels);
      pushPoint(metrics, "sf_db_connections_active", finite(m.activeConnections), timestampMs, labels);
      pushPoint(metrics, "sf_db_connections_max", finite(m.maxConnections), timestampMs, labels);
      const hit = finite(m.cacheHitRatioPct);
      if (hit !== null) pushPoint(metrics, "sf_db_cache_hit_pct", clampPct(hit), timestampMs, labels);
      const storageBytes =
        finite(m.storageBytes) ??
        (finite(m.storageMb) !== null ? Math.round(finite(m.storageMb)! * 1024 * 1024) : null);
      pushPoint(metrics, "sf_db_storage_bytes", storageBytes, timestampMs, labels);
      pushPoint(metrics, "sf_db_compute_seconds", finite(m.computeSeconds), timestampMs, labels);
      const transferBytes =
        finite(m.transferBytes) ??
        (finite(m.transferMb) !== null ? Math.round(finite(m.transferMb)! * 1024 * 1024) : null);
      pushPoint(metrics, "sf_db_transfer_bytes", transferBytes, timestampMs, labels);
      pushPoint(metrics, "sf_db_deadlocks", finite(m.deadlocks), timestampMs, labels);
      pushPoint(metrics, "sf_db_seq_scans", finite(m.seqScans), timestampMs, labels);
      const txid = finite(m.txidExhaustionPct);
      if (txid !== null) pushPoint(metrics, "sf_db_txid_exhaustion_pct", clampPct(txid), timestampMs, labels);
      pushPoint(metrics, "sf_db_replication_lag_bytes", finite(m.replicationLagBytes), timestampMs, labels);
      pushPoint(metrics, "sf_db_disk_iops", finite(m.diskIops), timestampMs, labels);
      pushPoint(metrics, "sf_db_advisors_count", finite(m.advisorsCount), timestampMs, labels);
      const diskPct = finite(m.diskPct);
      if (diskPct !== null) pushPoint(metrics, "sf_compute_disk_pct", clampPct(diskPct), timestampMs, labels);
    } else if (sample.category === "cache") {
      const hit = finite(m.hitRatePct);
      if (hit !== null) pushPoint(metrics, "sf_cache_hit_pct", clampPct(hit), timestampMs, labels);
      pushPoint(metrics, "sf_cache_ops", finite(m.commands), timestampMs, labels);
      pushPoint(metrics, "sf_cache_hits", finite(m.hits), timestampMs, labels);
      pushPoint(metrics, "sf_cache_misses", finite(m.misses), timestampMs, labels);
      pushPoint(metrics, "sf_cache_reads", finite(m.readRequests), timestampMs, labels);
      pushPoint(metrics, "sf_cache_writes", finite(m.writeRequests), timestampMs, labels);
      pushPoint(metrics, "sf_cache_latency_p50_ms", finite(m.latencyP50Ms), timestampMs, labels);
      pushPoint(metrics, "sf_cache_latency_p99_ms", finite(m.latencyP99Ms), timestampMs, labels);
      const memBytes =
        finite(m.storageBytes) ??
        finite(m.memoryBytes) ??
        (finite(m.memoryMb) !== null ? Math.round(finite(m.memoryMb)! * 1024 * 1024) : null);
      pushPoint(metrics, "sf_cache_memory_bytes", memBytes, timestampMs, labels);
      pushPoint(metrics, "sf_cache_memory_limit_bytes", finite(m.maxMemoryBytes), timestampMs, labels);
      pushPoint(metrics, "sf_cache_connections_active", finite(m.activeConnections), timestampMs, labels);
      pushPoint(metrics, "sf_cache_keys_total", finite(m.keysTotal), timestampMs, labels);
      pushPoint(metrics, "sf_cache_bandwidth_bytes", finite(m.bandwidthBytes), timestampMs, labels);
      pushPoint(metrics, "sf_cache_read_latency_p99_ms", finite(m.readLatencyP99Ms), timestampMs, labels);
      pushPoint(metrics, "sf_cache_write_latency_p99_ms", finite(m.writeLatencyP99Ms), timestampMs, labels);
      pushPoint(metrics, "sf_cache_ops_per_sec", finite(m.opsPerSec), timestampMs, labels);
      const cpu = finite(m.cpuPct);
      if (cpu !== null) pushPoint(metrics, "sf_compute_cpu_pct", clampPct(cpu), timestampMs, labels);
    } else if (sample.category === "jobs") {
      pushPoint(metrics, "sf_jobs_completed", finite(m.completed) ?? finite(m.runsSucceeded), timestampMs, labels);
      pushPoint(metrics, "sf_jobs_failed", finite(m.failed) ?? finite(m.runsFailed), timestampMs, labels);
      pushPoint(metrics, "sf_jobs_retried", finite(m.retried), timestampMs, labels);
      pushPoint(metrics, "sf_jobs_queued", finite(m.queued), timestampMs, labels);
      pushPoint(metrics, "sf_jobs_p95_ms", finite(m.p95DurationMs), timestampMs, labels);
    } else if (sample.category === "traffic") {
      pushPoint(metrics, "sf_traffic_pageviews", finite(m.pageviews), timestampMs, labels);
      pushPoint(metrics, "sf_traffic_visitors", finite(m.visitors), timestampMs, labels);
      pushPoint(metrics, "sf_traffic_sessions", finite(m.sessions), timestampMs, labels);
    } else if (sample.category === "errors") {
      pushPoint(metrics, "sf_errors_count", finite(m.errorCount), timestampMs, labels);
      pushPoint(metrics, "sf_errors_unresolved", finite(m.unresolvedIssues), timestampMs, labels);
    } else if (sample.category === "uptime") {
      const up = finite(m.uptimePct);
      if (up !== null) pushPoint(metrics, "sf_uptime_pct", clampPct(up), timestampMs, labels);
    } else if (sample.category === "email") {
      pushPoint(metrics, "sf_email_delivered", finite(m.delivered), timestampMs, labels);
      pushPoint(metrics, "sf_email_bounced", finite(m.bounced), timestampMs, labels);
    } else if (sample.category === "synthetic") {
      pushPoint(metrics, "sf_synthetic_ok", finite(m.okChecks), timestampMs, labels);
      pushPoint(metrics, "sf_synthetic_ttfb_ms", finite(m.ttfbMs), timestampMs, labels);
      pushPoint(metrics, "sf_synthetic_ssl_days", finite(m.sslDaysRemaining), timestampMs, labels);
    }
  }

  return { metrics, routeEvents };
}
