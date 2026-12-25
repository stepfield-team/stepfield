import { randomUUID } from "node:crypto";
import {
  createMcpHandler,
  McpServer,
  type CallToolResult,
} from "@modelcontextprotocol/server";
import { recordAuditEvent } from "@stepfield/auth/hooks";
import { hasAllScopes, parseScopeClaim } from "@stepfield/auth/mcp";
import type { McpTokenClaims } from "@stepfield/auth/verify";
import { getConnector } from "@stepfield/connectors";
import type { ProviderId } from "@stepfield/contracts";
import { redactObject, redactSecrets } from "@stepfield/crypto";
import {
  agentPolicies,
  approvalRequests,
  deployments,
  incidents,
  providerConnections,
  services,
  spendSnapshots,
} from "@stepfield/db/schema";
import { and, desc, eq, isNotNull, ne, or } from "@stepfield/db/operators";
import { z } from "zod";
import type { ApiServices } from "../context";
import { makeStreamEvent } from "../events";
import { getFreshCredentials } from "../lib/credentials";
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
  isMutationProposal: boolean,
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
    if (!isMutationProposal && !policy.allowReadTools) {
      return {
        ok: false,
        message: "Workspace agent policy currently disables read tools.",
      };
    }

    if (policy.allowedScopes.length > 0) {
      const policyScopes = new Set(policy.allowedScopes);
      const missingInPolicy = requiredScopes.filter((s) => !policyScopes.has(s));
      // Propose scopes are always checked explicitly so workspaces opt-in via policy
      if (missingInPolicy.length > 0 && !isMutationProposal) {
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
      isMutationProposal,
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
        "Returns connected services, providers, health statuses, and deployment state for the workspace or a specific project.",
      inputSchema: z.object({
        projectId: z.string().optional(),
      }),
    },
    async ({ projectId }) => {
      const gate = await authorizeTool(
        api,
        ctx,
        "topology.get",
        ["releases:read"],
        false,
      );
      if (!gate.ok) return errorResult(gate.message);

      const svcRows = await api.db
        .select()
        .from(services)
        .where(
          projectId
            ? and(
                eq(services.organizationId, ctx.organizationId),
                eq(services.projectId, projectId),
              )
            : eq(services.organizationId, ctx.organizationId),
        )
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
          provisionState: s.provisionState,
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
        "Lists recent project-repo and Stepfield-triggered deployments across connected providers.",
      inputSchema: z.object({
        projectId: z.string().optional(),
        limit: z.number().int().min(1).max(50).default(15),
      }),
    },
    async ({ projectId, limit }) => {
      const gate = await authorizeTool(
        api,
        ctx,
        "deployments.list",
        ["releases:read"],
        false,
      );
      if (!gate.ok) return errorResult(gate.message);

      const conditions = [
        eq(deployments.organizationId, ctx.organizationId),
        ne(deployments.origin, "legacy_unscoped"),
        or(isNotNull(deployments.projectId), eq(deployments.origin, "stepfield")),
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
        "Returns unified analytics (deployments, service health, traffic, errors, uptime, email, spend) combined across all projects or scoped to a single projectId.",
      inputSchema: z.object({
        range: z.enum(["24h", "7d", "30d"]).default("7d"),
        projectId: z.string().optional(),
      }),
    },
    async ({ range, projectId }) => {
      const gate = await authorizeTool(
        api,
        ctx,
        "analytics.get",
        ["releases:read"],
        false,
      );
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
        "Streams recent redacted runtime/build logs from active connectors. Secrets are scrubbed automatically.",
      inputSchema: z.object({
        deploymentId: z.string().optional(),
        limit: z.number().int().min(1).max(100).default(40),
      }),
    },
    async ({ deploymentId, limit }) => {
      const gate = await authorizeTool(api, ctx, "logs.tail", ["logs:read"], false);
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
      const gate = await authorizeTool(
        api,
        ctx,
        "release.trace",
        ["releases:read", "logs:read"],
        false,
      );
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
      const gate = await authorizeTool(
        api,
        ctx,
        "spend.summary",
        ["spend:read"],
        false,
      );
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
    "stepfield_approvals_list",
    {
      description: "Lists pending and recent human-in-the-loop approval requests.",
      inputSchema: z.object({
        status: z
          .enum(["pending", "approved", "rejected", "expired", "executed"])
          .optional(),
      }),
    },
    async ({ status }) => {
      const gate = await authorizeTool(
        api,
        ctx,
        "approvals.list",
        ["approvals:read"],
        false,
      );
      if (!gate.ok) return errorResult(gate.message);

      const rows = await api.db
        .select()
        .from(approvalRequests)
        .where(
          status
            ? and(
                eq(approvalRequests.organizationId, ctx.organizationId),
                eq(approvalRequests.status, status),
              )
            : eq(approvalRequests.organizationId, ctx.organizationId),
        )
        .orderBy(desc(approvalRequests.createdAt))
        .limit(25);

      return jsonResult({
        approvals: rows.map((r) => ({
          id: r.id,
          action: r.action,
          status: r.status,
          targetSummary: r.targetSummary,
          expiresAt: r.expiresAt.toISOString(),
          createdAt: r.createdAt.toISOString(),
        })),
      });
    },
  );

  server.registerTool(
    "stepfield_deploy_dry_run",
    {
      description:
        "Validates a rollback target or config patch against live provider state without mutating production.",
      inputSchema: z.object({
        provider: z.enum(["vercel", "github", "cloudflare_dns"]),
        action: z.enum(["deployment:rollback", "deployment:execute", "env:update"]),
        payload: z.record(z.string(), z.unknown()).default({}),
      }),
    },
    async ({ provider, action, payload }) => {
      const gate = await authorizeTool(
        api,
        ctx,
        "deploy.dry_run",
        ["releases:read"],
        false,
      );
      if (!gate.ok) return errorResult(gate.message);

      const connector = getConnector(provider);
      if (!connector) return errorResult(`Unsupported provider: ${provider}`);

      const [conn] = await api.db
        .select()
        .from(providerConnections)
        .where(
          and(
            eq(providerConnections.organizationId, ctx.organizationId),
            eq(providerConnections.provider, provider),
            eq(providerConnections.status, "active"),
          ),
        )
        .limit(1);

      if (!conn) {
        return errorResult(`No active ${provider} connection in this workspace.`);
      }

      const creds = await getFreshCredentials(api, conn);
      const dryRun = await connector.dryRun(creds, action, payload);
      return jsonResult(dryRun);
    },
  );

  server.registerTool(
    "stepfield_deploy_rollback_propose",
    {
      description:
        "Queues a human-gated deployment rollback proposal in Stepfield's Approval Queue. Never mutates production directly.",
      inputSchema: z.object({
        provider: z.enum(["vercel", "github"]),
        projectId: z.string().min(1),
        targetDeploymentId: z.string().min(1),
        reason: z.string().min(3).max(240),
      }),
    },
    async ({ provider, projectId, targetDeploymentId, reason }) => {
      const gate = await authorizeTool(
        api,
        ctx,
        "deploy.rollback.propose",
        ["deployments:propose"],
        true,
      );
      if (!gate.ok) return errorResult(gate.message);

      const id = randomUUID();
      const expiresAt = new Date(Date.now() + 60 * 60_000);
      const [created] = await api.db
        .insert(approvalRequests)
        .values({
          id,
          organizationId: ctx.organizationId,
          requestedByActorType: "agent",
          requestedByActorId: ctx.clientId,
          action: "deployment:rollback",
          targetSummary: `Rollback ${provider} project ${projectId} to ${targetDeploymentId}: ${reason}`,
          payload: { provider, projectId, targetDeploymentId, reason },
          status: "pending",
          expiresAt,
        })
        .returning();

      api.events.publish(
        makeStreamEvent(ctx.organizationId, "approval.created", {
          approvalId: id,
          action: "deployment:rollback",
          source: "mcp",
        }),
      );

      return jsonResult({
        queued: true,
        approvalId: created?.id ?? id,
        status: "pending",
        message:
          "Proposal queued for human approval in console.stepfield.dev/approvals. No production state was modified.",
      });
    },
  );

  server.registerTool(
    "stepfield_env_update_propose",
    {
      description:
        "Queues a human-gated environment variable change proposal. Values are never echoed in logs.",
      inputSchema: z.object({
        provider: z.enum(["vercel", "github", "cloudflare_dns"]),
        serviceName: z.string().min(1),
        key: z.string().min(1).max(120),
        summary: z.string().min(3).max(240),
      }),
    },
    async ({ provider, serviceName, key, summary }) => {
      const gate = await authorizeTool(
        api,
        ctx,
        "env.update.propose",
        ["env:propose"],
        true,
      );
      if (!gate.ok) return errorResult(gate.message);

      const id = randomUUID();
      const expiresAt = new Date(Date.now() + 60 * 60_000);
      const [created] = await api.db
        .insert(approvalRequests)
        .values({
          id,
          organizationId: ctx.organizationId,
          requestedByActorType: "agent",
          requestedByActorId: ctx.clientId,
          action: "env:update",
          targetSummary: `Update ${key} on ${serviceName} (${provider}): ${summary}`,
          payload: { provider, serviceName, key, summary },
          status: "pending",
          expiresAt,
        })
        .returning();

      api.events.publish(
        makeStreamEvent(ctx.organizationId, "approval.created", {
          approvalId: id,
          action: "env:update",
          source: "mcp",
        }),
      );

      return jsonResult({
        queued: true,
        approvalId: created?.id ?? id,
        status: "pending",
        message:
          "Environment change proposal queued for human sign-off in console.stepfield.dev/approvals.",
      });
    },
  );

  server.registerTool(
    "stepfield_service_deploy_propose",
    {
      description:
        "Queues a human-gated single-service deploy proposal for a project's Infra Board. Never mutates production directly.",
      inputSchema: z.object({
        projectId: z.string().min(1),
        serviceId: z.string().min(1),
        reason: z.string().min(3).max(240),
      }),
    },
    async ({ projectId, serviceId, reason }) => {
      const gate = await authorizeTool(
        api,
        ctx,
        "service.deploy.propose",
        ["deployments:propose"],
        true,
      );
      if (!gate.ok) return errorResult(gate.message);

      const id = randomUUID();
      const expiresAt = new Date(Date.now() + 60 * 60_000);
      const [created] = await api.db
        .insert(approvalRequests)
        .values({
          id,
          organizationId: ctx.organizationId,
          projectId,
          requestedByActorType: "agent",
          requestedByActorId: ctx.clientId,
          action: "service:deploy",
          targetSummary: `Deploy service ${serviceId} in project ${projectId}: ${reason}`,
          payload: { projectId, serviceId, reason },
          status: "pending",
          expiresAt,
        })
        .returning();

      api.events.publish(
        makeStreamEvent(ctx.organizationId, "approval.created", {
          approvalId: id,
          action: "service:deploy",
          source: "mcp",
        }),
      );

      return jsonResult({
        queued: true,
        approvalId: created?.id ?? id,
        status: "pending",
        message:
          "Service deploy proposal queued for human sign-off in console.stepfield.dev/approvals.",
      });
    },
  );

  server.registerTool(
    "stepfield_stack_deploy_propose",
    {
      description:
        "Queues a human-gated whole-stack deploy proposal across a project's staged Infra Board services.",
      inputSchema: z.object({
        projectId: z.string().min(1),
        reason: z.string().min(3).max(240),
      }),
    },
    async ({ projectId, reason }) => {
      const gate = await authorizeTool(
        api,
        ctx,
        "stack.deploy.propose",
        ["deployments:propose"],
        true,
      );
      if (!gate.ok) return errorResult(gate.message);

      const id = randomUUID();
      const expiresAt = new Date(Date.now() + 60 * 60_000);
      const [created] = await api.db
        .insert(approvalRequests)
        .values({
          id,
          organizationId: ctx.organizationId,
          projectId,
          requestedByActorType: "agent",
          requestedByActorId: ctx.clientId,
          action: "stack:deploy",
          targetSummary: `Deploy full stack for project ${projectId}: ${reason}`,
          payload: { projectId, reason },
          status: "pending",
          expiresAt,
        })
        .returning();

      api.events.publish(
        makeStreamEvent(ctx.organizationId, "approval.created", {
          approvalId: id,
          action: "stack:deploy",
          source: "mcp",
        }),
      );

      return jsonResult({
        queued: true,
        approvalId: created?.id ?? id,
        status: "pending",
        message:
          "Whole-stack deploy proposal queued for human sign-off in console.stepfield.dev/approvals.",
      });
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
          message: "MCP token is missing required org_id or sub claim. Re-authorize in Stepfield Console.",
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
