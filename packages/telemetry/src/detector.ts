import {
  resolveAlertThresholds,
  type AlertThresholds,
  type ProviderId,
} from "@stepfield/contracts";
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
  dbMemoryPctSeries?: readonly number[];
  dbConnectionsActive?: number | null;
  dbConnectionsMax?: number | null;
  dbStorageBytes?: number | null;
  dbStorageLimitBytes?: number | null;
  dbCacheHitPct?: number | null;
  dbDeadlocks?: number | null;
  dbReplicationLagBytes?: number | null;
  dbTxidExhaustionPct?: number | null;
  cacheHitPct?: number | null;
  cacheOpsLatest?: number | null;
  cacheLatencyP99Ms?: number | null;
  cacheMemoryPct?: number | null;
  jobsCompleted?: number | null;
  jobsFailed?: number | null;
  jobsQueued?: number | null;
  jobsP95Ms?: number | null;
  syntheticTtfbMs?: number | null;
  sslDaysRemaining?: number | null;
  probeFailureCount?: number | null;
  http5xxSeries?: readonly number[];
  thresholds?: Partial<AlertThresholds> | null;
}

function formatBytesHuman(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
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
  thresholds?: Partial<AlertThresholds> | null;
  now?: Date;
}): DetectedSpike[] {
  const now = args.now ?? new Date();
  const spikes: DetectedSpike[] = [];
  const svcMap = new Map(args.services.map((s) => [s.serviceId, s]));
  const baseThresholds = resolveAlertThresholds(args.thresholds);

  for (const svc of args.services) {
    const th = svc.thresholds
      ? resolveAlertThresholds({ ...baseThresholds, ...svc.thresholds })
      : baseThresholds;

    // 1. Compute / Container CPU saturation or spike
    const cpuCheck = evaluateSeriesSpike(svc.cpuPctSeries, {
      saturationWarn: th.cpuWarnPct,
      saturationCrit: th.cpuCritPct,
      spikeMinAbs: Math.min(45, Math.round(th.cpuWarnPct * 0.6)),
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
            : `Container CPU sustained at ${cpuCheck.current.toFixed(1)}% (threshold ${th.cpuWarnPct}%/${th.cpuCritPct}%) on ${svc.provider}.`,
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
      saturationWarn: th.memoryWarnPct,
      saturationCrit: th.memoryCritPct,
      spikeMinAbs: Math.min(70, Math.round(th.memoryWarnPct * 0.85)),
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
            : `Memory utilization at ${memCheck.current.toFixed(1)}% of container cap (threshold ${th.memoryWarnPct}%/${th.memoryCritPct}%).`,
        metricName: "sf_compute_memory_pct",
        currentValue: Number(memCheck.current.toFixed(1)),
        baselineValue: memCheck.baseline,
        unit: "%",
        badge: `${Math.round(memCheck.current)}% RAM`,
        detectedAt: now,
      });
    }

    // 3. Disk saturation
    if (typeof svc.diskPctLatest === "number" && svc.diskPctLatest >= th.diskWarnPct) {
      spikes.push({
        key: `disk:${svc.serviceId}`,
        severity: svc.diskPctLatest >= th.diskCritPct ? "critical" : "warning",
        category: "compute",
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        provider: svc.provider,
        projectId: svc.projectId,
        title: `Disk nearly full on ${svc.serviceName}`,
        summary: `Disk usage reached ${svc.diskPctLatest.toFixed(1)}% (threshold ${th.diskWarnPct}%/${th.diskCritPct}%) — risk of write failures and halts.`,
        metricName: "sf_compute_disk_pct",
        currentValue: Number(svc.diskPctLatest.toFixed(1)),
        baselineValue: null,
        unit: "%",
        badge: `${Math.round(svc.diskPctLatest)}% disk`,
        detectedAt: now,
      });
    }

    // 4. Database (Postgres) stress: CPU, Memory, Connection Pool, Storage Cap, Deadlocks, Cache Hit, Replication Lag, TXID
    const dbCpuCheck = evaluateSeriesSpike(svc.dbCpuPctSeries, {
      saturationWarn: th.cpuWarnPct,
      saturationCrit: th.cpuCritPct,
      spikeMinAbs: Math.min(45, Math.round(th.cpuWarnPct * 0.6)),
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
        title: `Database CPU spike on ${svc.serviceName}`,
        summary:
          dbCpuCheck.baseline !== null
            ? `Database CPU surged to ${dbCpuCheck.current.toFixed(1)}% vs ${dbCpuCheck.baseline}% baseline — check sequential scans or unindexed filters.`
            : `Database compute CPU sustained at ${dbCpuCheck.current.toFixed(1)}% (threshold ${th.cpuWarnPct}%/${th.cpuCritPct}%).`,
        metricName: "sf_db_cpu_pct",
        currentValue: Number(dbCpuCheck.current.toFixed(1)),
        baselineValue: dbCpuCheck.baseline,
        unit: "%",
        badge: `${Math.round(dbCpuCheck.current)}% DB CPU`,
        detectedAt: now,
      });
    }

    const dbMemCheck = evaluateSeriesSpike(svc.dbMemoryPctSeries, {
      saturationWarn: th.dbMemoryWarnPct,
      saturationCrit: Math.max(th.dbMemoryWarnPct, 92),
      spikeMinAbs: 75,
      spikeRatio: 2.0,
    });
    if (dbMemCheck) {
      spikes.push({
        key: `db-mem:${svc.serviceId}`,
        severity: dbMemCheck.severity,
        category: "database",
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        provider: svc.provider,
        projectId: svc.projectId,
        title: `Database memory pressure on ${svc.serviceName}`,
        summary: `Database memory utilization reached ${dbMemCheck.current.toFixed(1)}% (threshold ${th.dbMemoryWarnPct}%) — risk of OOM or heavy swapping.`,
        metricName: "sf_db_memory_pct",
        currentValue: Number(dbMemCheck.current.toFixed(1)),
        baselineValue: dbMemCheck.baseline,
        unit: "%",
        badge: `${Math.round(dbMemCheck.current)}% DB RAM`,
        detectedAt: now,
      });
    }

    if (
      typeof svc.dbConnectionsActive === "number" &&
      typeof svc.dbConnectionsMax === "number" &&
      svc.dbConnectionsMax > 0
    ) {
      const pct = (svc.dbConnectionsActive / svc.dbConnectionsMax) * 100;
      if (pct >= th.dbConnectionsWarnPct) {
        spikes.push({
          key: `db-conn:${svc.serviceId}`,
          severity: pct >= th.dbConnectionsCritPct ? "critical" : "warning",
          category: "database",
          serviceId: svc.serviceId,
          serviceName: svc.serviceName,
          provider: svc.provider,
          projectId: svc.projectId,
          title: `Database connection pool pressure on ${svc.serviceName}`,
          summary: `${Math.round(svc.dbConnectionsActive)} / ${Math.round(svc.dbConnectionsMax)} connections in use (${Math.round(pct)}%, cap threshold ${th.dbConnectionsWarnPct}%) — risk of connection exhaustion.`,
          metricName: "sf_db_connections_active",
          currentValue: Math.round(svc.dbConnectionsActive),
          baselineValue: Math.round(svc.dbConnectionsMax),
          unit: "conns",
          badge: `${Math.round(pct)}% pool`,
          detectedAt: now,
        });
      }
    }

    if (
      typeof svc.dbStorageBytes === "number" &&
      typeof svc.dbStorageLimitBytes === "number" &&
      svc.dbStorageLimitBytes > 0
    ) {
      const pct = (svc.dbStorageBytes / svc.dbStorageLimitBytes) * 100;
      if (pct >= th.dbStorageWarnPct) {
        spikes.push({
          key: `db-storage:${svc.serviceId}`,
          severity: pct >= th.dbStorageCritPct ? "critical" : "warning",
          category: "database",
          serviceId: svc.serviceId,
          serviceName: svc.serviceName,
          provider: svc.provider,
          projectId: svc.projectId,
          title: `Database storage approaching cap on ${svc.serviceName}`,
          summary: `Used ${formatBytesHuman(svc.dbStorageBytes)} of ${formatBytesHuman(svc.dbStorageLimitBytes)} (${Math.round(pct)}%, cap threshold ${th.dbStorageWarnPct}%) — expand storage or prune old data before writes fail.`,
          metricName: "sf_db_storage_bytes",
          currentValue: Math.round(pct),
          baselineValue: th.dbStorageWarnPct,
          unit: "%",
          badge: `${Math.round(pct)}% storage`,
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
        title: `Database deadlocks on ${svc.serviceName}`,
        summary: `Detected ${Math.round(svc.dbDeadlocks)} database deadlock${svc.dbDeadlocks === 1 ? "" : "s"} in the current window.`,
        metricName: "sf_db_deadlocks",
        currentValue: Math.round(svc.dbDeadlocks),
        baselineValue: 0,
        unit: "deadlocks",
        badge: `${Math.round(svc.dbDeadlocks)} deadlocks`,
        detectedAt: now,
      });
    }

    if (
      typeof svc.dbCacheHitPct === "number" &&
      svc.dbCacheHitPct > 0 &&
      svc.dbCacheHitPct < th.dbCacheHitFloorPct
    ) {
      spikes.push({
        key: `db-cache:${svc.serviceId}`,
        severity: svc.dbCacheHitPct < Math.max(50, th.dbCacheHitFloorPct - 13) ? "critical" : "warning",
        category: "database",
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        provider: svc.provider,
        projectId: svc.projectId,
        title: `Low buffer cache hit ratio on ${svc.serviceName}`,
        summary: `Buffer cache hit ratio dropped to ${svc.dbCacheHitPct.toFixed(1)}% (floor ${th.dbCacheHitFloorPct}%) — queries are hitting disk I/O heavily.`,
        metricName: "sf_db_cache_hit_pct",
        currentValue: Number(svc.dbCacheHitPct.toFixed(1)),
        baselineValue: th.dbCacheHitFloorPct,
        unit: "%",
        badge: `${svc.dbCacheHitPct.toFixed(1)}% hit`,
        detectedAt: now,
      });
    }

    if (
      typeof svc.dbReplicationLagBytes === "number" &&
      svc.dbReplicationLagBytes >= th.dbReplicationLagWarnMb * 1024 * 1024
    ) {
      const lagMb = svc.dbReplicationLagBytes / (1024 * 1024);
      spikes.push({
        key: `db-repl:${svc.serviceId}`,
        severity: lagMb >= th.dbReplicationLagWarnMb * 5 ? "critical" : "warning",
        category: "database",
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        provider: svc.provider,
        projectId: svc.projectId,
        title: `High replication lag on ${svc.serviceName}`,
        summary: `Replica lags primary by ${formatBytesHuman(svc.dbReplicationLagBytes)} (threshold ${th.dbReplicationLagWarnMb} MB).`,
        metricName: "sf_db_replication_lag_bytes",
        currentValue: Number(lagMb.toFixed(1)),
        baselineValue: th.dbReplicationLagWarnMb,
        unit: "MB",
        badge: `${Math.round(lagMb)} MB lag`,
        detectedAt: now,
      });
    }

    if (typeof svc.dbTxidExhaustionPct === "number" && svc.dbTxidExhaustionPct >= th.dbTxidWarnPct) {
      spikes.push({
        key: `db-txid:${svc.serviceId}`,
        severity: svc.dbTxidExhaustionPct >= Math.max(th.dbTxidWarnPct + 10, 85) ? "critical" : "warning",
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

    // 5. Redis / Cache degradation & memory cap
    if (
      typeof svc.cacheHitPct === "number" &&
      svc.cacheHitPct < th.cacheHitFloorPct &&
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
        summary: `Cache hit ratio fell to ${svc.cacheHitPct.toFixed(1)}% (floor ${th.cacheHitFloorPct}%) — extra read pressure is spilling into your database.`,
        metricName: "sf_cache_hit_pct",
        currentValue: Number(svc.cacheHitPct.toFixed(1)),
        baselineValue: th.cacheHitFloorPct,
        unit: "%",
        badge: `${Math.round(svc.cacheHitPct)}% hit`,
        detectedAt: now,
      });
    }

    if (typeof svc.cacheLatencyP99Ms === "number" && svc.cacheLatencyP99Ms >= th.cacheLatencyP99WarnMs) {
      spikes.push({
        key: `cache-lat:${svc.serviceId}`,
        severity: svc.cacheLatencyP99Ms >= th.cacheLatencyP99WarnMs * 3 ? "critical" : "warning",
        category: "cache",
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        provider: svc.provider,
        projectId: svc.projectId,
        title: `High cache tail latency on ${svc.serviceName}`,
        summary: `Cache p99 latency reached ${Math.round(svc.cacheLatencyP99Ms)}ms (threshold ${th.cacheLatencyP99WarnMs}ms).`,
        metricName: "sf_cache_latency_p99_ms",
        currentValue: Math.round(svc.cacheLatencyP99Ms),
        baselineValue: th.cacheLatencyP99WarnMs,
        unit: "ms",
        badge: `p99 ${Math.round(svc.cacheLatencyP99Ms)}ms`,
        detectedAt: now,
      });
    }

    if (typeof svc.cacheMemoryPct === "number" && svc.cacheMemoryPct >= th.cacheMemoryWarnPct) {
      spikes.push({
        key: `cache-mem:${svc.serviceId}`,
        severity: svc.cacheMemoryPct >= th.cacheMemoryCritPct ? "critical" : "warning",
        category: "cache",
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        provider: svc.provider,
        projectId: svc.projectId,
        title: `Cache memory cap approaching on ${svc.serviceName}`,
        summary: `Cache memory utilization reached ${Math.round(svc.cacheMemoryPct)}% (cap threshold ${th.cacheMemoryWarnPct}%/${th.cacheMemoryCritPct}%) — risk of key evictions or write rejections.`,
        metricName: "sf_cache_memory_bytes",
        currentValue: Math.round(svc.cacheMemoryPct),
        baselineValue: null,
        unit: "%",
        badge: `${Math.round(svc.cacheMemoryPct)}% mem`,
        detectedAt: now,
      });
    }

    // 6. Durable Jobs / Queue failure rate & backlog
    const totalJobs = (svc.jobsCompleted ?? 0) + (svc.jobsFailed ?? 0);
    if (typeof svc.jobsFailed === "number" && svc.jobsFailed >= 2 && totalJobs >= 5) {
      const failPct = (svc.jobsFailed / totalJobs) * 100;
      if (failPct >= th.jobsFailRateWarnPct) {
        spikes.push({
          key: `jobs-fail:${svc.serviceId}`,
          severity: failPct >= th.jobsFailRateCritPct ? "critical" : "warning",
          category: "jobs",
          serviceId: svc.serviceId,
          serviceName: svc.serviceName,
          provider: svc.provider,
          projectId: svc.projectId,
          title: `High job failure rate on ${svc.serviceName}`,
          summary: `${Math.round(svc.jobsFailed)} of ${Math.round(totalJobs)} background runs failed (${failPct.toFixed(1)}%, threshold ${th.jobsFailRateWarnPct}%).`,
          metricName: "sf_jobs_failed",
          currentValue: Number(failPct.toFixed(1)),
          baselineValue: th.jobsFailRateWarnPct,
          unit: "%",
          badge: `${failPct.toFixed(0)}% failed`,
          detectedAt: now,
        });
      }
    }

    if (typeof svc.jobsQueued === "number" && svc.jobsQueued >= th.jobsQueuedWarnCount) {
      spikes.push({
        key: `jobs-queue:${svc.serviceId}`,
        severity: svc.jobsQueued >= th.jobsQueuedWarnCount * 5 ? "critical" : "warning",
        category: "jobs",
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        provider: svc.provider,
        projectId: svc.projectId,
        title: `Job queue backlog on ${svc.serviceName}`,
        summary: `${Math.round(svc.jobsQueued)} jobs queued (threshold ${th.jobsQueuedWarnCount}) — workers may be saturated or stalled.`,
        metricName: "sf_jobs_queued",
        currentValue: Math.round(svc.jobsQueued),
        baselineValue: th.jobsQueuedWarnCount,
        unit: "jobs",
        badge: `${Math.round(svc.jobsQueued)} queued`,
        detectedAt: now,
      });
    }

    // 7. Synthetic Edge Probes & TLS Certificate Expiry
    if (typeof svc.probeFailureCount === "number" && svc.probeFailureCount >= 2) {
      spikes.push({
        key: `probe-down:${svc.serviceId}`,
        severity: "critical",
        category: "synthetic",
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        provider: svc.provider,
        projectId: svc.projectId,
        title: `Endpoint health probe failing on ${svc.serviceName}`,
        summary: `${svc.probeFailureCount} consecutive public health checks failed for ${svc.serviceName}.`,
        metricName: "sf_synthetic_uptime_pct",
        currentValue: 0,
        baselineValue: 100,
        unit: "%",
        badge: "Probe down",
        detectedAt: now,
      });
    } else if (
      typeof svc.syntheticTtfbMs === "number" &&
      svc.syntheticTtfbMs >= th.syntheticTtfbWarnMs
    ) {
      spikes.push({
        key: `probe-ttfb:${svc.serviceId}`,
        severity: svc.syntheticTtfbMs >= th.syntheticTtfbWarnMs * 2 ? "critical" : "warning",
        category: "synthetic",
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        provider: svc.provider,
        projectId: svc.projectId,
        title: `Slow edge TTFB on ${svc.serviceName}`,
        summary: `Public probe TTFB reached ${Math.round(svc.syntheticTtfbMs)}ms (threshold ${th.syntheticTtfbWarnMs}ms).`,
        metricName: "sf_synthetic_ttfb_ms",
        currentValue: Math.round(svc.syntheticTtfbMs),
        baselineValue: th.syntheticTtfbWarnMs,
        unit: "ms",
        badge: `TTFB ${Math.round(svc.syntheticTtfbMs)}ms`,
        detectedAt: now,
      });
    }

    if (
      typeof svc.sslDaysRemaining === "number" &&
      svc.sslDaysRemaining <= th.sslExpiryWarnDays
    ) {
      spikes.push({
        key: `ssl-expiry:${svc.serviceId}`,
        severity: svc.sslDaysRemaining <= th.sslExpiryCritDays ? "critical" : "warning",
        category: "synthetic",
        serviceId: svc.serviceId,
        serviceName: svc.serviceName,
        provider: svc.provider,
        projectId: svc.projectId,
        title: `TLS certificate expiring soon on ${svc.serviceName}`,
        summary: `TLS certificate expires in ${Math.max(0, Math.round(svc.sslDaysRemaining))} day${svc.sslDaysRemaining === 1 ? "" : "s"} (threshold ${th.sslExpiryWarnDays}d / ${th.sslExpiryCritDays}d).`,
        metricName: "sf_synthetic_ssl_days",
        currentValue: Math.max(0, Math.round(svc.sslDaysRemaining)),
        baselineValue: th.sslExpiryWarnDays,
        unit: "days",
        badge: `TLS ${Math.max(0, Math.round(svc.sslDaysRemaining))}d`,
        detectedAt: now,
      });
    }

    // 8. Service-level 5xx burst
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

  // 9. Per-route slowness & 5xx regressions (respecting per-project thresholds)
  for (const r of args.routes ?? []) {
    if (r.requestCount < 5) continue;
    const svc = svcMap.get(r.serviceId);
    const th = svc?.thresholds
      ? resolveAlertThresholds({ ...baseThresholds, ...svc.thresholds })
      : baseThresholds;
    const serviceName = svc?.serviceName ?? r.provider;
    const projectId = svc?.projectId ?? null;
    const errRate = (r.count5xx / r.requestCount) * 100;

    if (r.count5xx >= 3 && errRate >= th.http5xxRateWarnPct) {
      spikes.push({
        key: `route-5xx:${r.serviceId}:${r.method}:${r.routePattern}`,
        severity: errRate >= th.http5xxRateCritPct ? "critical" : "warning",
        category: "http_route",
        serviceId: r.serviceId,
        serviceName,
        provider: r.provider,
        projectId,
        title: `5xx spike on ${r.method} ${r.routePattern}`,
        summary: `${r.count5xx} server errors (${errRate.toFixed(1)}% of ${r.requestCount} calls, threshold ${th.http5xxRateWarnPct}%) on ${serviceName}.`,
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
      r.p95Ms >= Math.min(500, Math.round(th.httpLatencyP95WarnMs * 0.4)) &&
      r.baselineP95Ms !== null &&
      r.baselineP95Ms > 10 &&
      r.p95Ms / r.baselineP95Ms >= 2.5;
    const slowAbsolute = r.p95Ms !== null && r.p95Ms >= th.httpLatencyP95WarnMs;

    if (slowByBaseline || slowAbsolute) {
      const p95 = Math.round(r.p95Ms!);
      spikes.push({
        key: `route-slow:${r.serviceId}:${r.method}:${r.routePattern}`,
        severity: p95 >= th.httpLatencyP95CritMs ? "critical" : "warning",
        category: "http_route",
        serviceId: r.serviceId,
        serviceName,
        provider: r.provider,
        projectId,
        title: `Slow endpoint: ${r.method} ${r.routePattern}`,
        summary:
          r.baselineP95Ms !== null && slowByBaseline
            ? `p95 latency jumped from ${Math.round(r.baselineP95Ms)}ms to ${p95}ms (+${r.p95DeltaPct ?? Math.round(((p95 - r.baselineP95Ms) / r.baselineP95Ms) * 100)}%) across ${r.requestCount} calls on ${serviceName}.`
            : `p95 latency reached ${p95}ms (threshold ${th.httpLatencyP95WarnMs}ms) across ${r.requestCount} calls on ${serviceName}.`,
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
