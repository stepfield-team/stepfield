import { z } from "zod";

export const metricName = z.string().regex(/^[A-Za-z_:][A-Za-z0-9_:]{0,127}$/);
export const seriesQuery = z.object({
  metric: metricName,
  calculation: z.enum(["avg", "max", "min", "sum", "rate", "p95"]).default("avg"),
  route: z.string().max(256).optional(),
  method: z
    .string()
    .regex(/^[A-Z]{2,10}$/)
    .optional(),
});
export const explorerQuery = seriesQuery.extend({
  serviceId: z.string().min(1).max(128),
  hours: z.number().int().min(1).max(8760).default(24),
  tab: z.enum(["metrics", "logs", "traces"]),
  search: z.string().max(200).optional(),
  field: z
    .string()
    .regex(/^[\w.-]{1,64}$/)
    .optional(),
  value: z.string().max(128).optional(),
  minStatus: z.number().int().min(100).max(599).optional(),
  minDuration: z.number().min(0).max(86_400_000).optional(),
  traceId: z
    .string()
    .regex(/^[a-f0-9]{32}$/)
    .optional(),
});
export type ExplorerQuery = z.infer<typeof explorerQuery>;
export const alertRule = seriesQuery.extend({
  comparison: z.enum(["above", "below", "anomaly"]),
  threshold: z.number().finite(),
  minutes: z.number().int().min(1).max(60),
  channel: z.enum(["email", "slack", "discord", "pagerduty", "webhook"]),
});
export type AlertRule = z.infer<typeof alertRule>;
export const monitorInput = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("key") }),
    z.object({ kind: z.literal("view"), query: explorerQuery }),
    z.object({
      kind: z.literal("rule"),
      rule: alertRule,
      destination: z.string().trim().min(1).max(2048),
    }),
  ])
  .and(z.object({ name: z.string().trim().min(1).max(80), serviceId: z.string().min(1).max(128) }));
export type MonitorInput = z.infer<typeof monitorInput>;
export interface MonitorItem {
  id: string;
  serviceId: string;
  name: string;
  kind: MonitorInput["kind"];
  query?: ExplorerQuery;
  rule?: AlertRule;
  destinationPreview?: string | null;
  state: string;
  lastSeen: string | null;
}

export interface ProjectSettingsLastSyncStats {
  mode: "manual" | "auto";
  metricsWritten: number;
  logsWritten: number;
  routeEventsWritten: number;
  probesRecorded: number;
}

export interface ProjectServiceTelemetryCoverage {
  serviceId: string;
  serviceName: string;
  provider: string;
  kind: string;
  status: string;
  collectsLogs: boolean;
  collectsProviderMetrics: boolean;
  collectsSyntheticProbes: boolean;
  hasIngestKey: boolean;
  lastSeenAt: string;
}

export interface ProjectSettingsSummary {
  polling: {
    configuredIntervalSeconds: number;
    effectiveIntervalSeconds: number;
    scheduler: "inngest" | "worker" | "built_in_loop";
    lastSyncedAt: string | null;
    lastSyncStats: ProjectSettingsLastSyncStats | null;
    backfillDays: number;
  };
  stores: {
    metricsOnline: boolean;
    logsOnline: boolean;
    planTier: string;
    planName: string;
    metricRetentionDays: number;
    logRetentionDays: number;
  };
  notifications: {
    emailDeliveryConfigured: boolean;
    defaultNotificationEmail: string | null;
    notifyOnDeployFailure: boolean;
    notifyOnSpikes: boolean;
    activeRuleCount: number;
    channelSummary: Array<{ channel: AlertRule["channel"]; count: number }>;
  };
  serviceCoverage: ProjectServiceTelemetryCoverage[];
}
export interface TraceSpanEvent {
  name: string;
  timestampMs?: number;
  attributes?: Record<string, string>;
}
export interface TraceSpan {
  traceId: string;
  spanId: string;
  parentId: string;
  serviceId: string;
  serviceName?: string;
  parentServiceId?: string;
  spanKind?: string;
  statusCode?: number;
  name: string;
  route: string;
  durationMs: number;
  startMs: number;
  error: number;
  commit: string;
  attributes?: Record<string, string>;
  events?: TraceSpanEvent[];
}
export interface LogErrorCluster {
  fingerprint: string;
  sampleMessage: string;
  level: "error" | "warn";
  count: number;
  serviceIds: string[];
  serviceNames: string[];
  routePattern: string | null;
  firstSeen: string;
  lastSeen: string;
  sampleTraceId: string | null;
  sampleCommitSha: string | null;
}
export const customTelemetryDataset = z.enum(["logs", "traces", "routes"]);
export type CustomTelemetryDataset = z.infer<typeof customTelemetryDataset>;
export const customTelemetryFilterOp = z.enum([
  "eq",
  "neq",
  "contains",
  "starts_with",
  "gt",
  "gte",
  "lt",
  "lte",
  "in",
]);
export type CustomTelemetryFilterOp = z.infer<typeof customTelemetryFilterOp>;
export const customTelemetryFilter = z.object({
  field: z.string().regex(/^(?:[a-z][a-z0-9_]{0,31}|attr\.[A-Za-z0-9_.:-]{1,48})$/),
  op: customTelemetryFilterOp,
  value: z.union([
    z.string().max(200),
    z.number().finite(),
    z.array(z.union([z.string().max(128), z.number().finite()])).min(1).max(20),
  ]),
});
export type CustomTelemetryFilter = z.infer<typeof customTelemetryFilter>;
export const customTelemetryMetric = z.enum([
  "count",
  "error_count",
  "avg",
  "max",
  "p50",
  "p95",
  "p99",
  "uniq_traces",
]);
export type CustomTelemetryMetric = z.infer<typeof customTelemetryMetric>;
export const customTelemetryQuery = z.object({
  dataset: customTelemetryDataset.default("logs"),
  hours: z.number().int().min(1).max(720).default(24),
  serviceId: z.string().min(1).max(128).optional(),
  search: z.string().max(160).optional(),
  filters: z.array(customTelemetryFilter).max(12).default([]),
  groupBy: z
    .array(
      z.enum([
        "service_id",
        "service_name",
        "provider",
        "route_pattern",
        "method",
        "status_code",
        "level",
        "commit_sha",
        "fingerprint",
        "span_kind",
        "name",
        "hour",
        "minute",
      ]),
    )
    .max(3)
    .default([]),
  metrics: z.array(customTelemetryMetric).max(5).default([]),
  orderBy: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/).optional(),
  orderDir: z.enum(["asc", "desc"]).default("desc"),
  limit: z.number().int().min(1).max(100).default(40),
});
export type CustomTelemetryQuery = z.infer<typeof customTelemetryQuery>;
export interface CustomTelemetrySearchResult {
  dataset: CustomTelemetryDataset;
  mode: "rows" | "grouped";
  windowHours: number;
  rowCount: number;
  rows: Array<Record<string, unknown>>;
}
export interface ExplorerResult {
  expression?: string;
  series?: [number, number][];
  logs?: Array<{
    id: string;
    timestamp: string;
    level: string;
    message: string;
    statusCode: number | null;
    durationMs: number | null;
    traceId?: string | null;
    spanId?: string | null;
    commitSha?: string | null;
    fingerprint?: string | null;
    serviceName?: string;
  }>;
  correlatedLogs?: Array<{
    id: string;
    timestamp: string;
    level: string;
    message: string;
    serviceId: string;
    serviceName: string;
    spanId: string | null;
    statusCode: number | null;
    durationMs: number | null;
  }>;
  errorClusters?: LogErrorCluster[];
  histogram?: Array<{ time: number; count: number }>;
  spans?: TraceSpan[];
  releases?: Array<{ serviceId: string | null; commitSha: string | null; startedAt: string }>;
}
