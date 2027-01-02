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

export const McpToolGroupSchema = z.enum(["topology", "metrics", "telemetry", "spend"]);
export type McpToolGroup = z.infer<typeof McpToolGroupSchema>;

export interface McpToolCatalogItem {
  name: string;
  action: string;
  group: McpToolGroup;
  description: string;
  requiredScopes: readonly McpScope[];
  requiresClickHouse: boolean;
}

export interface McpPromptCatalogItem {
  name: string;
  title: string;
  description: string;
}

export interface McpResourceCatalogItem {
  uri: string;
  title: string;
  description: string;
  mimeType: string;
  requiredScopes: readonly McpScope[];
}

export const MCP_TOOL_CATALOG: readonly McpToolCatalogItem[] = [
  {
    name: "stepfield_projects_list",
    action: "mcp.projects.list",
    group: "topology",
    description:
      "Lists active projects with slugs, repos, environments, online service totals, providers, and open incidents.",
    requiredScopes: ["releases:read"],
    requiresClickHouse: false,
  },
  {
    name: "stepfield_topology_get",
    action: "mcp.topology.get",
    group: "topology",
    description:
      "Returns mapped services, health codes/reasons, latest commits, and dependency edges for blast-radius tracing.",
    requiredScopes: ["releases:read"],
    requiresClickHouse: false,
  },
  {
    name: "stepfield_deployments_list",
    action: "mcp.deployments.list",
    group: "topology",
    description:
      "Lists recent synced deployments with commit-grouped release rollups and active per-service versions.",
    requiredScopes: ["releases:read"],
    requiresClickHouse: false,
  },
  {
    name: "stepfield_release_diff",
    action: "mcp.release.diff",
    group: "topology",
    description:
      "Compares a commit-grouped release against prior versions with pre/post route p95/5xx deltas and error clusters.",
    requiredScopes: ["releases:read", "logs:read"],
    requiresClickHouse: false,
  },
  {
    name: "stepfield_commit_changes",
    action: "mcp.commit.changes",
    group: "topology",
    description:
      "Inspects changed files, additions/deletions, PRs, and secret-redacted diff previews via read-only GitHub API.",
    requiredScopes: ["releases:read"],
    requiresClickHouse: false,
  },
  {
    name: "stepfield_incidents_list",
    action: "mcp.incidents.list",
    group: "topology",
    description:
      "Lists open, investigating, or resolved incidents with severity, service/project context, and suspected commits.",
    requiredScopes: ["releases:read"],
    requiresClickHouse: false,
  },
  {
    name: "stepfield_correlate_incident",
    action: "mcp.incident.correlate",
    group: "topology",
    description:
      "One-shot SRE evidence pack: incident, blast radius, alert rules, deploys, regressed routes, error clusters, and trace IDs.",
    requiredScopes: ["releases:read", "logs:read"],
    requiresClickHouse: false,
  },
  {
    name: "stepfield_release_trace",
    action: "mcp.release.trace",
    group: "topology",
    description:
      "Correlates open incidents with recent project-scoped deployments and root-cause commit SHAs.",
    requiredScopes: ["releases:read", "logs:read"],
    requiresClickHouse: false,
  },
  {
    name: "stepfield_analytics_get",
    action: "mcp.analytics.get",
    group: "topology",
    description:
      "Returns compact or full production analytics across deployments, HTTP APM, databases, cache, jobs, and uptime.",
    requiredScopes: ["releases:read"],
    requiresClickHouse: false,
  },
  {
    name: "stepfield_endpoints_apm",
    action: "mcp.endpoints.apm",
    group: "metrics",
    description:
      "Returns HTTP route latency (p50/p95/p99), request volume, 4xx/5xx counts, and 24h baseline regression flags.",
    requiredScopes: ["logs:read"],
    requiresClickHouse: true,
  },
  {
    name: "stepfield_metrics_query",
    action: "mcp.metrics.query",
    group: "metrics",
    description:
      "Queries VictoriaMetrics time-series across 17 allowlisted compute, HTTP, database, cache, job, and probe templates.",
    requiredScopes: ["releases:read"],
    requiresClickHouse: false,
  },
  {
    name: "stepfield_service_metrics",
    action: "mcp.service.metrics",
    group: "metrics",
    description:
      "Deep-dives a single service's telemetry, routes, spikes, and provider diagnostics (Upstash commands, Inngest functions).",
    requiredScopes: ["releases:read"],
    requiresClickHouse: false,
  },
  {
    name: "stepfield_resource_health",
    action: "mcp.resource.health",
    group: "metrics",
    description:
      "Summarizes DB/cache/job saturation, synthetic probes, TLS certificate expiry warnings, and configured alert rules.",
    requiredScopes: ["releases:read"],
    requiresClickHouse: false,
  },
  {
    name: "stepfield_edge_dns_health",
    action: "mcp.edge.health",
    group: "metrics",
    description:
      "Inspects Cloudflare DNS zones and edge HTTP 5xx/cache ratios to distinguish edge outages from origin regressions.",
    requiredScopes: ["releases:read"],
    requiresClickHouse: false,
  },
  {
    name: "stepfield_logs_tail",
    action: "mcp.logs.tail",
    group: "telemetry",
    description:
      "Queries secret-redacted runtime and build logs from ClickHouse first, with live read-only connector fallback.",
    requiredScopes: ["logs:read"],
    requiresClickHouse: false,
  },
  {
    name: "stepfield_trace_get",
    action: "mcp.trace.get",
    group: "telemetry",
    description:
      "Fetches a cross-service distributed trace waterfall by 32-hex traceId plus correlated redacted logs.",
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
    description:
      "Returns cross-provider spend snapshots, plan tiers, overages, and quota meters for the workspace or project.",
    requiredScopes: ["spend:read"],
    requiresClickHouse: false,
  },
] as const;

export const MCP_PROMPT_CATALOG: readonly McpPromptCatalogItem[] = [
  {
    name: "investigate_incident",
    title: "Investigate Production Incident",
    description:
      "Correlates open incidents, blast radius, releases, commit diffs, regressed routes, error clusters, and traces.",
  },
  {
    name: "audit_release_regression",
    title: "Audit Release Regression",
    description:
      "Audits a commit SHA or latest release for latency spikes, 5xx regressions, error clusters, and changed files.",
  },
  {
    name: "production_health_audit",
    title: "Production Health Audit",
    description:
      "Runs a full SRE review across services, incidents, APM, DB/cache/jobs saturation, probes, and TLS expiry.",
  },
  {
    name: "triage_slow_endpoints",
    title: "Triage Slow Endpoints",
    description:
      "Pinpoints slow HTTP routes and correlates traces, DB/cache metrics, and error logs.",
  },
  {
    name: "cost_and_quota_audit",
    title: "Infrastructure Cost & Quota Audit",
    description:
      "Reviews cross-provider spend snapshots, plan limits, overages, and resource saturation.",
  },
] as const;

export const MCP_RESOURCE_CATALOG: readonly McpResourceCatalogItem[] = [
  {
    uri: "stepfield://workspace/summary",
    title: "Workspace Production Summary",
    description: "Live JSON snapshot of projects, service health counts, open incidents, and recent deploys.",
    mimeType: "application/json",
    requiredScopes: ["releases:read"],
  },
  {
    uri: "stepfield://workspace/topology",
    title: "Workspace Service Topology & Edges",
    description: "Live JSON graph of mapped services and upstream/downstream dependency edges.",
    mimeType: "application/json",
    requiredScopes: ["releases:read"],
  },
  {
    uri: "stepfield://incidents/open",
    title: "Open Production Incidents",
    description: "Live JSON feed of currently open and investigating production incidents.",
    mimeType: "application/json",
    requiredScopes: ["releases:read"],
  },
] as const;

export const McpPromptItemSchema = z.object({
  name: z.string(),
  title: z.string(),
  description: z.string(),
});
export type McpPromptItem = z.infer<typeof McpPromptItemSchema>;

export const McpResourceItemSchema = z.object({
  uri: z.string(),
  title: z.string(),
  description: z.string(),
  mimeType: z.string(),
  requiredScopes: z.array(McpScopeSchema),
});
export type McpResourceItem = z.infer<typeof McpResourceItemSchema>;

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
  serverVersion: z.string().optional(),
  readOnlyMode: z.boolean(),
  plan: z.string(),
  canEditPolicies: z.boolean(),
  clickhouseConfigured: z.boolean(),
  policy: AgentPolicySchema.nullable(),
  scopes: z.array(McpScopeSummarySchema),
  tools: z.array(McpToolStatusSchema),
  prompts: z.array(McpPromptItemSchema).optional(),
  resources: z.array(McpResourceItemSchema).optional(),
  summary: z.object({
    totalTools: z.number().int(),
    availableTools: z.number().int(),
    restrictedTools: z.number().int(),
  }),
  recentActivity: z.array(McpActivityItemSchema),
});
export type McpOverviewResponse = z.infer<typeof McpOverviewResponseSchema>;
