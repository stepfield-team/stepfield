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

export const MCP_SCOPES = ["releases:read", "logs:read", "spend:read"] as const;
export const McpScopeSchema = z.enum(MCP_SCOPES);
export type McpScope = z.infer<typeof McpScopeSchema>;

export const McpToolGroupSchema = z.enum(["topology", "telemetry", "spend"]);
export type McpToolGroup = z.infer<typeof McpToolGroupSchema>;

export interface McpToolCatalogItem {
  name: string;
  action: string;
  group: McpToolGroup;
  description: string;
  requiredScopes: readonly McpScope[];
  requiresClickHouse: boolean;
}

export const MCP_TOOL_CATALOG: readonly McpToolCatalogItem[] = [
  {
    name: "stepfield_topology_get",
    action: "mcp.topology.get",
    group: "topology",
    description:
      "Returns mapped services, providers, URLs, regions, and health status for the workspace or a project.",
    requiredScopes: ["releases:read"],
    requiresClickHouse: false,
  },
  {
    name: "stepfield_deployments_list",
    action: "mcp.deployments.list",
    group: "topology",
    description:
      "Lists recent synced production and preview deployments across connected providers.",
    requiredScopes: ["releases:read"],
    requiresClickHouse: false,
  },
  {
    name: "stepfield_analytics_get",
    action: "mcp.analytics.get",
    group: "topology",
    description:
      "Returns unified production analytics across deployments, traffic, errors, uptime, email, and spend.",
    requiredScopes: ["releases:read"],
    requiresClickHouse: false,
  },
  {
    name: "stepfield_release_trace",
    action: "mcp.release.trace",
    group: "topology",
    description:
      "Correlates open incidents with recent deployments and root-cause commit SHAs.",
    requiredScopes: ["releases:read", "logs:read"],
    requiresClickHouse: false,
  },
  {
    name: "stepfield_logs_tail",
    action: "mcp.logs.tail",
    group: "telemetry",
    description:
      "Streams recent redacted runtime and build logs from active read-only connectors.",
    requiredScopes: ["logs:read"],
    requiresClickHouse: false,
  },
  {
    name: "stepfield_trace_get",
    action: "mcp.trace.get",
    group: "telemetry",
    description:
      "Fetches a cross-service distributed trace waterfall by traceId plus correlated redacted logs.",
    requiredScopes: ["logs:read"],
    requiresClickHouse: true,
  },
  {
    name: "stepfield_traces_search",
    action: "mcp.traces.search",
    group: "telemetry",
    description:
      "Searches distributed trace spans by route, commit SHA, duration, error status, or service.",
    requiredScopes: ["logs:read"],
    requiresClickHouse: true,
  },
  {
    name: "stepfield_logs_clusters",
    action: "mcp.logs.clusters",
    group: "telemetry",
    description:
      "Groups repetitive error and warning logs by normalized fingerprint with sample trace IDs.",
    requiredScopes: ["logs:read"],
    requiresClickHouse: true,
  },
  {
    name: "stepfield_telemetry_search",
    action: "mcp.telemetry.search",
    group: "telemetry",
    description:
      "Runs safe parameterized search queries across logs, traces, and HTTP routes with aggregations.",
    requiredScopes: ["logs:read"],
    requiresClickHouse: true,
  },
  {
    name: "stepfield_spend_summary",
    action: "mcp.spend.summary",
    group: "spend",
    description: "Returns cross-provider spend snapshots recorded for the workspace.",
    requiredScopes: ["spend:read"],
    requiresClickHouse: false,
  },
] as const;

export const McpToolStatusSchema = z.object({
  name: z.string(),
  action: z.string(),
  group: McpToolGroupSchema,
  description: z.string(),
  requiredScopes: z.array(McpScopeSchema),
  requiresClickHouse: z.boolean(),
  available: z.boolean(),
  status: z.enum(["available", "paused", "scope_disabled", "telemetry_unavailable"]),
  blockedReason: z.string().nullable(),
  missingScopes: z.array(McpScopeSchema),
});
export type McpToolStatus = z.infer<typeof McpToolStatusSchema>;

export const McpScopeSummarySchema = z.object({
  scope: McpScopeSchema,
  label: z.string(),
  description: z.string(),
  toolCount: z.number().int(),
  enabled: z.boolean(),
});
export type McpScopeSummary = z.infer<typeof McpScopeSummarySchema>;

export const McpActivityItemSchema = z.object({
  id: z.string(),
  action: z.string(),
  toolName: z.string(),
  clientId: z.string(),
  scopes: z.array(z.string()),
  createdAt: z.string(),
});
export type McpActivityItem = z.infer<typeof McpActivityItemSchema>;

export const McpOverviewResponseSchema = z.object({
  endpoint: z.string(),
  transport: z.string(),
  authMethod: z.string(),
  readOnlyMode: z.boolean(),
  plan: z.string(),
  canEditPolicies: z.boolean(),
  clickhouseConfigured: z.boolean(),
  policy: AgentPolicySchema.nullable(),
  scopes: z.array(McpScopeSummarySchema),
  tools: z.array(McpToolStatusSchema),
  summary: z.object({
    totalTools: z.number().int(),
    availableTools: z.number().int(),
    restrictedTools: z.number().int(),
  }),
  recentActivity: z.array(McpActivityItemSchema),
});
export type McpOverviewResponse = z.infer<typeof McpOverviewResponseSchema>;
