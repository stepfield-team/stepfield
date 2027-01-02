import type { ProviderId } from "@stepfield/contracts";

/**
 * Canonical Stepfield metric catalog stored in VictoriaMetrics.
 * Every provider adapter normalizes into these exact names and units so
 * dashboards, spike detection, and MCP queries are 100% provider-agnostic.
 */
export type TelemetryMetricName =
  // Compute & container resources
  | "sf_compute_cpu_pct"
  | "sf_compute_memory_bytes"
  | "sf_compute_memory_limit_bytes"
  | "sf_compute_memory_pct"
  | "sf_compute_disk_pct"
  | "sf_compute_network_rx_bps"
  | "sf_compute_network_tx_bps"
  | "sf_compute_load_1m"
  | "sf_compute_active_cpu_ms"
  // HTTP & edge
  | "sf_http_requests"
  | "sf_http_2xx"
  | "sf_http_4xx"
  | "sf_http_5xx"
  | "sf_http_latency_p50_ms"
  | "sf_http_latency_p95_ms"
  | "sf_http_latency_p99_ms"
  | "sf_http_cached_requests"
  | "sf_http_bandwidth_bytes"
  // Database (Postgres)
  | "sf_db_cpu_pct"
  | "sf_db_memory_pct"
  | "sf_db_connections_active"
  | "sf_db_connections_max"
  | "sf_db_cache_hit_pct"
  | "sf_db_storage_bytes"
  | "sf_db_compute_seconds"
  | "sf_db_transfer_bytes"
  | "sf_db_deadlocks"
  | "sf_db_seq_scans"
  | "sf_db_txid_exhaustion_pct"
  | "sf_db_replication_lag_bytes"
  | "sf_db_disk_iops"
  | "sf_db_advisors_count"
  // Cache (Redis / Valkey)
  | "sf_cache_hit_pct"
  | "sf_cache_ops"
  | "sf_cache_hits"
  | "sf_cache_misses"
  | "sf_cache_reads"
  | "sf_cache_writes"
  | "sf_cache_latency_p50_ms"
  | "sf_cache_latency_p99_ms"
  | "sf_cache_memory_bytes"
  | "sf_cache_memory_limit_bytes"
  | "sf_cache_connections_active"
  | "sf_cache_keys_total"
  | "sf_cache_bandwidth_bytes"
  | "sf_cache_read_latency_p99_ms"
  | "sf_cache_write_latency_p99_ms"
  | "sf_cache_ops_per_sec"
  // Background jobs
  | "sf_jobs_completed"
  | "sf_jobs_failed"
  | "sf_jobs_retried"
  | "sf_jobs_queued"
  | "sf_jobs_p95_ms"
  // Product analytics, observability, email & synthetic probes
  | "sf_traffic_pageviews"
  | "sf_traffic_visitors"
  | "sf_traffic_sessions"
  | "sf_errors_count"
  | "sf_errors_unresolved"
  | "sf_uptime_pct"
  | "sf_email_delivered"
  | "sf_email_bounced"
  | "sf_synthetic_ok"
  | "sf_synthetic_ttfb_ms"
  | "sf_synthetic_ssl_days";

export interface TelemetryLabels {
  org_id: string;
  project_id: string;
  service_id: string;
  provider: ProviderId;
  service_kind: string;
  extra?: Record<string, string>;
  route_pattern?: string;
  method?: string;
}

export interface NormalizedMetricPoint {
  metric: TelemetryMetricName | (string & {});
  value: number;
  timestampMs: number;
  labels: TelemetryLabels;
}

export interface NormalizedLogEvent {
  id: string;
  org_id: string;
  project_id: string;
  service_id: string;
  provider: ProviderId;
  service_name: string;
  deployment_id: string;
  level: "info" | "warn" | "error";
  route_pattern: string;
  method: string;
  status_code: number;
  duration_ms: number | null;
  message: string;
  trace_id?: string;
  span_id?: string;
  commit_sha?: string;
  fingerprint?: string;
  attributes?: Record<string, string>;
  ts: Date;
  /** Plan-derived per-row expiration timestamp enforced natively by ClickHouse TTL. */
  expires_at: Date;
}

export interface NormalizedRouteEvent {
  org_id: string;
  project_id: string;
  service_id: string;
  provider: ProviderId;
  method: string;
  route_pattern: string;
  status_code: number;
  duration_ms: number | null;
  ts: Date;
  /** Plan-derived per-row expiration timestamp enforced natively by ClickHouse TTL. */
  expires_at: Date;
}

export interface RawProviderAnalyticsSample {
  serviceExternalId?: string | null;
  category:
    | "traffic"
    | "errors"
    | "uptime"
    | "email"
    | "database"
    | "cache"
    | "jobs"
    | "http"
    | "compute"
    | "dns"
    | "synthetic";
  bucketStart: Date;
  bucketEnd: Date;
  metrics: Record<string, number>;
  /** Optional route/method tags for path-level provider metrics (Vercel / Render). */
  routePattern?: string | null;
  method?: string | null;
}

export interface RawProviderLogEntry {
  id: string;
  timestamp: string;
  level: "info" | "warn" | "error";
  serviceName: string;
  deploymentId: string | null;
  message: string;
  traceId?: string | null;
  spanId?: string | null;
  commitSha?: string | null;
  attributes?: Record<string, unknown>;
}

export interface DetectedSpike {
  key: string;
  severity: "critical" | "warning";
  category: "compute" | "database" | "cache" | "http_route" | "http_errors" | "jobs" | "synthetic";
  serviceId: string;
  serviceName: string;
  provider: ProviderId;
  projectId: string | null;
  title: string;
  summary: string;
  metricName: string;
  currentValue: number;
  baselineValue: number | null;
  unit: string;
  routePattern?: string | null;
  method?: string | null;
  badge: string;
  detectedAt: Date;
}

export interface TelemetryEngineConfig {
  victoriaMetricsUrl?: string;
  clickhouseUrl?: string;
  clickhouseUser?: string;
  clickhousePassword?: string;
  clickhouseDatabase?: string;
  fetchImpl?: typeof fetch;
}

export function computeExpiryDate(ts: Date, retentionDays: number): Date {
  const safeDays = Math.max(1, Math.min(3650, Math.round(retentionDays)));
  return new Date(ts.getTime() + safeDays * 86_400_000);
}
