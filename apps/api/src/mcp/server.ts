import {
  createMcpHandler,
  McpServer,
  type CallToolResult,
} from "@modelcontextprotocol/server";
import { recordAuditEvent } from "@stepfield/auth/hooks";
import { hasAllScopes, parseScopeClaim } from "@stepfield/auth/mcp";
import type { McpTokenClaims } from "@stepfield/auth/verify";
import { getConnector } from "@stepfield/connectors";
import { customTelemetryQuery, type ProviderId } from "@stepfield/contracts";
import { redactObject, redactSecrets } from "@stepfield/crypto";
import {
  agentPolicies,
  deployments,
  incidents,
  providerConnections,
  services,
  spendSnapshots,
} from "@stepfield/db/schema";
import { and, desc, eq, isNotNull, ne } from "@stepfield/db/operators";
import { z } from "zod";
import type { ApiServices } from "../context";
import { getFreshCredentials } from "../lib/credentials";
import { listProjectServices } from "../lib/project-services";
import { computeAnalyticsSummary } from "../routes/analytics";

interface AgentContext {
  organizationId: string;
  userId: string;
  clientId: string;
  scopes: Set<string>;
}

function jsonResult(data: unknown): CallToolResult {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(redactObject(data), null, 2),
      },
    ],
  };
}

function errorResult(message: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: message }],
  };
}

async function authorizeTool(
  api: ApiServices,
  ctx: AgentContext,
  toolName: string,
  requiredScopes: readonly string[],
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!hasAllScopes(Array.from(ctx.scopes), requiredScopes)) {
    return {
      ok: false,
      message: `Missing required MCP scope(s): ${requiredScopes.join(", ")}.`,
    };
  }

  const [policy] = await api.db
    .select()
    .from(agentPolicies)
    .where(
      and(
        eq(agentPolicies.organizationId, ctx.organizationId),
        eq(agentPolicies.isDefault, true),
      ),
    )
    .limit(1);

  if (policy) {
    if (!policy.allowReadTools) {
      return {
        ok: false,
        message: "Workspace agent policy currently disables read tools.",
      };
    }

    if (policy.allowedScopes.length > 0) {
      const policyScopes = new Set(policy.allowedScopes);
      const missingInPolicy = requiredScopes.filter((s) => !policyScopes.has(s));
      if (missingInPolicy.length > 0) {
        return {
          ok: false,
          message: `Workspace agent policy does not permit scope(s): ${missingInPolicy.join(", ")}.`,
        };
      }
    }
  }

  await recordAuditEvent(api.db, {
    organizationId: ctx.organizationId,
    actorUserId: ctx.userId,
    actorType: "agent",
    actorId: ctx.clientId,
    action: `mcp.${toolName}`,
    resourceType: "mcp_tool",
    resourceId: toolName,
    metadata: {
      scopes: Array.from(ctx.scopes),
    },
  });

  api.posthog.capture({
    distinctId: ctx.userId,
    event: "mcp_tool_invoked",
    organizationId: ctx.organizationId,
    properties: {
      tool_name: toolName,
      client_id: ctx.clientId,
      scope_count: ctx.scopes.size,
    },
  });

  return { ok: true };
}

function buildStepfieldMcpServer(api: ApiServices, ctx: AgentContext): McpServer {
  const server = new McpServer({
    name: "stepfield",
    version: "1.0.0",
  });

  server.registerTool(
    "stepfield_topology_get",
    {
      description:
        "Returns mapped production services, providers, URLs, regions, and health status for the workspace or a specific project.",
      inputSchema: z.object({
        projectId: z.string().optional(),
      }),
    },
    async ({ projectId }) => {
      const gate = await authorizeTool(api, ctx, "topology.get", ["releases:read"]);
      if (!gate.ok) return errorResult(gate.message);

      const svcRows = projectId
        ? await listProjectServices(api.db, ctx.organizationId, projectId)
        : await api.db
            .select()
            .from(services)
            .where(eq(services.organizationId, ctx.organizationId))
            .orderBy(desc(services.lastSeenAt));

      return jsonResult({
        organizationId: ctx.organizationId,
        projectId: projectId ?? null,
        serviceCount: svcRows.length,
        services: svcRows.map((s) => ({
          id: s.id,
          projectId: s.projectId,
          name: s.name,
          provider: s.provider,
          kind: s.kind,
          status: s.status,
          url: s.url,
          region: s.region,
          lastSeenAt: s.lastSeenAt.toISOString(),
        })),
      });
    },
  );

  server.registerTool(
    "stepfield_deployments_list",
    {
      description:
        "Lists recent synced production and preview deployments across connected providers.",
      inputSchema: z.object({
        projectId: z.string().optional(),
        limit: z.number().int().min(1).max(50).default(15),
      }),
    },
    async ({ projectId, limit }) => {
      const gate = await authorizeTool(api, ctx, "deployments.list", ["releases:read"]);
      if (!gate.ok) return errorResult(gate.message);

      const conditions = [
        eq(deployments.organizationId, ctx.organizationId),
        ne(deployments.origin, "legacy_unscoped"),
        isNotNull(deployments.projectId),
      ];
      if (projectId) conditions.push(eq(deployments.projectId, projectId));

      const rows = await api.db
        .select()
        .from(deployments)
        .where(and(...conditions))
        .orderBy(desc(deployments.startedAt))
        .limit(limit);

      return jsonResult({
        deployments: rows.map((d) => ({
          id: d.id,
          projectId: d.projectId,
          provider: d.provider,
          origin: d.origin,
          externalDeploymentId: d.externalDeploymentId,
          environment: d.environment,
          status: d.status,
          commitSha: d.commitSha,
          commitMessage: d.commitMessage,
          branch: d.branch,
          url: d.url,
          startedAt: d.startedAt.toISOString(),
        })),
      });
    },
  );

  server.registerTool(
    "stepfield_analytics_get",
    {
      description:
        "Returns unified production analytics (deployments, service health, traffic, errors, uptime, email, spend) across all projects or scoped to a single projectId.",
      inputSchema: z.object({
        range: z.enum(["24h", "7d", "30d"]).default("7d"),
        projectId: z.string().optional(),
      }),
    },
    async ({ range, projectId }) => {
      const gate = await authorizeTool(api, ctx, "analytics.get", ["releases:read"]);
      if (!gate.ok) return errorResult(gate.message);

      const summary = await computeAnalyticsSummary(
        api,
        ctx.organizationId,
        range,
        projectId ?? null,
      );
      return jsonResult(summary);
    },
  );

  server.registerTool(
    "stepfield_logs_tail",
    {
      description:
        "Streams recent redacted runtime and build logs from active read-only connectors. Secrets are scrubbed automatically.",
      inputSchema: z.object({
        deploymentId: z.string().optional(),
        limit: z.number().int().min(1).max(100).default(40),
      }),
    },
    async ({ deploymentId, limit }) => {
      const gate = await authorizeTool(api, ctx, "logs.tail", ["logs:read"]);
      if (!gate.ok) return errorResult(gate.message);

      const conns = await api.db
        .select()
        .from(providerConnections)
        .where(
          and(
            eq(providerConnections.organizationId, ctx.organizationId),
            eq(providerConnections.status, "active"),
          ),
        );

      const entries: Array<Record<string, unknown>> = [];
      for (const conn of conns) {
        const connector = getConnector(conn.provider as ProviderId);
        if (!connector) continue;
        try {
          const creds = await getFreshCredentials(api, conn);
          const batch = await connector.tailLogs(creds, { deploymentId, limit });
          for (const item of batch) {
            entries.push({
              timestamp: item.timestamp,
              level: item.level,
              provider: conn.provider,
              serviceName: item.serviceName,
              deploymentId: item.deploymentId,
              message: redactSecrets(item.message),
            });
          }
        } catch {
          // Omit unreadable connection without leaking internals
        }
      }

      return jsonResult({ logs: entries.slice(0, limit) });
    },
  );

  server.registerTool(
    "stepfield_release_trace",
    {
      description:
        "Correlates open incidents with the most recent deployments and root-cause commit SHAs.",
      inputSchema: z.object({
        incidentId: z.string().optional(),
      }),
    },
    async ({ incidentId }) => {
      const gate = await authorizeTool(api, ctx, "release.trace", [
        "releases:read",
        "logs:read",
      ]);
      if (!gate.ok) return errorResult(gate.message);

      const [openIncidents, recentDeps] = await Promise.all([
        api.db
          .select()
          .from(incidents)
          .where(
            incidentId
              ? and(
                  eq(incidents.organizationId, ctx.organizationId),
                  eq(incidents.id, incidentId),
                )
              : and(
                  eq(incidents.organizationId, ctx.organizationId),
                  ne(incidents.status, "resolved"),
                ),
          )
          .orderBy(desc(incidents.detectedAt))
          .limit(10),
        api.db
          .select()
          .from(deployments)
          .where(eq(deployments.organizationId, ctx.organizationId))
          .orderBy(desc(deployments.startedAt))
          .limit(10),
      ]);

      return jsonResult({
        openIncidents: openIncidents.map((i) => ({
          id: i.id,
          severity: i.severity,
          status: i.status,
          title: i.title,
          summary: i.summary,
          rootCauseCommitSha: i.rootCauseCommitSha,
          deploymentId: i.deploymentId,
          detectedAt: i.detectedAt.toISOString(),
        })),
        recentDeployments: recentDeps.map((d) => ({
          id: d.id,
          provider: d.provider,
          status: d.status,
          commitSha: d.commitSha,
          commitMessage: d.commitMessage,
          startedAt: d.startedAt.toISOString(),
        })),
      });
    },
  );

  server.registerTool(
    "stepfield_spend_summary",
    {
      description: "Returns cross-provider spend snapshots recorded for the workspace.",
      inputSchema: z.object({}),
    },
    async () => {
      const gate = await authorizeTool(api, ctx, "spend.summary", ["spend:read"]);
      if (!gate.ok) return errorResult(gate.message);

      const rows = await api.db
        .select()
        .from(spendSnapshots)
        .where(eq(spendSnapshots.organizationId, ctx.organizationId))
        .orderBy(desc(spendSnapshots.periodStart))
        .limit(50);

      const totalCents = rows.reduce((sum, r) => sum + r.amountCents, 0);
      return jsonResult({
        totalCents,
        snapshots: rows.map((r) => ({
          provider: r.provider,
          currency: r.currency,
          amountCents: r.amountCents,
          periodStart: r.periodStart.toISOString(),
          periodEnd: r.periodEnd.toISOString(),
        })),
      });
    },
  );

  server.registerTool(
    "stepfield_trace_get",
    {
      description:
        "Fetches a full cross-service distributed trace waterfall by 32-hex traceId plus correlated redacted runtime logs.",
      inputSchema: z.object({
        traceId: z.string().regex(/^[0-9a-f]{32}$/i),
        projectId: z.string().optional(),
        hours: z.number().int().min(1).max(720).default(168),
      }),
    },
    async ({ traceId, projectId, hours }) => {
      const gate = await authorizeTool(api, ctx, "trace.get", ["logs:read"]);
      if (!gate.ok) return errorResult(gate.message);
      if (!api.telemetry.clickhouse.isConfigured()) {
        return errorResult("ClickHouse telemetry store is not configured.");
      }
      const result = await api.telemetry.clickhouse.queryTraceWaterfall({
        orgId: ctx.organizationId,
        projectId: projectId ?? null,
        traceId: traceId.toLowerCase(),
        since: new Date(Date.now() - hours * 3_600_000),
      });
      return jsonResult(result);
    },
  );

  server.registerTool(
    "stepfield_traces_search",
    {
      description:
        "Searches distributed trace spans filtered by route, commit SHA, minimum duration, error status, or service.",
      inputSchema: z.object({
        projectId: z.string().optional(),
        serviceId: z.string().optional(),
        route: z.string().max(256).optional(),
        commitSha: z.string().max(64).optional(),
        minDurationMs: z.number().min(0).optional(),
        errorOnly: z.boolean().optional(),
        hours: z.number().int().min(1).max(168).default(24),
        limit: z.number().int().min(1).max(50).default(25),
      }),
    },
    async (args) => {
      const gate = await authorizeTool(api, ctx, "traces.search", ["logs:read"]);
      if (!gate.ok) return errorResult(gate.message);
      if (!api.telemetry.clickhouse.isConfigured()) {
        return errorResult("ClickHouse telemetry store is not configured.");
      }
      const spans = await api.telemetry.clickhouse.querySpans({
        orgId: ctx.organizationId,
        projectId: args.projectId ?? null,
        serviceId: args.serviceId ?? null,
        since: new Date(Date.now() - args.hours * 3_600_000),
        route: args.route,
        commitSha: args.commitSha,
        minDuration: args.minDurationMs,
        errorOnly: args.errorOnly,
        limit: args.limit,
      });
      return jsonResult({ spanCount: spans.length, spans });
    },
  );

  server.registerTool(
    "stepfield_logs_clusters",
    {
      description:
        "Groups repetitive error and warning logs by normalized fingerprint with occurrence counts, affected services, and sample traceId.",
      inputSchema: z.object({
        projectId: z.string().optional(),
        serviceId: z.string().optional(),
        level: z.enum(["error", "warn"]).optional(),
        hours: z.number().int().min(1).max(168).default(24),
        limit: z.number().int().min(1).max(30).default(15),
      }),
    },
    async (args) => {
      const gate = await authorizeTool(api, ctx, "logs.clusters", ["logs:read"]);
      if (!gate.ok) return errorResult(gate.message);
      if (!api.telemetry.clickhouse.isConfigured()) {
        return errorResult("ClickHouse telemetry store is not configured.");
      }
      const clusters = await api.telemetry.clickhouse.queryErrorClusters({
        orgId: ctx.organizationId,
        projectId: args.projectId ?? null,
        serviceId: args.serviceId ?? null,
        since: new Date(Date.now() - args.hours * 3_600_000),
        level: args.level ?? null,
        limit: args.limit,
      });
      return jsonResult({ clusterCount: clusters.length, clusters });
    },
  );

  server.registerTool(
    "stepfield_telemetry_search",
    {
      description:
        "Safe, parameterized custom query search across logs, traces, and HTTP routes with structured field/attribute filters, groupBy, and aggregations (count, error_count, avg, max, p50, p95, p99, uniq_traces).",
      inputSchema: customTelemetryQuery.extend({
        projectId: z.string().optional(),
      }),
    },
    async ({ projectId, ...query }) => {
      const gate = await authorizeTool(api, ctx, "telemetry.search", ["logs:read"]);
      if (!gate.ok) return errorResult(gate.message);
      if (!api.telemetry.clickhouse.isConfigured()) {
        return errorResult("ClickHouse telemetry store is not configured.");
      }
      const result = await api.telemetry.clickhouse.customSearch({
        orgId: ctx.organizationId,
        projectId: projectId ?? null,
        query,
      });
      return jsonResult(result);
    },
  );

  return server;
}

export async function handleProtectedMcpRequest(
  api: ApiServices,
  request: Request,
  claims: McpTokenClaims,
): Promise<Response> {
  const orgId = typeof claims.org_id === "string" ? claims.org_id.trim() : "";
  const userId = typeof claims.sub === "string" ? claims.sub.trim() : "";
  if (!orgId || !userId) {
    return new Response(
      JSON.stringify({
        jsonrpc: "2.0",
        error: {
          code: -32001,
          message:
            "MCP token is missing required org_id or sub claim. Re-authorize in Stepfield Console.",
        },
        id: null,
      }),
      { status: 403, headers: { "Content-Type": "application/json" } },
    );
  }

  const ctx: AgentContext = {
    organizationId: orgId,
    userId,
    clientId: typeof claims.azp === "string" ? claims.azp : "mcp-client",
    scopes: parseScopeClaim(claims.scope),
  };

  const handler = createMcpHandler(() => buildStepfieldMcpServer(api, ctx));
  try {
    return await handler.fetch(request);
  } finally {
    await handler.close();
  }
}
