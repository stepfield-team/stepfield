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
