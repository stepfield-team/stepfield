import type {
  AiCitation,
  AiReviewPlan,
  AiReviewPlanItem,
} from "@stepfield/contracts/ai";
import type { StepfieldDb } from "@stepfield/db/client";
import { and, desc, eq, inArray } from "@stepfield/db/operators";
import {
  deployments,
  incidents,
  projects,
  projectServices,
  services,
} from "@stepfield/db/schema";
import type { StepfieldTelemetryEngine } from "@stepfield/telemetry";
import { sanitizeToolOutput } from "./redactor";

export interface StepfieldToolContext {
  db: StepfieldDb;
  telemetry: StepfieldTelemetryEngine;
  organizationId: string;
  orgSlug: string;
  projectId: string | null;
}

export interface StepfieldToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface StepfieldToolExecutionResult {
  toolName: string;
  args: Record<string, unknown>;
  summary: string;
  inputPreview: string;
  outputLines: string[];
  serialized: string;
  citations: AiCitation[];
  durationMs: number;
  ok: boolean;
}

export const STEPFIELD_READ_ONLY_TOOL_DEFS: readonly StepfieldToolDefinition[] = [
  {
    name: "list_projects",
    description:
      "Lists active projects in this organization with their slug, environment, and connected repository.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "get_topology",
    description:
      "Returns mapped read-only services, providers, status, regions, and URLs for the organization or active project.",
    parameters: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Optional project ID filter" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_deployments",
    description:
      "Lists recent synced deployments across connected providers with status, commit SHA, commit message, and timestamps.",
    parameters: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["all", "ready", "error", "building", "queued"],
          description: "Filter deployments by status",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 30,
          description: "Maximum deployments to return (default 15)",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_incidents",
    description:
      "Lists recent or open incidents with severity, status, summary, and suspected root-cause commit SHA.",
    parameters: {
      type: "object",
      properties: {
        status: {
          type: "string",
          enum: ["all", "open", "acknowledged", "resolved"],
          description: "Filter incidents by status",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 25,
          description: "Maximum incidents to return (default 15)",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_endpoint_apm",
    description:
      "Returns HTTP route latency (p50/p95/p99), request volume, and 5xx error counts over the requested time window.",
    parameters: {
      type: "object",
      properties: {
        hours: {
          type: "integer",
          minimum: 1,
          maximum: 168,
          description: "Lookback window in hours (default 24)",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 20,
          description: "Maximum routes to return (default 10)",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "search_runtime_logs",
    description:
      "Searches recent runtime logs (strictly redacted) filtered by level, route pattern, or keyword.",
    parameters: {
      type: "object",
      properties: {
        level: {
          type: "string",
          enum: ["error", "warn", "info"],
          description: "Log severity filter",
        },
        search: {
          type: "string",
          description: "Optional keyword to match in log messages",
        },
        hours: {
          type: "integer",
          minimum: 1,
          maximum: 72,
          description: "Lookback window in hours (default 24)",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 40,
          description: "Maximum log lines to return (default 25)",
        },
      },
      additionalProperties: false,
    },
  },
];

async function resolveScopedServiceIds(
  ctx: StepfieldToolContext,
  overrideProjectId?: string | null,
): Promise<string[] | null> {
  const pid = overrideProjectId ?? ctx.projectId;
  if (!pid) return null;

  const [directRows, linkedRows] = await Promise.all([
    ctx.db
      .select({ id: services.id })
      .from(services)
      .where(
        and(eq(services.organizationId, ctx.organizationId), eq(services.projectId, pid)),
      ),
    ctx.db
      .select({ serviceId: projectServices.serviceId })
      .from(projectServices)
      .where(
        and(
          eq(projectServices.organizationId, ctx.organizationId),
          eq(projectServices.projectId, pid),
        ),
      ),
  ]);

  const ids = new Set<string>();
  for (const r of directRows) ids.add(r.id);
  for (const r of linkedRows) ids.add(r.serviceId);
  return Array.from(ids);
}

function formatInputPreview(
  toolName: string,
  args: Record<string, unknown>,
  projectId: string | null,
): string {
  const parts: string[] = [];
  if (projectId) parts.push(`project=${projectId.slice(0, 12)}`);
  for (const [k, v] of Object.entries(args)) {
    if (v !== undefined && v !== null && v !== "") {
      parts.push(`${k}=${String(v)}`);
    }
  }
  return parts.length > 0 ? parts.join(" · ") : `${toolName}(scope=workspace)`;
}

/**
 * Executes a single strictly read-only Stepfield tool scoped exclusively to the
 * authenticated `ctx.organizationId`. Every result is deeply secret-redacted and size-capped.
 */
export async function executeReadOnlyTool(
  ctx: StepfieldToolContext,
  toolName: string,
  rawArgs: Record<string, unknown> = {},
): Promise<StepfieldToolExecutionResult> {
  const started = Date.now();
  const citations: AiCitation[] = [];
  const inputPreview = formatInputPreview(toolName, rawArgs, ctx.projectId);

  try {
    if (toolName === "list_projects") {
      const rows = await ctx.db
        .select({
          id: projects.id,
          name: projects.name,
          slug: projects.slug,
          environment: projects.environment,
          repoFullName: projects.repoFullName,
          status: projects.status,
          updatedAt: projects.updatedAt,
        })
        .from(projects)
        .where(eq(projects.organizationId, ctx.organizationId))
        .orderBy(desc(projects.updatedAt))
        .limit(30);

      for (const p of rows.slice(0, 4)) {
        citations.push({
          label: p.name,
          href: `/${ctx.orgSlug}/projects/${p.slug}`,
          kind: "project",
        });
      }

      const safe = sanitizeToolOutput({
        projectCount: rows.length,
        projects: rows.map((p) => ({
          ...p,
          updatedAt: p.updatedAt.toISOString(),
        })),
      });

      return {
        toolName,
        args: rawArgs,
        summary: `Found ${rows.length} project${rows.length === 1 ? "" : "s"}`,
        inputPreview,
        outputLines: rows
          .slice(0, 6)
          .map((p) => `${p.slug.padEnd(20)} ${p.environment.padEnd(11)} ${p.repoFullName ?? "—"}`),
        serialized: safe.serialized,
        citations,
        durationMs: Date.now() - started,
        ok: true,
      };
    }

    if (toolName === "get_topology") {
      const requestedProjectId =
        typeof rawArgs.projectId === "string" && rawArgs.projectId.trim()
          ? rawArgs.projectId.trim()
          : ctx.projectId;
      const scopedIds = await resolveScopedServiceIds(ctx, requestedProjectId);
      const rows =
        scopedIds === null
          ? await ctx.db
              .select()
              .from(services)
              .where(eq(services.organizationId, ctx.organizationId))
              .orderBy(desc(services.lastSeenAt))
              .limit(60)
          : scopedIds.length === 0
            ? []
            : await ctx.db
                .select()
                .from(services)
                .where(
                  and(
                    eq(services.organizationId, ctx.organizationId),
                    inArray(services.id, scopedIds),
                  ),
                )
                .orderBy(desc(services.lastSeenAt))
                .limit(60);

      const healthy = rows.filter((s) => s.status === "healthy").length;
      const degradedOrDown = rows.filter((s) => s.status === "degraded" || s.status === "down");

      for (const svc of degradedOrDown.slice(0, 3)) {
        citations.push({
          label: `${svc.name} (${svc.status})`,
          href: `/${ctx.orgSlug}/connections`,
          kind: "service",
        });
      }

      const safe = sanitizeToolOutput({
        totalServices: rows.length,
        healthyServices: healthy,
        unhealthyServices: degradedOrDown.length,
        services: rows.map((s) => ({
          id: s.id,
          name: s.name,
          provider: s.provider,
          kind: s.kind,
          status: s.status,
          region: s.region,
          url: s.url,
          lastSeenAt: s.lastSeenAt.toISOString(),
        })),
      });

      return {
        toolName,
        args: rawArgs,
        summary: `${healthy}/${rows.length} services healthy`,
        inputPreview,
        outputLines: rows
          .slice(0, 6)
          .map((s) => `${s.name.slice(0, 22).padEnd(23)} ${s.provider.padEnd(11)} ${s.status}`),
        serialized: safe.serialized,
        citations,
        durationMs: Date.now() - started,
        ok: true,
      };
    }

    if (toolName === "list_deployments") {
      const limit = Math.min(30, Math.max(1, Number(rawArgs.limit ?? 15) || 15));
      const statusFilter =
        typeof rawArgs.status === "string" && rawArgs.status !== "all"
          ? rawArgs.status
          : null;
      const scopedIds = await resolveScopedServiceIds(ctx);

      const conds = [eq(deployments.organizationId, ctx.organizationId)];
      if (statusFilter) conds.push(eq(deployments.status, statusFilter));
      if (scopedIds !== null) {
        if (scopedIds.length === 0) {
          const empty = sanitizeToolOutput({ deploymentCount: 0, deployments: [] });
          return {
            toolName,
            args: rawArgs,
            summary: "0 deployments for this project",
            inputPreview,
            outputLines: ["No deployments recorded for this project."],
            serialized: empty.serialized,
            citations,
            durationMs: Date.now() - started,
            ok: true,
          };
        }
        conds.push(inArray(deployments.serviceId, scopedIds));
      }

      const rows = await ctx.db
        .select()
        .from(deployments)
        .where(and(...conds))
        .orderBy(desc(deployments.startedAt))
        .limit(limit);

      if (rows.length > 0) {
        citations.push({
          label: "View deployments",
          href: `/${ctx.orgSlug}/deployments`,
          kind: "deployment",
        });
      }

      const failedCount = rows.filter((d) => d.status === "error").length;
      const safe = sanitizeToolOutput({
        deploymentCount: rows.length,
        failedCount,
        deployments: rows.map((d) => ({
          id: d.id,
          provider: d.provider,
          environment: d.environment,
          status: d.status,
          commitSha: d.commitSha?.slice(0, 7) ?? null,
          commitMessage: d.commitMessage,
          url: d.url,
          startedAt: d.startedAt.toISOString(),
          finishedAt: d.finishedAt?.toISOString() ?? null,
        })),
      });

      return {
        toolName,
        args: rawArgs,
        summary: `${rows.length} deployments (${failedCount} failed)`,
        inputPreview,
        outputLines: rows.slice(0, 6).map((d) => {
          const sha = (d.commitSha?.slice(0, 7) ?? "—").padEnd(8);
          const st = d.status.padEnd(9);
          const msg = (d.commitMessage ?? d.provider).slice(0, 48);
          return `${sha} ${st} ${msg}`;
        }),
        serialized: safe.serialized,
        citations,
        durationMs: Date.now() - started,
        ok: true,
      };
    }

    if (toolName === "list_incidents") {
      const limit = Math.min(25, Math.max(1, Number(rawArgs.limit ?? 15) || 15));
      const statusFilter =
        typeof rawArgs.status === "string" && rawArgs.status !== "all"
          ? rawArgs.status
          : null;
      const scopedIds = await resolveScopedServiceIds(ctx);

      const conds = [eq(incidents.organizationId, ctx.organizationId)];
      if (statusFilter) conds.push(eq(incidents.status, statusFilter));
      if (scopedIds !== null) {
        if (scopedIds.length === 0) {
          const empty = sanitizeToolOutput({ incidentCount: 0, incidents: [] });
          return {
            toolName,
            args: rawArgs,
            summary: "0 incidents for this project",
            inputPreview,
            outputLines: ["No incidents detected for this project."],
            serialized: empty.serialized,
            citations,
            durationMs: Date.now() - started,
            ok: true,
          };
        }
        conds.push(inArray(incidents.serviceId, scopedIds));
      }

      const rows = await ctx.db
        .select()
        .from(incidents)
        .where(and(...conds))
        .orderBy(desc(incidents.detectedAt))
        .limit(limit);

      const openCount = rows.filter((i) => i.status !== "resolved").length;
      if (rows.length > 0) {
        citations.push({
          label: "View incidents",
          href: `/${ctx.orgSlug}/incidents`,
          kind: "incident",
        });
      }

      const safe = sanitizeToolOutput({
        incidentCount: rows.length,
        openCount,
        incidents: rows.map((i) => ({
          id: i.id,
          title: i.title,
          summary: i.summary,
          severity: i.severity,
          status: i.status,
          rootCauseCommitSha: i.rootCauseCommitSha?.slice(0, 7) ?? null,
          detectedAt: i.detectedAt.toISOString(),
          resolvedAt: i.resolvedAt?.toISOString() ?? null,
        })),
      });

      return {
        toolName,
        args: rawArgs,
        summary: `${rows.length} incidents (${openCount} open)`,
        inputPreview,
        outputLines: rows
          .slice(0, 6)
          .map((i) => `${i.severity.padEnd(9)} ${i.status.padEnd(10)} ${i.title.slice(0, 46)}`),
        serialized: safe.serialized,
        citations,
        durationMs: Date.now() - started,
        ok: true,
      };
    }

    if (toolName === "get_endpoint_apm") {
      if (!ctx.telemetry.clickhouse.isConfigured()) {
        const safe = sanitizeToolOutput({
          configured: false,
          routes: [],
          note: "ClickHouse telemetry store is not configured on this instance.",
        });
        return {
          toolName,
          args: rawArgs,
          summary: "Telemetry store unavailable",
          inputPreview,
          outputLines: ["ClickHouse telemetry store is not configured."],
          serialized: safe.serialized,
          citations,
          durationMs: Date.now() - started,
          ok: true,
        };
      }

      const hours = Math.min(168, Math.max(1, Number(rawArgs.hours ?? 24) || 24));
      const limit = Math.min(20, Math.max(1, Number(rawArgs.limit ?? 10) || 10));
      const scopedIds = await resolveScopedServiceIds(ctx);
      const until = new Date();
      const since = new Date(until.getTime() - hours * 3_600_000);
      const baselineSince = new Date(since.getTime() - hours * 3_600_000);

      const routes = await ctx.telemetry.clickhouse.queryRouteStats({
        orgId: ctx.organizationId,
        serviceIds: scopedIds ?? undefined,
        since,
        until,
        baselineSince,
        limit,
      });

      if (routes.length > 0) {
        citations.push({
          label: "Inspect live logs",
          href: `/${ctx.orgSlug}/logs`,
          kind: "logs",
        });
      }

      const safe = sanitizeToolOutput({
        windowHours: hours,
        routeCount: routes.length,
        routes: routes.map((r) => ({
          method: r.method,
          routePattern: r.routePattern,
          provider: r.provider,
          requestCount: r.requestCount,
          count5xx: r.count5xx,
          count4xx: r.count4xx,
          p50Ms: r.p50Ms,
          p95Ms: r.p95Ms,
          isRegressed: r.isRegressed,
        })),
      });

      return {
        toolName,
        args: rawArgs,
        summary: `Analyzed ${routes.length} HTTP routes (${hours}h)`,
        inputPreview,
        outputLines: routes
          .slice(0, 6)
          .map(
            (r) =>
              `${r.method.padEnd(5)} ${r.routePattern.slice(0, 26).padEnd(27)} p95:${r.p95Ms ?? "—"}ms  5xx:${r.count5xx}`,
          ),
        serialized: safe.serialized,
        citations,
        durationMs: Date.now() - started,
        ok: true,
      };
    }

    if (toolName === "search_runtime_logs") {
      if (!ctx.telemetry.clickhouse.isConfigured()) {
        const safe = sanitizeToolOutput({
          configured: false,
          logs: [],
          note: "ClickHouse log store is not configured on this instance.",
        });
        return {
          toolName,
          args: rawArgs,
          summary: "Log store unavailable",
          inputPreview,
          outputLines: ["ClickHouse log store is not configured."],
          serialized: safe.serialized,
          citations,
          durationMs: Date.now() - started,
          ok: true,
        };
      }

      const hours = Math.min(72, Math.max(1, Number(rawArgs.hours ?? 24) || 24));
      const limit = Math.min(40, Math.max(1, Number(rawArgs.limit ?? 25) || 25));
      const level =
        rawArgs.level === "error" || rawArgs.level === "warn" || rawArgs.level === "info"
          ? rawArgs.level
          : null;
      const search =
        typeof rawArgs.search === "string" && rawArgs.search.trim()
          ? rawArgs.search.trim().slice(0, 120)
          : null;
      const scopedIds = await resolveScopedServiceIds(ctx);
      const since = new Date(Date.now() - hours * 3_600_000);

      const rows = await ctx.telemetry.clickhouse.queryLogs({
        orgId: ctx.organizationId,
        projectId: ctx.projectId,
        serviceIds: scopedIds ?? undefined,
        level,
        search,
        since,
        limit,
      });

      if (rows.length > 0) {
        citations.push({
          label: "Open log explorer",
          href: `/${ctx.orgSlug}/logs`,
          kind: "logs",
        });
      }

      const safe = sanitizeToolOutput({
        windowHours: hours,
        matchedCount: rows.length,
        logs: rows.map((l) => ({
          timestamp: l.timestamp,
          level: l.level,
          serviceName: l.serviceName,
          provider: l.provider,
          routePattern: l.routePattern,
          statusCode: l.statusCode,
          durationMs: l.durationMs,
          message: l.message.slice(0, 400),
        })),
      });

      return {
        toolName,
        args: rawArgs,
        summary: `Scanned ${rows.length} redacted log lines`,
        inputPreview,
        outputLines: rows
          .slice(0, 6)
          .map((l) => `[${l.level.toUpperCase()}] ${l.serviceName}: ${l.message.slice(0, 64)}`),
        serialized: safe.serialized,
        citations,
        durationMs: Date.now() - started,
        ok: true,
      };
    }

    return {
      toolName,
      args: rawArgs,
      summary: `Unknown tool: ${toolName}`,
      inputPreview,
      outputLines: [`Tool "${toolName}" is not permitted.`],
      serialized: JSON.stringify({ error: `Tool "${toolName}" is not permitted.` }),
      citations,
      durationMs: Date.now() - started,
      ok: false,
    };
  } catch (err) {
    const safeErr = sanitizeToolOutput({
      error: err instanceof Error ? err.message : "Tool execution failed.",
    });
    return {
      toolName,
      args: rawArgs,
      summary: "Tool query error",
      inputPreview,
      outputLines: [err instanceof Error ? err.message : "Tool execution failed."],
      serialized: safeErr.serialized,
      citations,
      durationMs: Date.now() - started,
      ok: false,
    };
  }
}

/**
 * Generates a transparent read-only query plan for `Request Review` mode before
 * executing telemetry/log scans.
 */
export function buildReadOnlyQueryPlan(
  prompt: string,
  estimatedCredits = 2,
): AiReviewPlan {
  const lower = prompt.toLowerCase();
  const steps: AiReviewPlanItem[] = [];

  if (/\b(deploy|release|build|commit|ship|fail)\b/.test(lower)) {
    steps.push({
      toolName: "list_deployments",
      args: { limit: 15 },
      reason: "Inspect recent deployments and identify any failed builds or commits.",
    });
  }
  if (/\b(incident|alert|outage|down|spike|error)\b/.test(lower)) {
    steps.push({
      toolName: "list_incidents",
      args: { status: "open", limit: 15 },
      reason: "Review open incidents and suspected root-cause commits.",
    });
  }
  if (/\b(slow|latency|p95|route|endpoint|5xx|api|traffic)\b/.test(lower)) {
    steps.push({
      toolName: "get_endpoint_apm",
      args: { hours: 24, limit: 10 },
      reason: "Check route p95 latency and 5xx error distribution.",
    });
  }
  if (/\b(log|trace|exception|stack|crash|fail|error)\b/.test(lower)) {
    steps.push({
      toolName: "search_runtime_logs",
      args: { level: "error", hours: 24, limit: 25 },
      reason: "Scan redacted recent error logs for failing requests or exceptions.",
    });
  }
  if (/\b(service|provider|health|status|topology|online|infra)\b/.test(lower) || steps.length === 0) {
    steps.push({
      toolName: "get_topology",
      args: {},
      reason: "Inspect connected services and current operational health.",
    });
  }
  if (steps.length === 1 && steps[0]!.toolName === "get_topology") {
    steps.push({
      toolName: "list_deployments",
      args: { limit: 10 },
      reason: "Correlate service health with recent releases.",
    });
  }

  return {
    status: "pending",
    estimatedCredits: Math.max(1, estimatedCredits),
    steps: steps.slice(0, 4),
  };
}
