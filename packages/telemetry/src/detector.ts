import type { ProviderId } from "@stepfield/contracts";
import type { DetectedSpike } from "./schema";
import type { QueriedRouteStat } from "./stores/clickhouse";

export interface ServiceSpikeMetricsInput {
  serviceId: string;
  serviceName: string;
  provider: ProviderId;
  projectId: string | null;
  kind: string;
  /** Time-ordered numeric samples (oldest -> newest). */
  cpuPctSeries?: readonly number[];
  memoryPctSeries?: readonly number[];
  diskPctLatest?: number | null;
  dbCpuPctSeries?: readonly number[];
  dbConnectionsActive?: number | null;
  dbConnectionsMax?: number | null;
  dbCacheHitPct?: number | null;
  dbDeadlocks?: number | null;
  dbTxidExhaustionPct?: number | null;
  cacheHitPct?: number | null;
  cacheOpsLatest?: number | null;
  cacheLatencyP99Ms?: number | null;
  cacheMemoryPct?: number | null;
  http5xxSeries?: readonly number[];
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function mad(values: readonly number[], med: number): number {
  if (values.length === 0) return 0;
  const devs = values.map((v) => Math.abs(v - med));
  return median(devs) ?? 0;
}

/**
 * Evaluates a time-ordered series for either hard saturation or statistical
 * baseline deviation (rolling median + 3.5 * MAD, minimum 2.5x ratio).
 */
function evaluateSeriesSpike(
  series: readonly number[] | undefined,
  opts: {
    saturationWarn: number;
    saturationCrit: number;
    spikeMinAbs: number;
    spikeRatio: number;
  },
): {
  kind: "saturation" | "spike";
  severity: "critical" | "warning";
  current: number;
  baseline: number | null;
} | null {
  if (!series || series.length === 0) return null;
  const clean = series.filter((v) => Number.isFinite(v));
  if (clean.length === 0) return null;

  const latest = clean[clean.length - 1]!;
  const prev = clean.length >= 2 ? clean[clean.length - 2]! : latest;

  // Hard saturation checks work immediately on day 1 (even with 1-2 buckets)
  if (latest >= opts.saturationCrit && prev >= opts.saturationWarn) {
    return { kind: "saturation", severity: "critical", current: latest, baseline: null };
  }
  if (latest >= opts.saturationWarn && prev >= opts.saturationWarn) {
    return { kind: "saturation", severity: "warning", current: latest, baseline: null };
  }

  // Rolling baseline spike check (needs at least 5 historical buckets before latest)
  if (clean.length >= 6) {
    const history = clean.slice(0, -1);
    const med = median(history);
    if (med !== null) {
      const spread = mad(history, med);
      const effectiveBase = Math.max(med, 1);
      const threshold = Math.max(med * opts.spikeRatio, med + 3.5 * Math.max(spread, 2));
      if (latest >= opts.spikeMinAbs && latest >= threshold && latest / effectiveBase >= opts.spikeRatio) {
        return {
          kind: "spike",
          severity: latest >= opts.saturationWarn ? "critical" : "warning",
          current: latest,
          baseline: Number(med.toFixed(1)),
        };
      }
    }
  }

  return null;
}

/**
 * Pure, deterministic spike & saturation detector across containers, databases,
 * caches, and per-route HTTP latency (catching e.g. CPU spikes, slow `/filter`
 * regressions, and Postgres connection / deadlock storms).
 */
export function detectTelemetrySpikes(args: {
  services: readonly ServiceSpikeMetricsInput[];
  routes?: readonly QueriedRouteStat[];
  now?: Date;
}): DetectedSpike[] {
  const now = args.now ?? new Date();
  const spikes: DetectedSpike[] = [];
  const svcMap = new Map(args.services.map((s) => [s.serviceId, s]));

  for (const svc of args.services) {
    // 1. Compute / Container CPU saturation or spike
    const cpuCheck = evaluateSeriesSpike(svc.cpuPctSeries, {
      saturationWarn: 80,
      saturationCrit: 90,
      spikeMinAbs: 45,
      spikeRatio: 2.5,
    });
    if (cpuCheck) {
      spikes.push({
        key: `cpu:${svc.serviceId}`,
        severity: cpuCheck.severity,
        category: "compute",
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        provider: svc.provider,
        projectId: svc.projectId,
        title:
          cpuCheck.kind === "saturation"
            ? `High CPU saturation on ${svc.serviceName}`
            : `CPU spike detected on ${svc.serviceName}`,
        summary:
          cpuCheck.baseline !== null
            ? `CPU jumped to ${cpuCheck.current.toFixed(1)}% vs ${cpuCheck.baseline}% baseline (${(cpuCheck.current / Math.max(1, cpuCheck.baseline)).toFixed(1)}x normal).`
            : `Container CPU sustained at ${cpuCheck.current.toFixed(1)}% on ${svc.provider}.`,
        metricName: "sf_compute_cpu_pct",
        currentValue: Number(cpuCheck.current.toFixed(1)),
        baselineValue: cpuCheck.baseline,
        unit: "%",
        badge: `${Math.round(cpuCheck.current)}% CPU`,
        detectedAt: now,
      });
    }

    // 2. Container Memory saturation / OOM risk
    const memCheck = evaluateSeriesSpike(svc.memoryPctSeries, {
      saturationWarn: 85,
      saturationCrit: 92,
      spikeMinAbs: 70,
      spikeRatio: 2.0,
    });
    if (memCheck) {
      spikes.push({
        key: `mem:${svc.serviceId}`,
        severity: memCheck.severity,
        category: "compute",
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        provider: svc.provider,
        projectId: svc.projectId,
        title: `Memory pressure on ${svc.serviceName}`,
        summary:
          memCheck.baseline !== null
            ? `Memory climbed to ${memCheck.current.toFixed(1)}% vs ${memCheck.baseline}% baseline — monitor for OOM kills.`
            : `Memory utilization at ${memCheck.current.toFixed(1)}% of container limit.`,
        metricName: "sf_compute_memory_pct",
        currentValue: Number(memCheck.current.toFixed(1)),
        baselineValue: memCheck.baseline,
        unit: "%",
        badge: `${Math.round(memCheck.current)}% RAM`,
        detectedAt: now,
      });
    }

    // 3. Disk saturation
    if (typeof svc.diskPctLatest === "number" && svc.diskPctLatest >= 85) {
      spikes.push({
        key: `disk:${svc.serviceId}`,
        severity: svc.diskPctLatest >= 92 ? "critical" : "warning",
        category: "compute",
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        provider: svc.provider,
        projectId: svc.projectId,
        title: `Disk nearly full on ${svc.serviceName}`,
        summary: `Disk usage reached ${svc.diskPctLatest.toFixed(1)}% — risk of write failures and database halts.`,
        metricName: "sf_compute_disk_pct",
        currentValue: Number(svc.diskPctLatest.toFixed(1)),
        baselineValue: null,
        unit: "%",
        badge: `${Math.round(svc.diskPctLatest)}% disk`,
        detectedAt: now,
      });
    }

    // 4. Database (Postgres) stress: CPU, Connection Pool, Deadlocks, Cache Hit Drop, TXID
    const dbCpuCheck = evaluateSeriesSpike(svc.dbCpuPctSeries, {
      saturationWarn: 80,
      saturationCrit: 90,
      spikeMinAbs: 45,
      spikeRatio: 2.5,
    });
    if (dbCpuCheck) {
      spikes.push({
        key: `db-cpu:${svc.serviceId}`,
        severity: dbCpuCheck.severity,
        category: "database",
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        provider: svc.provider,
        projectId: svc.projectId,
        title: `Postgres CPU spike on ${svc.serviceName}`,
        summary:
          dbCpuCheck.baseline !== null
            ? `Database CPU surged to ${dbCpuCheck.current.toFixed(1)}% vs ${dbCpuCheck.baseline}% baseline — check sequential scans or unindexed filters.`
            : `Database compute CPU sustained at ${dbCpuCheck.current.toFixed(1)}%.`,
        metricName: "sf_db_cpu_pct",
        currentValue: Number(dbCpuCheck.current.toFixed(1)),
        baselineValue: dbCpuCheck.baseline,
        unit: "%",
        badge: `${Math.round(dbCpuCheck.current)}% DB CPU`,
        detectedAt: now,
      });
    }

    if (
      typeof svc.dbConnectionsActive === "number" &&
      typeof svc.dbConnectionsMax === "number" &&
      svc.dbConnectionsMax > 0
    ) {
      const pct = (svc.dbConnectionsActive / svc.dbConnectionsMax) * 100;
      if (pct >= 80) {
        spikes.push({
          key: `db-conn:${svc.serviceId}`,
          severity: pct >= 90 ? "critical" : "warning",
          category: "database",
          serviceId: svc.serviceId,
          serviceName: svc.serviceName,
          provider: svc.provider,
          projectId: svc.projectId,
          title: `Postgres connection pool pressure on ${svc.serviceName}`,
          summary: `${Math.round(svc.dbConnectionsActive)} / ${Math.round(svc.dbConnectionsMax)} connections in use (${Math.round(pct)}%) — risk of connection exhaustion.`,
          metricName: "sf_db_connections_active",
          currentValue: Math.round(svc.dbConnectionsActive),
          baselineValue: Math.round(svc.dbConnectionsMax),
          unit: "conns",
          badge: `${Math.round(pct)}% pool`,
          detectedAt: now,
        });
      }
    }

    if (typeof svc.dbDeadlocks === "number" && svc.dbDeadlocks > 0) {
      spikes.push({
        key: `db-deadlocks:${svc.serviceId}`,
        severity: "critical",
        category: "database",
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        provider: svc.provider,
        projectId: svc.projectId,
        title: `Postgres deadlocks on ${svc.serviceName}`,
        summary: `Detected ${Math.round(svc.dbDeadlocks)} database deadlock${svc.dbDeadlocks === 1 ? "" : "s"} in the current window.`,
        metricName: "sf_db_deadlocks",
        currentValue: Math.round(svc.dbDeadlocks),
        baselineValue: 0,
        unit: "deadlocks",
        badge: `${Math.round(svc.dbDeadlocks)} deadlocks`,
        detectedAt: now,
      });
    }

    if (typeof svc.dbCacheHitPct === "number" && svc.dbCacheHitPct > 0 && svc.dbCacheHitPct < 88) {
      spikes.push({
        key: `db-cache:${svc.serviceId}`,
        severity: svc.dbCacheHitPct < 75 ? "critical" : "warning",
        category: "database",
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        provider: svc.provider,
        projectId: svc.projectId,
        title: `Low Postgres buffer cache hit ratio on ${svc.serviceName}`,
        summary: `Buffer cache hit ratio dropped to ${svc.dbCacheHitPct.toFixed(1)}% — queries are hitting disk I/O heavily.`,
        metricName: "sf_db_cache_hit_pct",
        currentValue: Number(svc.dbCacheHitPct.toFixed(1)),
        baselineValue: 99,
        unit: "%",
        badge: `${svc.dbCacheHitPct.toFixed(1)}% hit`,
        detectedAt: now,
      });
    }

    if (typeof svc.dbTxidExhaustionPct === "number" && svc.dbTxidExhaustionPct >= 70) {
      spikes.push({
        key: `db-txid:${svc.serviceId}`,
        severity: svc.dbTxidExhaustionPct >= 85 ? "critical" : "warning",
        category: "database",
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        provider: svc.provider,
        projectId: svc.projectId,
        title: `Transaction ID wraparound risk on ${svc.serviceName}`,
        summary: `Oldest unfrozen XID reached ${svc.dbTxidExhaustionPct.toFixed(1)}% of limit — check autovacuum progress.`,
        metricName: "sf_db_txid_exhaustion_pct",
        currentValue: Number(svc.dbTxidExhaustionPct.toFixed(1)),
        baselineValue: null,
        unit: "%",
        badge: `${Math.round(svc.dbTxidExhaustionPct)}% TXID`,
        detectedAt: now,
      });
    }

    // 5. Redis / Cache degradation
    if (
      typeof svc.cacheHitPct === "number" &&
      svc.cacheHitPct < 60 &&
      (svc.cacheOpsLatest ?? 0) >= 50
    ) {
      spikes.push({
        key: `cache-hit:${svc.serviceId}`,
        severity: "warning",
        category: "cache",
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        provider: svc.provider,
        projectId: svc.projectId,
        title: `Cache hit ratio drop on ${svc.serviceName}`,
        summary: `Cache hit ratio fell to ${svc.cacheHitPct.toFixed(1)}% — extra read pressure is spilling into your database.`,
        metricName: "sf_cache_hit_pct",
        currentValue: Number(svc.cacheHitPct.toFixed(1)),
        baselineValue: 85,
        unit: "%",
        badge: `${Math.round(svc.cacheHitPct)}% hit`,
        detectedAt: now,
      });
    }

    if (typeof svc.cacheLatencyP99Ms === "number" && svc.cacheLatencyP99Ms >= 50) {
      spikes.push({
        key: `cache-lat:${svc.serviceId}`,
        severity: svc.cacheLatencyP99Ms >= 150 ? "critical" : "warning",
        category: "cache",
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        provider: svc.provider,
        projectId: svc.projectId,
        title: `High Redis tail latency on ${svc.serviceName}`,
        summary: `Cache p99 latency reached ${Math.round(svc.cacheLatencyP99Ms)}ms.`,
        metricName: "sf_cache_latency_p99_ms",
        currentValue: Math.round(svc.cacheLatencyP99Ms),
        baselineValue: 10,
        unit: "ms",
        badge: `p99 ${Math.round(svc.cacheLatencyP99Ms)}ms`,
        detectedAt: now,
      });
    }

    if (typeof svc.cacheMemoryPct === "number" && svc.cacheMemoryPct >= 90) {
      spikes.push({
        key: `cache-mem:${svc.serviceId}`,
        severity: "critical",
        category: "cache",
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        provider: svc.provider,
        projectId: svc.projectId,
        title: `Cache memory limit nearly full on ${svc.serviceName}`,
        summary: `Redis memory utilization reached ${Math.round(svc.cacheMemoryPct)}% — risk of evictions or write rejections.`,
        metricName: "sf_cache_memory_bytes",
        currentValue: Math.round(svc.cacheMemoryPct),
        baselineValue: null,
        unit: "%",
        badge: `${Math.round(svc.cacheMemoryPct)}% mem`,
        detectedAt: now,
      });
    }

    // 6. Service-level 5xx burst
    const errCheck = evaluateSeriesSpike(svc.http5xxSeries, {
      saturationWarn: 25,
      saturationCrit: 100,
      spikeMinAbs: 5,
      spikeRatio: 3.0,
    });
    if (errCheck) {
      spikes.push({
        key: `http-5xx:${svc.serviceId}`,
        severity: errCheck.severity,
        category: "http_errors",
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        provider: svc.provider,
        projectId: svc.projectId,
        title: `5xx error burst on ${svc.serviceName}`,
        summary:
          errCheck.baseline !== null
            ? `Server errors spiked to ${Math.round(errCheck.current)} vs ${errCheck.baseline} baseline.`
            : `${Math.round(errCheck.current)} server 5xx errors in latest window.`,
        metricName: "sf_http_5xx",
        currentValue: Math.round(errCheck.current),
        baselineValue: errCheck.baseline,
        unit: "5xx",
        badge: `${Math.round(errCheck.current)} 5xx`,
        detectedAt: now,
      });
    }
  }

  // Long-lived durable job execution & SSE/streaming routes intentionally stay open for
  // seconds to minutes (e.g. Inngest step webhooks returning 206, SSE streams) and should
  // only alert on 5xx errors rather than latency spikes.
  const LONG_LIVED_ROUTE_RE =
    /(?:^|\/)(?:inngest|stream|sse|events|ws|websocket|mcp)(?:$|\/)/i;

  // 7. Per-route slowness & 5xx regressions (e.g. GET /filter latency spike)
  for (const r of args.routes ?? []) {
    if (r.requestCount < 5) continue;
    const svc = svcMap.get(r.serviceId);
    const serviceName = svc?.serviceName ?? r.provider;
    const projectId = svc?.projectId ?? null;
    const errRate = (r.count5xx / r.requestCount) * 100;

    if (r.count5xx >= 3 && errRate >= 5) {
      spikes.push({
        key: `route-5xx:${r.serviceId}:${r.method}:${r.routePattern}`,
        severity: errRate >= 15 ? "critical" : "warning",
        category: "http_route",
        serviceId: r.serviceId,
        serviceName,
        provider: r.provider,
        projectId,
        title: `5xx spike on ${r.method} ${r.routePattern}`,
        summary: `${r.count5xx} server errors (${errRate.toFixed(1)}% of ${r.requestCount} calls) on ${serviceName}.`,
        metricName: "sf_http_5xx",
        currentValue: Number(errRate.toFixed(1)),
        baselineValue: 0,
        unit: "%",
        routePattern: r.routePattern,
        method: r.method,
        badge: `${errRate.toFixed(1)}% 5xx`,
        detectedAt: now,
      });
      continue;
    }

    if (LONG_LIVED_ROUTE_RE.test(r.routePattern)) continue;

    const slowByBaseline =
      r.p95Ms !== null &&
      r.p95Ms >= 500 &&
      r.baselineP95Ms !== null &&
      r.baselineP95Ms > 10 &&
      r.p95Ms / r.baselineP95Ms >= 2.5;
    const slowAbsolute = r.p95Ms !== null && r.p95Ms >= 1500;

    if (slowByBaseline || slowAbsolute) {
      const p95 = Math.round(r.p95Ms!);
      spikes.push({
        key: `route-slow:${r.serviceId}:${r.method}:${r.routePattern}`,
        severity: p95 >= 2500 ? "critical" : "warning",
        category: "http_route",
        serviceId: r.serviceId,
        serviceName,
        provider: r.provider,
        projectId,
        title: `Slow endpoint: ${r.method} ${r.routePattern}`,
        summary:
          r.baselineP95Ms !== null && slowByBaseline
            ? `p95 latency jumped from ${Math.round(r.baselineP95Ms)}ms to ${p95}ms (+${r.p95DeltaPct ?? Math.round(((p95 - r.baselineP95Ms) / r.baselineP95Ms) * 100)}%) across ${r.requestCount} calls on ${serviceName}.`
            : `p95 latency reached ${p95}ms across ${r.requestCount} calls on ${serviceName}.`,
        metricName: "sf_http_latency_p95_ms",
        currentValue: p95,
        baselineValue: r.baselineP95Ms !== null ? Math.round(r.baselineP95Ms) : null,
        unit: "ms",
        routePattern: r.routePattern,
        method: r.method,
        badge: `p95 ${p95 >= 1000 ? `${(p95 / 1000).toFixed(2)}s` : `${p95}ms`}`,
        detectedAt: now,
      });
    }
  }

  const rank = { critical: 0, warning: 1 } as const;
  spikes.sort((a, b) => rank[a.severity] - rank[b.severity]);
  return spikes;
}
