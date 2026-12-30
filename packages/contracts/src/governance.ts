import { z } from "zod";

export const AgentPolicySchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  name: z.string(),
  isDefault: z.boolean(),
  allowReadTools: z.boolean(),
  allowedScopes: z.array(z.string()),
  rules: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AgentPolicy = z.infer<typeof AgentPolicySchema>;

export const UpdateAgentPolicySchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  allowReadTools: z.boolean().optional(),
  allowedScopes: z.array(z.string().trim().min(1)).optional(),
  rules: z.record(z.string(), z.unknown()).optional(),
});
export type UpdateAgentPolicyInput = z.infer<typeof UpdateAgentPolicySchema>;

export const AuditCategorySchema = z.enum([
  "projects",
  "board",
  "connections",
  "incidents",
  "billing",
  "mcp",
  "security",
]);
export type AuditCategory = z.infer<typeof AuditCategorySchema>;

export const AuditEventSchema = z.object({
  id: z.string(),
  organizationId: z.string().nullable(),
  actorUserId: z.string().nullable(),
  actorType: z.enum(["user", "agent", "api_key", "system"]),
  actorId: z.string().nullable(),
  action: z.string(),
  resourceType: z.string(),
  resourceId: z.string().nullable(),
  requestId: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
  // Enriched human-readable fields returned by /api/v1/audit-events
  title: z.string().optional(),
  summary: z.string().optional(),
  category: AuditCategorySchema.optional(),
  actorLabel: z.string().optional(),
  actorEmail: z.string().nullable().optional(),
  resourceLabel: z.string().optional(),
});
export type AuditEvent = z.infer<typeof AuditEventSchema>;
