import { z } from "zod";
import { ProviderIdSchema } from "./connections";

export const EnvironmentSchema = z.enum(["production", "staging", "preview", "development"]);
export const ProjectStatusSchema = z.enum(["active", "archived"]);

export const ProjectRepositorySchema = z.object({
  repoFullName: z
    .string()
    .trim()
    .min(3, "Select a GitHub repository.")
    .max(160)
    .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, "Use owner/repo format."),
  defaultBranch: z.string().trim().min(1).max(80).default("main"),
});
export type ProjectRepository = z.infer<typeof ProjectRepositorySchema>;

export const PollIntervalSecondsSchema = z.union([
  z.literal(30),
  z.literal(60),
  z.literal(120),
  z.literal(300),
  z.literal(600),
]);
export type PollIntervalSeconds = z.infer<typeof PollIntervalSecondsSchema>;

export const DEFAULT_ALERT_THRESHOLDS = {
  // Compute & container caps (Grafana / Google SRE defaults)
  cpuWarnPct: 80,
  cpuCritPct: 90,
  memoryWarnPct: 85,
  memoryCritPct: 92,
  diskWarnPct: 85,
  diskCritPct: 92,
  // Database caps & integrity
  dbConnectionsWarnPct: 80,
  dbConnectionsCritPct: 90,
  dbStorageWarnPct: 80,
  dbStorageCritPct: 90,
  dbMemoryWarnPct: 85,
  dbCacheHitFloorPct: 88,
  dbReplicationLagWarnMb: 50,
  dbTxidWarnPct: 70,
  // Cache (Redis / Upstash) caps
  cacheMemoryWarnPct: 85,
  cacheMemoryCritPct: 92,
  cacheHitFloorPct: 60,
  cacheLatencyP99WarnMs: 50,
  // HTTP, Edge & TLS
  http5xxRateWarnPct: 5,
  http5xxRateCritPct: 15,
  httpLatencyP95WarnMs: 1500,
  httpLatencyP95CritMs: 2500,
  syntheticTtfbWarnMs: 1500,
  sslExpiryWarnDays: 14,
  sslExpiryCritDays: 3,
  // Durable jobs & queues
  jobsFailRateWarnPct: 10,
  jobsFailRateCritPct: 25,
  jobsQueuedWarnCount: 100,
} as const;

export const AlertThresholdsSchema = z.object({
  cpuWarnPct: z.number().min(10).max(99).default(DEFAULT_ALERT_THRESHOLDS.cpuWarnPct),
  cpuCritPct: z.number().min(15).max(100).default(DEFAULT_ALERT_THRESHOLDS.cpuCritPct),
  memoryWarnPct: z.number().min(10).max(99).default(DEFAULT_ALERT_THRESHOLDS.memoryWarnPct),
  memoryCritPct: z.number().min(15).max(100).default(DEFAULT_ALERT_THRESHOLDS.memoryCritPct),
  diskWarnPct: z.number().min(10).max(99).default(DEFAULT_ALERT_THRESHOLDS.diskWarnPct),
  diskCritPct: z.number().min(15).max(100).default(DEFAULT_ALERT_THRESHOLDS.diskCritPct),
  dbConnectionsWarnPct: z.number().min(10).max(99).default(DEFAULT_ALERT_THRESHOLDS.dbConnectionsWarnPct),
  dbConnectionsCritPct: z.number().min(15).max(100).default(DEFAULT_ALERT_THRESHOLDS.dbConnectionsCritPct),
  dbStorageWarnPct: z.number().min(10).max(99).default(DEFAULT_ALERT_THRESHOLDS.dbStorageWarnPct),
  dbStorageCritPct: z.number().min(15).max(100).default(DEFAULT_ALERT_THRESHOLDS.dbStorageCritPct),
  dbMemoryWarnPct: z.number().min(10).max(99).default(DEFAULT_ALERT_THRESHOLDS.dbMemoryWarnPct),
  dbCacheHitFloorPct: z.number().min(10).max(99).default(DEFAULT_ALERT_THRESHOLDS.dbCacheHitFloorPct),
  dbReplicationLagWarnMb: z.number().min(1).max(10_000).default(DEFAULT_ALERT_THRESHOLDS.dbReplicationLagWarnMb),
  dbTxidWarnPct: z.number().min(20).max(95).default(DEFAULT_ALERT_THRESHOLDS.dbTxidWarnPct),
  cacheMemoryWarnPct: z.number().min(10).max(99).default(DEFAULT_ALERT_THRESHOLDS.cacheMemoryWarnPct),
  cacheMemoryCritPct: z.number().min(15).max(100).default(DEFAULT_ALERT_THRESHOLDS.cacheMemoryCritPct),
  cacheHitFloorPct: z.number().min(5).max(99).default(DEFAULT_ALERT_THRESHOLDS.cacheHitFloorPct),
  cacheLatencyP99WarnMs: z.number().min(5).max(10_000).default(DEFAULT_ALERT_THRESHOLDS.cacheLatencyP99WarnMs),
  http5xxRateWarnPct: z.number().min(0.1).max(100).default(DEFAULT_ALERT_THRESHOLDS.http5xxRateWarnPct),
  http5xxRateCritPct: z.number().min(0.5).max(100).default(DEFAULT_ALERT_THRESHOLDS.http5xxRateCritPct),
  httpLatencyP95WarnMs: z.number().min(50).max(60_000).default(DEFAULT_ALERT_THRESHOLDS.httpLatencyP95WarnMs),
  httpLatencyP95CritMs: z.number().min(100).max(120_000).default(DEFAULT_ALERT_THRESHOLDS.httpLatencyP95CritMs),
  syntheticTtfbWarnMs: z.number().min(100).max(30_000).default(DEFAULT_ALERT_THRESHOLDS.syntheticTtfbWarnMs),
  sslExpiryWarnDays: z.number().int().min(2).max(90).default(DEFAULT_ALERT_THRESHOLDS.sslExpiryWarnDays),
  sslExpiryCritDays: z.number().int().min(1).max(30).default(DEFAULT_ALERT_THRESHOLDS.sslExpiryCritDays),
  jobsFailRateWarnPct: z.number().min(1).max(100).default(DEFAULT_ALERT_THRESHOLDS.jobsFailRateWarnPct),
  jobsFailRateCritPct: z.number().min(2).max(100).default(DEFAULT_ALERT_THRESHOLDS.jobsFailRateCritPct),
  jobsQueuedWarnCount: z.number().int().min(1).max(100_000).default(DEFAULT_ALERT_THRESHOLDS.jobsQueuedWarnCount),
});
export type AlertThresholds = z.infer<typeof AlertThresholdsSchema>;

export function resolveAlertThresholds(
  partial?: Partial<AlertThresholds> | null,
): AlertThresholds {
  const parsed = AlertThresholdsSchema.partial().safeParse(partial ?? {});
  const overrides = parsed.success ? parsed.data : {};
  const merged = { ...DEFAULT_ALERT_THRESHOLDS, ...overrides };
  return {
    ...merged,
    cpuCritPct: Math.max(merged.cpuCritPct, merged.cpuWarnPct),
    memoryCritPct: Math.max(merged.memoryCritPct, merged.memoryWarnPct),
    diskCritPct: Math.max(merged.diskCritPct, merged.diskWarnPct),
    dbConnectionsCritPct: Math.max(merged.dbConnectionsCritPct, merged.dbConnectionsWarnPct),
    dbStorageCritPct: Math.max(merged.dbStorageCritPct, merged.dbStorageWarnPct),
    cacheMemoryCritPct: Math.max(merged.cacheMemoryCritPct, merged.cacheMemoryWarnPct),
    http5xxRateCritPct: Math.max(merged.http5xxRateCritPct, merged.http5xxRateWarnPct),
    httpLatencyP95CritMs: Math.max(merged.httpLatencyP95CritMs, merged.httpLatencyP95WarnMs),
    sslExpiryCritDays: Math.min(merged.sslExpiryCritDays, merged.sslExpiryWarnDays),
    jobsFailRateCritPct: Math.max(merged.jobsFailRateCritPct, merged.jobsFailRateWarnPct),
  };
}

export const ProjectSettingsSchema = z.object({
  pollIntervalSeconds: PollIntervalSecondsSchema.default(30),
  backfillDays: z.number().int().min(1).max(30).default(14),
  notifyOnDeployFailure: z.boolean().default(true),
  notifyOnSpikes: z.boolean().default(true),
  defaultNotificationEmail: z.string().trim().email().max(160).nullable().optional(),
  alertThresholds: AlertThresholdsSchema.partial().optional(),
});
export type ProjectSettings = z.infer<typeof ProjectSettingsSchema>;

export const ProjectBackfillStatusSchema = z.object({
  state: z.enum(["idle", "running", "complete", "failed"]),
  days: z.number().int().min(1).max(30),
  startedAt: z.string(),
  finishedAt: z.string().nullable().optional(),
  servicesBackfilled: z.number().int().optional(),
  pointsWritten: z.number().int().optional(),
});
export type ProjectBackfillStatus = z.infer<typeof ProjectBackfillStatusSchema>;

export const ProjectSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  name: z.string(),
  slug: z.string(),
  environment: z.string(),
  description: z.string().nullable(),
  repoFullName: z.string().nullable(),
  defaultBranch: z.string().nullable(),
  repositories: z.array(ProjectRepositorySchema).default([]),
  settings: ProjectSettingsSchema.optional(),
  backfillStatus: ProjectBackfillStatusSchema.nullable().optional(),
  status: ProjectStatusSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  counts: z
    .object({
      services: z.number().int(),
      onlineServices: z.number().int().optional(),
      deployments: z.number().int(),
      openIncidents: z.number().int(),
    })
    .optional(),
  providers: z.array(ProviderIdSchema).optional(),
  latestDeploymentStatus: z.string().nullable().optional(),
  latestDeploymentAt: z.string().nullable().optional(),
});
export type Project = z.infer<typeof ProjectSchema>;

const CreateProjectBaseSchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers, and hyphens.")
    .min(2)
    .max(64),
  environment: EnvironmentSchema.default("production"),
  description: z.string().trim().max(240).optional().nullable(),
  repoFullName: z
    .string()
    .trim()
    .min(3, "Select a GitHub repository.")
    .max(160)
    .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, "Use owner/repo format.")
    .optional(),
  defaultBranch: z.string().trim().min(1).max(80).optional().nullable(),
  repositories: z.array(ProjectRepositorySchema).min(1).max(10).optional(),
  backfillDays: z.number().int().min(1).max(30).optional(),
});

export const CreateProjectSchema = CreateProjectBaseSchema.refine(
  (data) => Boolean(data.repositories?.length || data.repoFullName),
  {
    message: "Select at least one GitHub repository.",
    path: ["repositories"],
  },
);
export type CreateProjectInput = z.infer<typeof CreateProjectSchema>;

export const UpdateProjectSchema = CreateProjectBaseSchema.partial().extend({
  repoFullName: z
    .string()
    .trim()
    .max(160)
    .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, "Use owner/repo format.")
    .optional()
    .nullable()
    .or(z.literal("")),
  repositories: z.array(ProjectRepositorySchema).max(10).optional(),
  settings: ProjectSettingsSchema.partial().optional(),
  status: ProjectStatusSchema.optional(),
});
export type UpdateProjectInput = z.infer<typeof UpdateProjectSchema>;

export const UpdateServiceSchema = z.object({
  projectId: z.string().nullable(),
});
export type UpdateServiceInput = z.infer<typeof UpdateServiceSchema>;

export const ServiceKindSchema = z.enum([
  "frontend",
  "fullstack",
  "proxy",
  "api",
  "worker",
  "db_proxy",
  "database",
  "cache",
  "queue",
  "dns",
  "repo",
  "observability",
]);

export const ServiceStatusSchema = z.enum(["healthy", "degraded", "down", "unknown"]);

export const ServiceSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  projectId: z.string().nullable(),
  providerConnectionId: z.string().nullable(),
  provider: ProviderIdSchema,
  externalId: z.string(),
  name: z.string(),
  kind: ServiceKindSchema,
  url: z.string().nullable(),
  region: z.string().nullable(),
  status: ServiceStatusSchema,
  positionX: z.number().nullable().optional(),
  positionY: z.number().nullable().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  metadata: z.record(z.string(), z.unknown()),
  lastSeenAt: z.string(),
  sharedProjectNames: z.array(z.string()).optional(),
});
export type Service = z.infer<typeof ServiceSchema>;

export const DeploymentOriginSchema = z.enum([
  "github_repo",
  "provider_sync",
  "legacy_unscoped",
]);
export type DeploymentOrigin = z.infer<typeof DeploymentOriginSchema>;

export const DeploymentStatusSchema = z.enum([
  "queued",
  "building",
  "ready",
  "error",
  "canceled",
  "rolled_back",
]);

export const DeploymentSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  projectId: z.string().nullable(),
  serviceId: z.string().nullable(),
  provider: ProviderIdSchema,
  externalDeploymentId: z.string(),
  origin: DeploymentOriginSchema.optional(),
  commitSha: z.string().nullable(),
  commitMessage: z.string().nullable(),
  branch: z.string().nullable(),
  environment: z.string(),
  status: DeploymentStatusSchema,
  url: z.string().nullable(),
  preview: z.boolean(),
  durationMs: z.number().int().nullable().optional(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
});
export type Deployment = z.infer<typeof DeploymentSchema>;

export const ReleaseScopeSchema = z.enum([
  "fullstack",
  "frontend",
  "backend",
  "multi_service",
  "repo_only",
  "manual",
]);
export type ReleaseScope = z.infer<typeof ReleaseScopeSchema>;

export const ReleaseServiceStateSchema = z.object({
  serviceId: z.string(),
  serviceName: z.string(),
  serviceKind: ServiceKindSchema,
  provider: ProviderIdSchema,
  status: DeploymentStatusSchema,
  role: z.enum(["deployed", "unchanged"]),
  deploymentId: z.string().nullable(),
  commitSha: z.string().nullable(),
  shortSha: z.string().nullable(),
  durationMs: z.number().int().nullable(),
  url: z.string().nullable(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});
export type ReleaseServiceState = z.infer<typeof ReleaseServiceStateSchema>;

export const ActiveServiceVersionSchema = z.object({
  serviceId: z.string(),
  serviceName: z.string(),
  serviceKind: ServiceKindSchema,
  provider: ProviderIdSchema,
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  commitSha: z.string().nullable(),
  shortSha: z.string().nullable(),
  branch: z.string().nullable(),
  status: DeploymentStatusSchema,
  url: z.string().nullable(),
  startedAt: z.string(),
});
export type ActiveServiceVersion = z.infer<typeof ActiveServiceVersionSchema>;

export const ReleaseGroupSchema = z.object({
  groupKey: z.string(),
  commitSha: z.string().nullable(),
  shortSha: z.string().nullable(),
  commitMessage: z.string().nullable(),
  branch: z.string().nullable(),
  environment: z.string(),
  projectId: z.string().nullable(),
  projectName: z.string().nullable(),
  scope: ReleaseScopeSchema,
  status: DeploymentStatusSchema,
  isPartial: z.boolean(),
  deployedCount: z.number().int(),
  totalComputeCount: z.number().int(),
  failedCount: z.number().int(),
  buildingCount: z.number().int(),
  totalDurationMs: z.number().int().nullable(),
  hasGithubEvent: z.boolean(),
  githubUrl: z.string().nullable(),
  isLatestCommit: z.boolean().optional(),
  unmatchedReason: z.enum(["awaiting", "superseded", "no_host_build"]).nullable().optional(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  services: z.array(ReleaseServiceStateSchema),
});
export type ReleaseGroup = z.infer<typeof ReleaseGroupSchema>;

export const ReleaseGroupsResponseSchema = z.object({
  items: z.array(ReleaseGroupSchema),
  activeVersions: z.array(ActiveServiceVersionSchema),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
  total: z.number().int().min(0),
  totalPages: z.number().int().min(1),
  countsByStatus: z.object({
    all: z.number().int(),
    ready: z.number().int(),
    building: z.number().int(),
    error: z.number().int(),
  }),
});
export type ReleaseGroupsResponse = z.infer<typeof ReleaseGroupsResponseSchema>;

export const IncidentSeveritySchema = z.enum(["critical", "warning", "info"]);
export const IncidentStatusSchema = z.enum(["open", "investigating", "resolved"]);

export const IncidentSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  projectId: z.string().nullable(),
  serviceId: z.string().nullable(),
  deploymentId: z.string().nullable(),
  severity: IncidentSeveritySchema,
  status: IncidentStatusSchema,
  title: z.string(),
  summary: z.string(),
  rootCauseCommitSha: z.string().nullable(),
  source: z.string(),
  metadata: z.record(z.string(), z.unknown()),
  detectedAt: z.string(),
  resolvedAt: z.string().nullable(),
});
export type Incident = z.infer<typeof IncidentSchema>;

export const UpdateIncidentSchema = z.object({
  status: IncidentStatusSchema,
  summary: z.string().trim().min(1).max(2000).optional(),
  rootCauseCommitSha: z.string().trim().min(7).max(64).nullable().optional(),
});

export const SpendSnapshotSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  projectId: z.string().nullable().optional(),
  providerConnectionId: z.string().nullable(),
  provider: ProviderIdSchema,
  periodStart: z.string(),
  periodEnd: z.string(),
  currency: z.string(),
  amountCents: z.number().int(),
  breakdown: z.record(z.string(), z.unknown()),
  recordedAt: z.string(),
});
export type SpendSnapshot = z.infer<typeof SpendSnapshotSchema>;

export const TopologyNodeSchema = z.object({
  id: z.string(),
  label: z.string(),
  provider: ProviderIdSchema,
  kind: ServiceKindSchema,
  status: ServiceStatusSchema,
  url: z.string().nullable(),
  region: z.string().nullable(),
  latestCommitSha: z.string().nullable(),
});

export const TopologyEdgeSchema = z.object({
  id: z.string(),
  source: z.string(),
  target: z.string(),
  label: z.string().optional(),
});

export const TopologyResponseSchema = z.object({
  nodes: z.array(TopologyNodeSchema),
  edges: z.array(TopologyEdgeSchema),
  generatedAt: z.string(),
});
export type TopologyResponse = z.infer<typeof TopologyResponseSchema>;

export const OverviewSummarySchema = z.object({
  organizationId: z.string(),
  counts: z.object({
    projects: z.number().int(),
    connections: z.number().int(),
    services: z.number().int(),
    openIncidents: z.number().int(),
    deployments24h: z.number().int(),
  }),
  recentDeployments: z.array(DeploymentSchema),
  openIncidents: z.array(IncidentSchema),
});
export type OverviewSummary = z.infer<typeof OverviewSummarySchema>;

export const LogEntrySchema = z.object({
  id: z.string(),
  timestamp: z.string(),
  level: z.enum(["info", "warn", "error"]),
  provider: z.string(),
  serviceId: z.string().nullable().optional(),
  serviceName: z.string(),
  deploymentId: z.string().nullable(),
  routePattern: z.string().nullable().optional(),
  method: z.string().nullable().optional(),
  statusCode: z.number().int().nullable().optional(),
  durationMs: z.number().nullable().optional(),
  message: z.string(),
});
export type LogEntry = z.infer<typeof LogEntrySchema>;

export const PaginationMetaSchema = z.object({
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
  total: z.number().int().min(0),
  totalPages: z.number().int().min(1),
});
export type PaginationMeta = z.infer<typeof PaginationMetaSchema>;

export const StreamEventSchema = z.object({
  type: z.enum([
    "connected",
    "heartbeat",
    "deployment.updated",
    "incident.updated",
    "connection.synced",
    "connection.updated",
    "audit.recorded",
    "topology.updated",
    "analytics.synced",
    "billing.updated",
    "chat.updated",
  ]),
  organizationId: z.string(),
  timestamp: z.string(),
  payload: z.record(z.string(), z.unknown()).default({}),
});
export type StreamEvent = z.infer<typeof StreamEventSchema>;
