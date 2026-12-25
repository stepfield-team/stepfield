import { z } from "zod";
import { ProviderIdSchema } from "./connections";
import { ServiceKindSchema, ServiceStatusSchema } from "./operations";

export const CORE_DEPLOY_PROVIDERS = [
  "neon",
  "supabase",
  "upstash",
  "render",
  "railway",
  "vercel",
  "cloudflare_dns",
] as const;

export const CoreDeployProviderSchema = z.enum(CORE_DEPLOY_PROVIDERS);
export type CoreDeployProvider = z.infer<typeof CoreDeployProviderSchema>;

export const ProvisionStateSchema = z.enum([
  "linked",
  "draft",
  "provisioning",
  "live",
  "failed",
]);
export type ProvisionState = z.infer<typeof ProvisionStateSchema>;

export const ServiceEdgeKindSchema = z.enum([
  "deploys",
  "env_wire",
  "dns_route",
  "observes",
]);
export type ServiceEdgeKind = z.infer<typeof ServiceEdgeKindSchema>;

export const EnvMappingSchema = z.object({
  targetKey: z.string().trim().min(1).max(120),
  sourceOutput: z.string().trim().min(1).max(120),
});
export type EnvMapping = z.infer<typeof EnvMappingSchema>;

export const BoardNodeSchema = z.object({
  id: z.string(),
  label: z.string(),
  provider: ProviderIdSchema,
  kind: ServiceKindSchema,
  status: ServiceStatusSchema,
  provisionState: ProvisionStateSchema,
  managedByStepfield: z.boolean(),
  url: z.string().nullable(),
  region: z.string().nullable(),
  latestCommitSha: z.string().nullable(),
  latestDeploymentStatus: z.string().nullable(),
  latestDeploymentAt: z.string().nullable(),
  positionX: z.number().nullable(),
  positionY: z.number().nullable(),
  attachedLabel: z.string().nullable(),
  envVarCount: z.number().int(),
  config: z.record(z.string(), z.unknown()),
  accountLabel: z.string().nullable(),
});
export type BoardNode = z.infer<typeof BoardNodeSchema>;

export const BoardEdgeSchema = z.object({
  id: z.string(),
  source: z.string(),
  target: z.string(),
  edgeKind: ServiceEdgeKindSchema,
  label: z.string().optional(),
  envMappings: z.array(EnvMappingSchema).default([]),
});
export type BoardEdge = z.infer<typeof BoardEdgeSchema>;

export const DeployProviderCapabilitySchema = z.object({
  provider: ProviderIdSchema,
  connected: z.boolean(),
  connectionId: z.string().nullable(),
  displayName: z.string().nullable(),
  hasDeployProfile: z.boolean(),
  canProvision: z.boolean(),
  canDeploy: z.boolean(),
  canSyncEnv: z.boolean(),
  canReadEnv: z.boolean().default(false),
  canDestroy: z.boolean().default(false),
});
export type DeployProviderCapability = z.infer<typeof DeployProviderCapabilitySchema>;

export const StackDeployStepSchema = z.object({
  id: z.string(),
  runId: z.string(),
  serviceId: z.string(),
  serviceName: z.string().optional(),
  provider: ProviderIdSchema,
  stage: z.number().int(),
  stepOrder: z.number().int(),
  action: z.enum(["provision", "sync_env", "deploy", "dns_record"]),
  status: z.enum(["pending", "running", "succeeded", "failed", "skipped"]),
  summary: z.string().nullable(),
  externalResourceId: z.string().nullable(),
  externalDeploymentId: z.string().nullable(),
  startedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
});
export type StackDeployStep = z.infer<typeof StackDeployStepSchema>;

export const StackDeployRunSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  projectId: z.string(),
  triggeredByUserId: z.string().nullable(),
  triggerSource: z.enum(["console_human", "mcp_approved"]),
  status: z.enum(["queued", "running", "succeeded", "partial", "failed"]),
  errorMessage: z.string().nullable(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  steps: z.array(StackDeployStepSchema),
});
export type StackDeployRun = z.infer<typeof StackDeployRunSchema>;

export const ProjectBoardResponseSchema = z.object({
  projectId: z.string(),
  nodes: z.array(BoardNodeSchema),
  edges: z.array(BoardEdgeSchema),
  activeRun: StackDeployRunSchema.nullable(),
  capabilities: z.array(DeployProviderCapabilitySchema),
  pendingDeployCount: z.number().int(),
  generatedAt: z.string(),
});
export type ProjectBoardResponse = z.infer<typeof ProjectBoardResponseSchema>;

export const InitialServiceEnvVarSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[A-Z_][A-Z0-9_]*$/, "Use uppercase letters, digits, and underscores."),
  value: z.string().max(4096),
  isSecret: z.boolean().default(true),
});
export type InitialServiceEnvVar = z.infer<typeof InitialServiceEnvVarSchema>;

export const CreateDraftServiceSchema = z.object({
  provider: CoreDeployProviderSchema,
  name: z.string().trim().min(2).max(80),
  kind: ServiceKindSchema,
  region: z.string().trim().max(64).optional().nullable(),
  positionX: z.number().optional(),
  positionY: z.number().optional(),
  config: z
    .object({
      repoFullName: z.string().trim().max(160).optional(),
      rootDirectory: z.string().trim().max(160).optional(),
      installCommand: z.string().trim().max(240).optional(),
      buildCommand: z.string().trim().max(240).optional(),
      startCommand: z.string().trim().max(240).optional(),
      outputDirectory: z.string().trim().max(160).optional(),
      framework: z.string().trim().max(64).optional(),
      branch: z.string().trim().max(80).optional(),
      dockerImage: z.string().trim().max(240).optional(),
      customDomain: z.string().trim().max(160).optional(),
      zoneId: z.string().trim().max(120).optional(),
      recordType: z.enum(["CNAME", "A", "TXT"]).optional(),
      targetServiceId: z.string().trim().max(120).optional(),
      proxied: z.boolean().optional(),
      attachedLabel: z.string().trim().max(120).optional(),
    })
    .default({}),
  envVars: z.array(InitialServiceEnvVarSchema).max(100).default([]),
  wireFromServiceIds: z.array(z.string()).default([]),
  deployImmediately: z.boolean().default(false),
});
export type CreateDraftServiceInput = z.infer<typeof CreateDraftServiceSchema>;

export const DetectedRepoAppItemSchema = z.object({
  id: z.string(),
  repoFullName: z.string(),
  branch: z.string(),
  name: z.string(),
  packageName: z.string().nullable(),
  rootDirectory: z.string(),
  framework: z.string(),
  frameworkLabel: z.string(),
  vercelFramework: z.string().nullable(),
  kind: z.enum(["frontend", "api", "worker"]),
  isInternal: z.boolean(),
  suggestedRoute: z.string().nullable(),
  recommendedProviders: z.array(z.enum(["vercel", "render", "railway"])),
  packageManager: z.enum(["pnpm", "yarn", "bun", "npm", "python", "go", "rust", "docker"]),
  installCommand: z.string().nullable(),
  buildCommand: z.string().nullable(),
  startCommand: z.string().nullable(),
  outputDirectory: z.string().nullable(),
  envHints: z.array(z.string()),
  signals: z.array(z.string()),
});
export type DetectedRepoAppItem = z.infer<typeof DetectedRepoAppItemSchema>;

export const ProjectDetectedAppsResponseSchema = z.object({
  projectId: z.string(),
  repositories: z.array(
    z.object({
      repoFullName: z.string(),
      defaultBranch: z.string(),
      isMonorepo: z.boolean(),
      workspaceTool: z
        .enum(["turborepo", "pnpm-workspaces", "npm-workspaces", "yarn-workspaces", "nx"])
        .nullable(),
      packageManager: z.enum(["pnpm", "yarn", "bun", "npm", "python", "go", "rust", "docker"]),
      rootEnvHints: z.array(z.string()),
    }),
  ),
  apps: z.array(DetectedRepoAppItemSchema),
  internalPackages: z.array(DetectedRepoAppItemSchema),
  warnings: z.array(z.string()).default([]),
});
export type ProjectDetectedAppsResponse = z.infer<typeof ProjectDetectedAppsResponseSchema>;

export const SaveBoardLayoutSchema = z.object({
  positions: z
    .array(
      z.object({
        serviceId: z.string().min(1),
        x: z.number(),
        y: z.number(),
      }),
    )
    .min(1)
    .max(200),
});
export type SaveBoardLayoutInput = z.infer<typeof SaveBoardLayoutSchema>;

export const CreateServiceEdgeSchema = z.object({
  sourceServiceId: z.string().min(1),
  targetServiceId: z.string().min(1),
  edgeKind: ServiceEdgeKindSchema.default("env_wire"),
  envMappings: z.array(EnvMappingSchema).default([]),
});
export type CreateServiceEdgeInput = z.infer<typeof CreateServiceEdgeSchema>;

export const ServiceEnvVarItemSchema = z.object({
  id: z.string(),
  serviceId: z.string(),
  key: z.string(),
  sourceType: z.enum(["literal", "service_output"]),
  sourceServiceId: z.string().nullable(),
  sourceServiceName: z.string().nullable().optional(),
  sourceOutputKey: z.string().nullable(),
  isSecret: z.boolean(),
  hasValue: z.boolean(),
  preview: z.string().nullable(),
  value: z.string().nullable().optional(),
  source: z.enum(["synced", "provider", "stepfield"]).default("stepfield"),
  readOnly: z.boolean().optional(),
  targets: z.array(z.string()).optional(),
  lastSyncedAt: z.string().nullable(),
});
export type ServiceEnvVarItem = z.infer<typeof ServiceEnvVarItemSchema>;

export const UpsertServiceEnvVarSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[A-Z0-9_]+$/, "Use uppercase letters, digits, and underscores."),
  sourceType: z.enum(["literal", "service_output"]).default("literal"),
  value: z.string().max(4096).optional(),
  sourceServiceId: z.string().optional().nullable(),
  sourceOutputKey: z.string().trim().max(120).optional().nullable(),
  isSecret: z.boolean().default(true),
  syncToProvider: z.boolean().default(true),
});
export type UpsertServiceEnvVarInput = z.infer<typeof UpsertServiceEnvVarSchema>;

export const DeployPlanStageSchema = z.object({
  stage: z.number().int(),
  label: z.string(),
  steps: z.array(
    z.object({
      serviceId: z.string(),
      serviceName: z.string(),
      provider: ProviderIdSchema,
      kind: ServiceKindSchema,
      action: z.enum(["provision", "sync_env", "deploy", "dns_record"]),
      wiredEnvKeys: z.array(z.string()),
      accountLabel: z.string().nullable(),
      ready: z.boolean(),
      blocker: z.string().nullable(),
      needsDeployUpgrade: z.boolean(),
    }),
  ),
});

export const DeployPlanResponseSchema = z.object({
  projectId: z.string(),
  canExecute: z.boolean(),
  blockers: z.array(
    z.object({
      provider: ProviderIdSchema,
      serviceId: z.string(),
      serviceName: z.string(),
      code: z.enum(["not_connected", "deploy_profile_required", "invalid_config"]),
      message: z.string(),
      connectionId: z.string().nullable(),
    }),
  ),
  stages: z.array(DeployPlanStageSchema),
});
export type DeployPlanResponse = z.infer<typeof DeployPlanResponseSchema>;

export const BlueprintPresetSchema = z.object({
  preset: z.enum(["fullstack_nextjs_api", "nextjs_postgres", "api_postgres_redis"]),
  frontendProvider: z.enum(["vercel", "railway", "render"]).optional(),
  backendProvider: z.enum(["render", "railway"]).optional(),
  databaseProvider: z.enum(["neon", "supabase", "railway", "render"]).optional(),
  cacheProvider: z.enum(["upstash", "railway", "render"]).optional(),
  includeRedis: z.boolean().default(false),
  includeDns: z.boolean().default(false),
  customDomain: z.string().trim().max(160).optional(),
});
export type BlueprintPresetInput = z.infer<typeof BlueprintPresetSchema>;
