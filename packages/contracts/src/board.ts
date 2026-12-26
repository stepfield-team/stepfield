import { z } from "zod";
import { ProviderIdSchema } from "./connections";
import { ServiceKindSchema, ServiceStatusSchema } from "./operations";

export const ServiceEdgeKindSchema = z.enum([
  "deploys",
  "connects",
  "dns_route",
  "observes",
]);
export type ServiceEdgeKind = z.infer<typeof ServiceEdgeKindSchema>;

export const BoardNodeSchema = z.object({
  id: z.string(),
  label: z.string(),
  provider: ProviderIdSchema,
  kind: ServiceKindSchema,
  status: ServiceStatusSchema,
  url: z.string().nullable(),
  region: z.string().nullable(),
  latestCommitSha: z.string().nullable(),
  latestDeploymentStatus: z.string().nullable(),
  latestDeploymentAt: z.string().nullable(),
  positionX: z.number().nullable(),
  positionY: z.number().nullable(),
  attachedLabel: z.string().nullable(),
  framework: z.string().nullable().optional(),
  frameworkLabel: z.string().nullable().optional(),
  rootDirectory: z.string().nullable().optional(),
  repoFullName: z.string().nullable().optional(),
  branch: z.string().nullable().optional(),
  mappedAppId: z.string().nullable().optional(),
  statusReason: z.string().nullable().optional(),
  statusCode: z.string().nullable().optional(),
  config: z.record(z.string(), z.unknown()),
  accountLabel: z.string().nullable(),
});
export type BoardNode = z.infer<typeof BoardNodeSchema>;

export const DetectedInfraNeedKindSchema = z.enum([
  "database",
  "cache",
  "queue",
  "worker",
  "observability",
  "dns",
]);
export type DetectedInfraNeedKind = z.infer<typeof DetectedInfraNeedKindSchema>;

export const DetectedInfraNeedSchema = z.object({
  id: z.string(),
  kind: DetectedInfraNeedKindSchema,
  label: z.string(),
  suggestedProviders: z.array(ProviderIdSchema),
  evidence: z.array(z.string()),
  detectedIn: z.array(z.string()),
  satisfied: z.boolean(),
  matchedServiceIds: z.array(z.string()),
  matchedServiceName: z.string().nullable().optional(),
  matchedProvider: ProviderIdSchema.nullable().optional(),
});
export type DetectedInfraNeed = z.infer<typeof DetectedInfraNeedSchema>;

export const DetectedAppKindSchema = z.enum([
  "frontend",
  "fullstack",
  "api",
  "worker",
]);
export type DetectedAppKind = z.infer<typeof DetectedAppKindSchema>;

export const DetectedRepoAppSchema = z.object({
  id: z.string(),
  repoFullName: z.string(),
  branch: z.string(),
  name: z.string(),
  packageName: z.string().nullable(),
  rootDirectory: z.string(),
  framework: z.string(),
  frameworkLabel: z.string(),
  frameworkVersion: z.string().nullable(),
  kind: DetectedAppKindSchema,
  isInternal: z.boolean(),
  packageManager: z.enum(["pnpm", "yarn", "bun", "npm", "python", "go", "rust", "docker"]),
  dockerfile: z.string().nullable(),
  signals: z.array(z.string()),
  mappedServiceId: z.string().nullable().optional(),
  mappedServiceName: z.string().nullable().optional(),
  mappedProvider: ProviderIdSchema.nullable().optional(),
});
export type DetectedRepoAppItem = z.infer<typeof DetectedRepoAppSchema>;

export const DetectedRepoSummarySchema = z.object({
  repoFullName: z.string(),
  defaultBranch: z.string(),
  isMonorepo: z.boolean(),
  workspaceTool: z
    .enum(["turborepo", "pnpm-workspaces", "npm-workspaces", "yarn-workspaces", "nx"])
    .nullable(),
  packageManager: z.enum(["pnpm", "yarn", "bun", "npm", "python", "go", "rust", "docker"]),
});
export type DetectedRepoSummary = z.infer<typeof DetectedRepoSummarySchema>;

export const ProjectDetectedAppsResponseSchema = z.object({
  projectId: z.string(),
  repositories: z.array(DetectedRepoSummarySchema),
  apps: z.array(DetectedRepoAppSchema),
  internalPackages: z.array(DetectedRepoAppSchema),
  infraNeeds: z.array(DetectedInfraNeedSchema).default([]),
  warnings: z.array(z.string()),
  enrichedCount: z.number().optional(),
  scannedAt: z.string(),
});
export type ProjectDetectedAppsResponse = z.infer<
  typeof ProjectDetectedAppsResponseSchema
>;

export const BoardEdgeSchema = z.object({
  id: z.string(),
  source: z.string(),
  target: z.string(),
  edgeKind: ServiceEdgeKindSchema,
  label: z.string().optional(),
});
export type BoardEdge = z.infer<typeof BoardEdgeSchema>;

export const BoardConnectedProviderSchema = z.object({
  provider: ProviderIdSchema,
  connected: z.boolean(),
  connectionId: z.string().nullable(),
  displayName: z.string().nullable(),
});
export type BoardConnectedProvider = z.infer<typeof BoardConnectedProviderSchema>;

export const ProjectBoardResponseSchema = z.object({
  projectId: z.string(),
  nodes: z.array(BoardNodeSchema),
  edges: z.array(BoardEdgeSchema),
  connectedProviders: z.array(BoardConnectedProviderSchema),
  generatedAt: z.string(),
});
export type ProjectBoardResponse = z.infer<typeof ProjectBoardResponseSchema>;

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
  edgeKind: ServiceEdgeKindSchema.default("connects"),
});
export type CreateServiceEdgeInput = z.infer<typeof CreateServiceEdgeSchema>;

export const LinkBoardServicesSchema = z.object({
  serviceIds: z.array(z.string().min(1)).min(1).max(50),
});
export type LinkBoardServicesInput = z.infer<typeof LinkBoardServicesSchema>;

export const UpdateServiceMappingSchema = z.object({
  appId: z.string().min(1).nullable(),
});
export type UpdateServiceMappingInput = z.infer<typeof UpdateServiceMappingSchema>;
