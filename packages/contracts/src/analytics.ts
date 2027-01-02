import { z } from "zod";
import { PlanTierSchema } from "./billing";
import { ProviderIdSchema } from "./connections";

export const AnalyticsRangeSchema = z.enum(["24h", "7d", "14d", "30d", "90d", "custom"]);
export type AnalyticsRange = z.infer<typeof AnalyticsRangeSchema>;

export const AnalyticsGranularitySchema = z.enum(["hour", "day", "week"]);
export type AnalyticsGranularity = z.infer<typeof AnalyticsGranularitySchema>;

export const AnalyticsLayerSchema = z.enum([
  "overview",
  "api",
  "frontend",
  "database",
  "cache",
  "jobs",
]);
export type AnalyticsLayer = z.infer<typeof AnalyticsLayerSchema>;

export const AnalyticsCategorySchema = z.enum([
  "traffic",
  "errors",
  "uptime",
  "email",
  "database",
  "cache",
  "jobs",
  "http",
  "compute",
  "dns",
  "synthetic",
]);
export type AnalyticsCategory = z.infer<typeof AnalyticsCategorySchema>;

export const StackArchetypeSchema = z.enum([
  "api_service",
  "fullstack_saas",
  "database_heavy",
  "frontend_edge",
  "worker_pipeline",
  "mixed",
]);
export type StackArchetype = z.infer<typeof StackArchetypeSchema>;

export const AnalyticsModuleIdSchema = z.enum([
  "http_api",
  "database",
  "cache",
  "jobs",
  "compute",
  "edge_dns",
  "deployments",
  "product_analytics",
  "errors",
  "email",
  "spend",
]);
export type AnalyticsModuleId = z.infer<typeof AnalyticsModuleIdSchema>;

export const ProjectStackProfileSchema = z.object({
  archetype: StackArchetypeSchema,
  archetypeLabel: z.string(),
  activeModules: z.array(AnalyticsModuleIdSchema),
  frameworks: z.array(z.string()),
  serviceCountsByKind: z.record(z.string(), z.number().int()),
});
export type ProjectStackProfile = z.infer<typeof ProjectStackProfileSchema>;

export const DoraMetricsSchema = z.object({
  deployFrequencyPerDay: z.number(),
  changeFailureRatePct: z.number().nullable(),
  avgBuildSeconds: z.number().nullable(),
  mttrMinutes: z.number().nullable(),
});
export type DoraMetrics = z.infer<typeof DoraMetricsSchema>;

export const DeployMarkerSchema = z.object({
  sha: z.string().nullable(),
  status: z.string(),
  provider: z.string(),
});

export const DeploymentSeriesPointSchema = z.object({
  bucket: z.string(),
  label: z.string(),
  ready: z.number().int(),
  error: z.number().int(),
  building: z.number().int(),
});
export type DeploymentSeriesPoint = z.infer<typeof DeploymentSeriesPointSchema>;

export const TrafficSeriesPointSchema = z.object({
  bucket: z.string(),
  label: z.string(),
  pageviews: z.number(),
  visitors: z.number(),
  sessions: z.number(),
});
export type TrafficSeriesPoint = z.infer<typeof TrafficSeriesPointSchema>;

export const ErrorSeriesPointSchema = z.object({
  bucket: z.string(),
  label: z.string(),
  errors: z.number(),
  uptimePct: z.number().nullable(),
});
export type ErrorSeriesPoint = z.infer<typeof ErrorSeriesPointSchema>;

export const EmailSeriesPointSchema = z.object({
  bucket: z.string(),
  label: z.string(),
  delivered: z.number(),
  bounced: z.number(),
});
export type EmailSeriesPoint = z.infer<typeof EmailSeriesPointSchema>;

export const SpendProviderRowSchema = z.object({
  provider: ProviderIdSchema,
  amountCents: z.number().int(),
  currency: z.string(),
});
export type SpendProviderRow = z.infer<typeof SpendProviderRowSchema>;

export const HttpSeriesPointSchema = z.object({
  bucket: z.string(),
  label: z.string(),
  requests: z.number(),
  count2xx: z.number(),
  count4xx: z.number(),
  count5xx: z.number(),
  p50Ms: z.number().nullable(),
  p95Ms: z.number().nullable(),
  p99Ms: z.number().nullable(),
  deployMarkers: z.array(DeployMarkerSchema),
});
export type HttpSeriesPoint = z.infer<typeof HttpSeriesPointSchema>;

export const EndpointMetricRowSchema = z.object({
  serviceId: z.string(),
  serviceName: z.string(),
  provider: ProviderIdSchema,
  method: z.string(),
  routePattern: z.string(),
  repoFilePath: z.string().nullable(),
  requestCount: z.number().int(),
  count2xx: z.number().int(),
  count4xx: z.number().int(),
  count5xx: z.number().int(),
  errorRatePct: z.number(),
  p50Ms: z.number().nullable(),
  p95Ms: z.number().nullable(),
  p99Ms: z.number().nullable(),
  baselineP95Ms: z.number().nullable().optional(),
  p95DeltaPct: z.number().nullable().optional(),
  isRegressed: z.boolean().optional(),
  source: z.string(),
});
export type EndpointMetricRow = z.infer<typeof EndpointMetricRowSchema>;

export const HttpApiAnalyticsSchema = z.object({
  hasData: z.boolean(),
  sources: z.array(z.string()),
  totalRequests: z.number(),
  requestsPerMin: z.number().nullable(),
  errorRatePct: z.number().nullable(),
  count2xx: z.number(),
  count4xx: z.number(),
  count5xx: z.number(),
  p50Ms: z.number().nullable(),
  p95Ms: z.number().nullable(),
  p99Ms: z.number().nullable(),
  cacheHitRatioPct: z.number().nullable(),
  series: z.array(HttpSeriesPointSchema),
  endpoints: z.array(EndpointMetricRowSchema),
});
export type HttpApiAnalytics = z.infer<typeof HttpApiAnalyticsSchema>;

export const SyntheticProbeServiceRowSchema = z.object({
  serviceId: z.string(),
  serviceName: z.string(),
  provider: ProviderIdSchema,
  url: z.string(),
  ok: z.boolean(),
  statusCode: z.number().int().nullable(),
  ttfbMs: z.number().int().nullable(),
  sslDaysRemaining: z.number().int().nullable(),
  availabilityPct: z.number().nullable(),
  checkedAt: z.string(),
});
export type SyntheticProbeServiceRow = z.infer<typeof SyntheticProbeServiceRowSchema>;

export const ReliabilityHeatmapCellSchema = z.object({
  date: z.string(),
  label: z.string(),
  checks: z.number().int(),
  failures: z.number().int(),
  uptimePct: z.number().nullable(),
  incidents: z.number().int(),
});
export type ReliabilityHeatmapCell = z.infer<typeof ReliabilityHeatmapCellSchema>;

export const SyntheticAnalyticsSchema = z.object({
  hasData: z.boolean(),
  availabilityPct: z.number().nullable(),
  avgTtfbMs: z.number().nullable(),
  lowestSslDays: z.number().int().nullable(),
  probes: z.array(SyntheticProbeServiceRowSchema),
  heatmap: z.array(ReliabilityHeatmapCellSchema),
});
export type SyntheticAnalytics = z.infer<typeof SyntheticAnalyticsSchema>;

export const DatabaseServiceTelemetrySchema = z.object({
  serviceId: z.string(),
  serviceName: z.string(),
  provider: ProviderIdSchema,
  status: z.string(),
  statusCode: z.string().nullable(),
  statusReason: z.string().nullable(),
  computeHoursUsed: z.number().nullable(),
  computeHoursLimit: z.number().nullable(),
  storageBytes: z.number().nullable(),
  storageLimitBytes: z.number().nullable(),
  transferBytes: z.number().nullable(),
  transferLimitBytes: z.number().nullable(),
  activeConnections: z.number().nullable(),
  maxConnections: z.number().nullable(),
  cacheHitRatioPct: z.number().nullable(),
  cpuPct: z.number().nullable().optional(),
  memoryPct: z.number().nullable().optional(),
  deadlocks: z.number().nullable().optional(),
  seqScans: z.number().nullable().optional(),
  txidExhaustionPct: z.number().nullable().optional(),
  replicationLagBytes: z.number().nullable().optional(),
  advisorsCount: z.number().int().nullable().optional(),
  quotaPct: z.number().nullable(),
  projectedDaysToLimit: z.number().nullable(),
});
export type DatabaseServiceTelemetry = z.infer<typeof DatabaseServiceTelemetrySchema>;

export const DatabaseSeriesPointSchema = z.object({
  bucket: z.string(),
  label: z.string(),
  computeSeconds: z.number(),
  storageMb: z.number().nullable(),
  transferMb: z.number(),
  activeConnections: z.number().nullable(),
});
export type DatabaseSeriesPoint = z.infer<typeof DatabaseSeriesPointSchema>;

export const DatabaseAnalyticsSchema = z.object({
  hasData: z.boolean(),
  providers: z.array(ProviderIdSchema),
  services: z.array(DatabaseServiceTelemetrySchema),
  series: z.array(DatabaseSeriesPointSchema),
});
export type DatabaseAnalytics = z.infer<typeof DatabaseAnalyticsSchema>;

export const CacheCommandCountSchema = z.object({
  command: z.string(),
  count: z.number(),
});
export type CacheCommandCount = z.infer<typeof CacheCommandCountSchema>;

export const CacheSlowCommandSchema = z.object({
  command: z.string(),
  count: z.number(),
  maxMs: z.number(),
});
export type CacheSlowCommand = z.infer<typeof CacheSlowCommandSchema>;

export const CacheLuaScriptSchema = z.object({
  name: z.string(),
  count: z.number(),
  failures: z.number(),
  timeouts: z.number(),
  avgDurationMs: z.number(),
});
export type CacheLuaScript = z.infer<typeof CacheLuaScriptSchema>;

export const CacheServiceTelemetrySchema = z.object({
  serviceId: z.string(),
  serviceName: z.string(),
  provider: ProviderIdSchema,
  status: z.string(),
  statusCode: z.string().nullable(),
  statusReason: z.string().nullable(),
  hitRatioPct: z.number().nullable(),
  throughputOps: z.number().nullable(),
  opsPerSec: z.number().nullable().optional(),
  latencyP50Ms: z.number().nullable(),
  latencyP99Ms: z.number().nullable(),
  latencyMeanMs: z.number().nullable().optional(),
  latencyP90Ms: z.number().nullable().optional(),
  readLatencyP50Ms: z.number().nullable().optional(),
  readLatencyP99Ms: z.number().nullable().optional(),
  writeLatencyP50Ms: z.number().nullable().optional(),
  writeLatencyP99Ms: z.number().nullable().optional(),
  memoryBytes: z.number().nullable(),
  maxMemoryBytes: z.number().nullable(),
  monthlyRequests: z.number().nullable(),
  monthlyBudgetUsd: z.number().nullable(),
  monthlyBillingUsd: z.number().nullable(),
  readOps: z.number().nullable().optional(),
  writeOps: z.number().nullable().optional(),
  dailyCommands: z.number().nullable().optional(),
  dailyReadCommands: z.number().nullable().optional(),
  dailyWriteCommands: z.number().nullable().optional(),
  dailyBandwidthBytes: z.number().nullable().optional(),
  monthlyBandwidthBytes: z.number().nullable().optional(),
  monthlyScriptRequests: z.number().nullable().optional(),
  activeConnections: z.number().nullable().optional(),
  restConnections: z.number().nullable().optional(),
  keysTotal: z.number().nullable().optional(),
  maxCommandsPerSec: z.number().nullable().optional(),
  requestLimit: z.number().nullable().optional(),
  dailyBandwidthLimitBytes: z.number().nullable().optional(),
  resourceSize: z.string().nullable().optional(),
  replicas: z.number().int().nullable().optional(),
  tlsEnabled: z.boolean().nullable().optional(),
  evictionEnabled: z.boolean().nullable().optional(),
  topCommands: z.array(CacheCommandCountSchema).optional(),
  slowCommands: z.array(CacheSlowCommandSchema).optional(),
  luaScripts: z.array(CacheLuaScriptSchema).optional(),
});
export type CacheServiceTelemetry = z.infer<typeof CacheServiceTelemetrySchema>;

export const CacheSeriesPointSchema = z.object({
  bucket: z.string(),
  label: z.string(),
  throughput: z.number(),
  hits: z.number(),
  misses: z.number(),
  reads: z.number().optional(),
  writes: z.number().optional(),
  keysTotal: z.number().nullable().optional(),
  bandwidthBytes: z.number().nullable().optional(),
  restConnections: z.number().nullable().optional(),
  hitRatioPct: z.number().nullable(),
  latencyP50Ms: z.number().nullable(),
  latencyP99Ms: z.number().nullable(),
});
export type CacheSeriesPoint = z.infer<typeof CacheSeriesPointSchema>;

export const CacheAnalyticsSchema = z.object({
  hasData: z.boolean(),
  providers: z.array(ProviderIdSchema),
  services: z.array(CacheServiceTelemetrySchema),
  series: z.array(CacheSeriesPointSchema),
});
export type CacheAnalytics = z.infer<typeof CacheAnalyticsSchema>;

export const JobFunctionRowSchema = z.object({
  name: z.string(),
  provider: ProviderIdSchema,
  runs: z.number().int(),
  failed: z.number().int(),
  retried: z.number().int(),
  failureRatePct: z.number(),
  p95DurationMs: z.number().nullable(),
  appName: z.string().nullable().optional(),
  trigger: z.string().nullable().optional(),
  paused: z.boolean().optional(),
});
export type JobFunctionRow = z.infer<typeof JobFunctionRowSchema>;

export const JobsAccountUsageSchema = z.object({
  monthlyExecutions: z.number(),
  monthlyLimit: z.number().nullable(),
  seatsUsed: z.number().nullable(),
  seatLimit: z.number().nullable(),
});
export type JobsAccountUsage = z.infer<typeof JobsAccountUsageSchema>;

export const JobsSeriesPointSchema = z.object({
  bucket: z.string(),
  label: z.string(),
  completed: z.number().int(),
  failed: z.number().int(),
  retried: z.number().int(),
  queued: z.number().int().optional(),
});
export type JobsSeriesPoint = z.infer<typeof JobsSeriesPointSchema>;

export const JobsAnalyticsSchema = z.object({
  hasData: z.boolean(),
  providers: z.array(ProviderIdSchema),
  totalRuns: z.number().int(),
  failedRuns: z.number().int(),
  retriedRuns: z.number().int(),
  queuedRuns: z.number().int().optional(),
  runningRuns: z.number().int().optional(),
  runsPerMin: z.number().nullable().optional(),
  registeredFunctionsCount: z.number().int().optional(),
  accountUsage: JobsAccountUsageSchema.nullable().optional(),
  failureRatePct: z.number().nullable(),
  p95DurationMs: z.number().nullable(),
  functions: z.array(JobFunctionRowSchema),
  series: z.array(JobsSeriesPointSchema),
});
export type JobsAnalytics = z.infer<typeof JobsAnalyticsSchema>;

export const ComputeSeriesPointSchema = z.object({
  bucket: z.string(),
  label: z.string(),
  cpuPct: z.number().nullable(),
  memoryMb: z.number().nullable(),
  memoryPct: z.number().nullable().optional(),
  diskPct: z.number().nullable().optional(),
  networkTxKbps: z.number().nullable().optional(),
  deployMarkers: z.array(DeployMarkerSchema).optional(),
  hasSpike: z.boolean().optional(),
});
export type ComputeSeriesPoint = z.infer<typeof ComputeSeriesPointSchema>;

export const ComputeAnalyticsSchema = z.object({
  hasData: z.boolean(),
  avgCpuPct: z.number().nullable(),
  peakCpuPct: z.number().nullable(),
  avgMemoryMb: z.number().nullable(),
  peakMemoryMb: z.number().nullable(),
  avgMemoryPct: z.number().nullable().optional(),
  peakDiskPct: z.number().nullable().optional(),
  series: z.array(ComputeSeriesPointSchema),
});
export type ComputeAnalytics = z.infer<typeof ComputeAnalyticsSchema>;

export const TelemetryEngineStatusSchema = z.object({
  metricsOnline: z.boolean(),
  logsOnline: z.boolean(),
  planTier: PlanTierSchema,
  logRetentionDays: z.number().int(),
  metricRetentionDays: z.number().int(),
  pollIntervalMinutes: z.number().int(),
});
export type TelemetryEngineStatus = z.infer<typeof TelemetryEngineStatusSchema>;

export const ActiveSpikeSchema = z.object({
  id: z.string(),
  severity: z.enum(["critical", "warning"]),
  category: z.enum(["compute", "database", "cache", "http_route", "http_errors", "jobs", "synthetic"]),
  serviceId: z.string(),
  serviceName: z.string(),
  provider: ProviderIdSchema,
  projectId: z.string().nullable(),
  title: z.string(),
  summary: z.string(),
  metricBadge: z.string(),
  routePattern: z.string().nullable(),
  suspectedCommitSha: z.string().nullable(),
  detectedAt: z.string(),
});
export type ActiveSpike = z.infer<typeof ActiveSpikeSchema>;

export const ContainerTelemetryRowSchema = z.object({
  serviceId: z.string(),
  serviceName: z.string(),
  provider: ProviderIdSchema,
  kind: z.string(),
  region: z.string().nullable(),
  status: z.string(),
  statusReason: z.string().nullable(),
  cpuPct: z.number().nullable(),
  peakCpuPct: z.number().nullable(),
  memoryBytes: z.number().nullable(),
  memoryLimitBytes: z.number().nullable(),
  memoryPct: z.number().nullable(),
  diskPct: z.number().nullable(),
  networkRxBps: z.number().nullable(),
  networkTxBps: z.number().nullable(),
  load1m: z.number().nullable(),
  activeConnections: z.number().nullable(),
  maxConnections: z.number().nullable(),
  cpuSparkline: z.array(z.number()),
  memorySparkline: z.array(z.number()),
  activeSpikeCount: z.number().int(),
});
export type ContainerTelemetryRow = z.infer<typeof ContainerTelemetryRowSchema>;

export const ServiceMetricsSeriesPointSchema = z.object({
  bucket: z.string(),
  label: z.string(),
  cpuPct: z.number().nullable(),
  memoryMb: z.number().nullable(),
  memoryPct: z.number().nullable(),
  diskPct: z.number().nullable(),
  networkTxKbps: z.number().nullable(),
  activeConnections: z.number().nullable(),
  latencyP95Ms: z.number().nullable(),
  requests: z.number(),
  errors5xx: z.number(),
});
export type ServiceMetricsSeriesPoint = z.infer<typeof ServiceMetricsSeriesPointSchema>;

export const ServiceDomainMetricTileSchema = z.object({
  id: z.string(),
  label: z.string(),
  value: z.string(),
  sublabel: z.string().nullable().optional(),
  tone: z.enum(["default", "ok", "warn", "alert"]).optional(),
  sparkline: z.array(z.number()).optional(),
});
export type ServiceDomainMetricTile = z.infer<typeof ServiceDomainMetricTileSchema>;

export const ServiceDomainQuotaBarSchema = z.object({
  label: z.string(),
  usedLabel: z.string(),
  limitLabel: z.string().nullable(),
  pct: z.number().nullable(),
});
export type ServiceDomainQuotaBar = z.infer<typeof ServiceDomainQuotaBarSchema>;

export const ServiceDomainHighlightSchema = z.object({
  label: z.string(),
  value: z.string(),
  mono: z.boolean().optional(),
});
export type ServiceDomainHighlight = z.infer<typeof ServiceDomainHighlightSchema>;

export const ServiceDomainSummarySchema = z.object({
  category: z.enum([
    "dns",
    "repo",
    "frontend",
    "api",
    "database",
    "cache",
    "jobs",
    "observability",
    "compute",
  ]),
  headline: z.string(),
  tiles: z.array(ServiceDomainMetricTileSchema),
  quotas: z.array(ServiceDomainQuotaBarSchema).default([]),
  highlights: z.array(ServiceDomainHighlightSchema).default([]),
  emptyHint: z.string().nullable().optional(),
});
export type ServiceDomainSummary = z.infer<typeof ServiceDomainSummarySchema>;

export const ServiceMetricsDetailSchema = z.object({
  serviceId: z.string(),
  serviceName: z.string(),
  provider: ProviderIdSchema,
  kind: z.string(),
  range: AnalyticsRangeSchema,
  granularity: AnalyticsGranularitySchema.optional(),
  windowStart: z.string().optional(),
  windowEnd: z.string().optional(),
  generatedAt: z.string(),
  telemetryEngine: TelemetryEngineStatusSchema,
  latest: ContainerTelemetryRowSchema,
  series: z.array(ServiceMetricsSeriesPointSchema),
  endpoints: z.array(EndpointMetricRowSchema),
  spikes: z.array(ActiveSpikeSchema),
  domainSummary: ServiceDomainSummarySchema.optional(),
});
export type ServiceMetricsDetail = z.infer<typeof ServiceMetricsDetailSchema>;

export const RiskRadarItemSchema = z.object({
  id: z.string(),
  severity: z.enum(["critical", "warning", "info"]),
  category: z.enum(["quota", "api", "database", "cache", "jobs", "ssl", "deploy", "incident"]),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  serviceId: z.string().nullable(),
  serviceName: z.string().nullable(),
  title: z.string(),
  detail: z.string(),
  metricBadge: z.string().nullable(),
});
export type RiskRadarItem = z.infer<typeof RiskRadarItemSchema>;

export const ProjectAnalyticsRowSchema = z.object({
  projectId: z.string(),
  name: z.string(),
  slug: z.string(),
  environment: z.string(),
  repoFullName: z.string().nullable(),
  providers: z.array(ProviderIdSchema),
  archetypeLabel: z.string().optional(),
  totalServices: z.number().int(),
  onlineServices: z.number().int(),
  deploymentsCount: z.number().int(),
  deploySuccessRate: z.number().nullable(),
  latestDeploymentStatus: z.string().nullable(),
  latestDeploymentAt: z.string().nullable(),
  openIncidents: z.number().int(),
  pageviews: z.number().nullable(),
  errorEvents: z.number().nullable(),
  uptimePct: z.number().nullable(),
  spendCents: z.number().int().nullable(),
  requests: z.number().nullable().optional(),
  p95Ms: z.number().nullable().optional(),
  errorRatePct: z.number().nullable().optional(),
  quotaRiskPct: z.number().nullable().optional(),
});
export type ProjectAnalyticsRow = z.infer<typeof ProjectAnalyticsRowSchema>;

export const ProviderTelemetryNoticeSchema = z.object({
  provider: ProviderIdSchema,
  displayName: z.string(),
  message: z.string(),
  detectedAt: z.string().nullable(),
});
export type ProviderTelemetryNotice = z.infer<typeof ProviderTelemetryNoticeSchema>;

export const ActivityHeatmapCellSchema = z.object({
  /** 0 = Mon .. 6 = Sun */
  day: z.number().int().min(0).max(6),
  /** 0..23 UTC */
  hour: z.number().int().min(0).max(23),
  count: z.number().int(),
  level: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
});
export type ActivityHeatmapCell = z.infer<typeof ActivityHeatmapCellSchema>;

export const ActivityHeatmapSchema = z.object({
  cells: z.array(ActivityHeatmapCellSchema),
  busiestLabel: z.string().nullable(),
  totalEvents: z.number().int(),
  source: z.enum(["http", "probes", "deploys"]),
});
export type ActivityHeatmap = z.infer<typeof ActivityHeatmapSchema>;

export const DailyLatencyBarSchema = z.object({
  label: z.string(),
  p50Ms: z.number().nullable(),
  p95Ms: z.number().nullable(),
  isPeak: z.boolean(),
});
export type DailyLatencyBar = z.infer<typeof DailyLatencyBarSchema>;

export const AnalyticsDataCoverageSchema = z.object({
  earliestDataAt: z.string().nullable(),
  dataSpanHours: z.number(),
  recommendedRange: AnalyticsRangeSchema,
  recommendedGranularity: AnalyticsGranularitySchema,
  isAutoSelected: z.boolean().optional(),
});
export type AnalyticsDataCoverage = z.infer<typeof AnalyticsDataCoverageSchema>;

export const AnalyticsSummarySchema = z.object({
  scope: z.enum(["organization", "project"]),
  organizationId: z.string(),
  projectId: z.string().nullable(),
  range: AnalyticsRangeSchema,
  granularity: AnalyticsGranularitySchema.optional(),
  windowStart: z.string().optional(),
  windowEnd: z.string().optional(),
  dataCoverage: AnalyticsDataCoverageSchema.optional(),
  generatedAt: z.string(),
  stackProfile: ProjectStackProfileSchema,
  dora: DoraMetricsSchema,
  kpis: z.object({
    totalProjects: z.number().int(),
    totalDeployments: z.number().int(),
    deploySuccessRate: z.number().nullable(),
    avgBuildSeconds: z.number().nullable(),
    onlineServices: z.number().int(),
    totalServices: z.number().int(),
    openIncidents: z.number().int(),
    pageviews: z.number().nullable(),
    uniqueVisitors: z.number().nullable(),
    errorEvents: z.number().nullable(),
    unresolvedIssues: z.number().nullable(),
    uptimePct: z.number().nullable(),
    emailsDelivered: z.number().nullable(),
    emailBounceRate: z.number().nullable(),
    totalSpendCents: z.number().int().nullable(),
  }),
  connectedSignals: z.object({
    deployments: z.boolean(),
    traffic: z.array(ProviderIdSchema),
    errors: z.array(ProviderIdSchema),
    uptime: z.array(ProviderIdSchema),
    email: z.array(ProviderIdSchema),
    spend: z.array(ProviderIdSchema),
    http: z.array(z.string()),
    database: z.array(ProviderIdSchema),
    cache: z.array(ProviderIdSchema),
    jobs: z.array(ProviderIdSchema),
    compute: z.array(ProviderIdSchema),
  }),
  series: z.object({
    deployments: z.array(DeploymentSeriesPointSchema),
    traffic: z.array(TrafficSeriesPointSchema),
    errors: z.array(ErrorSeriesPointSchema),
    email: z.array(EmailSeriesPointSchema),
    spendByProvider: z.array(SpendProviderRowSchema),
  }),
  httpApi: HttpApiAnalyticsSchema,
  synthetic: SyntheticAnalyticsSchema,
  database: DatabaseAnalyticsSchema,
  cache: CacheAnalyticsSchema,
  jobs: JobsAnalyticsSchema,
  compute: ComputeAnalyticsSchema,
  telemetryEngine: TelemetryEngineStatusSchema,
  activeSpikes: z.array(ActiveSpikeSchema),
  containers: z.array(ContainerTelemetryRowSchema),
  providerNotices: z.array(ProviderTelemetryNoticeSchema),
  activityHeatmap: ActivityHeatmapSchema,
  dailyLatency: z.array(DailyLatencyBarSchema),
  riskRadar: z.array(RiskRadarItemSchema),
  projectBreakdown: z.array(ProjectAnalyticsRowSchema),
});
export type AnalyticsSummary = z.infer<typeof AnalyticsSummarySchema>;

export const OverviewPulseSchema = z.object({
  range: AnalyticsRangeSchema,
  kpis: AnalyticsSummarySchema.shape.kpis.pick({
    totalDeployments: true,
    deploySuccessRate: true,
    onlineServices: true,
    totalServices: true,
    openIncidents: true,
    uptimePct: true,
  }),
  series: z.object({ deployments: z.array(DeploymentSeriesPointSchema) }),
});
export type OverviewPulse = z.infer<typeof OverviewPulseSchema>;
