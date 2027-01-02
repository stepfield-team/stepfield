import { customTelemetryQuery } from "@stepfield/contracts";
import type {
  AiCitation,
  AiReviewPlan,
  AiReviewPlanItem,
} from "@stepfield/contracts/ai";
import type { StepfieldDb } from "@stepfield/db/client";
import { and, desc, eq, gte, inArray, ne } from "@stepfield/db/operators";
import {
  deployments,
  incidents,
  monitors,
  projects,
  projectServices,
  serviceEdges,
  services,
  spendSnapshots,
  syntheticProbes,
} from "@stepfield/db/schema";
import { escapePromLabel, escapePromRegex, type StepfieldTelemetryEngine } from "@stepfield/telemetry";
import { sanitizeToolOutput } from "./redactor";

export interface CommitChangesLookupResult {
  found: boolean;
  commit?: Record<string, unknown>;
  reason?: string;
}

export interface StepfieldToolContext {
  db: StepfieldDb;
  telemetry: StepfieldTelemetryEngine;
  organizationId: string;
  orgSlug: string;
  projectId: string | null;
  fetchCommitChanges?: (args: {
    commitSha: string;
    projectId?: string | null;
    repo?: string | null;
  }) => Promise<CommitChangesLookupResult>;
  fetchServiceMetrics?: (args: {
    serviceId: string;
    range: "24h" | "7d" | "14d" | "30d";
  }) => Promise<Record<string, unknown> | null>;
  fetchAnalyticsSummary?: (args: {
    range: "24h" | "7d" | "14d" | "30d";
    projectId?: string | null;
    layer?: "overview" | "api" | "frontend" | "database" | "cache" | "jobs";
  }) => Promise<Record<string, unknown> | null>;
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
      "Returns mapped read-only services, providers, status/health reasons, URLs, regions, latest commit SHAs, and dependency graph edges (blast radius) for the organization or active project.",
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
      "Searches recent runtime logs (strictly redacted) filtered by level, route pattern, trace ID, or keyword.",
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
          description: "Optional keyword or 32-hex traceId to match",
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
  {
    name: "get_trace",
    description:
      "Fetches a full cross-service distributed trace waterfall by 32-hex traceId along with correlated redacted logs.",
    parameters: {
      type: "object",
      properties: {
        traceId: {
          type: "string",
          description: "Exact 32-character lowercase hexadecimal trace ID",
        },
        hours: {
          type: "integer",
          minimum: 1,
          maximum: 720,
          description: "Lookback window in hours (default 168)",
        },
      },
      required: ["traceId"],
      additionalProperties: false,
    },
  },
  {
    name: "search_traces",
    description:
      "Searches distributed trace spans across services filtered by route, commit SHA, minimum duration, error status, or service.",
    parameters: {
      type: "object",
      properties: {
        serviceId: { type: "string", description: "Optional service ID filter" },
        route: { type: "string", description: "Optional normalized route pattern filter" },
        commitSha: { type: "string", description: "Optional commit SHA prefix filter" },
        minDurationMs: {
          type: "number",
          minimum: 0,
          description: "Only return spans slower than this duration in ms",
        },
        errorOnly: {
          type: "boolean",
          description: "Only return erroring or 5xx spans",
        },
        hours: {
          type: "integer",
          minimum: 1,
          maximum: 168,
          description: "Lookback window in hours (default 24)",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 40,
          description: "Maximum spans to return (default 20)",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "cluster_error_logs",
    description:
      "Groups repetitive error and warning logs by normalized template fingerprint with occurrence counts, affected services, first/last seen, and sample traceId.",
    parameters: {
      type: "object",
      properties: {
        level: {
          type: "string",
          enum: ["error", "warn"],
          description: "Optional level filter (defaults to both error and warn)",
        },
        serviceId: { type: "string", description: "Optional service ID filter" },
        hours: {
          type: "integer",
          minimum: 1,
          maximum: 168,
          description: "Lookback window in hours (default 24)",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 25,
          description: "Maximum clusters to return (default 12)",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "query_metrics",
    description:
      "Queries bounded VictoriaMetrics time-series using allowlisted compute, HTTP, database, cache, job, and synthetic probe templates.",
    parameters: {
      type: "object",
      properties: {
        metric: {
          type: "string",
          enum: [
            "cpu_pct",
            "memory_pct",
            "disk_pct",
            "http_rps",
            "http_5xx_rate",
            "http_p95_ms",
            "db_connections",
            "db_cache_hit",
            "db_deadlocks",
            "db_storage_bytes",
            "cache_hit_pct",
            "cache_ops",
            "cache_p99_ms",
            "jobs_failed",
            "jobs_queued",
            "synthetic_ttfb_ms",
            "synthetic_uptime_pct",
          ],
          description: "Allowlisted canonical metric template",
        },
        serviceId: { type: "string", description: "Optional service ID filter" },
        hours: {
          type: "integer",
          minimum: 1,
          maximum: 168,
          description: "Lookback window in hours (default 6)",
        },
      },
      required: ["metric"],
      additionalProperties: false,
    },
  },
  {
    name: "get_service_metrics",
    description:
      "Deep-dives a single service's telemetry: compute/DB/cache time-series summary, HTTP endpoints, active spike incidents, and provider-specific diagnostics (e.g., Upstash top/slow commands, Inngest registered functions, health reason).",
    parameters: {
      type: "object",
      properties: {
        serviceId: { type: "string", description: "Target service ID from get_topology" },
        range: {
          type: "string",
          enum: ["24h", "7d", "14d", "30d"],
          description: "Time window for metrics (default 24h)",
        },
      },
      required: ["serviceId"],
      additionalProperties: false,
    },
  },
  {
    name: "get_release_diff",
    description:
      "Compares a commit-grouped release (or latest ready release) against prior active deploys, pre/post route p95/5xx deltas, and error log clusters.",
    parameters: {
      type: "object",
      properties: {
        commitSha: {
          type: "string",
          description: "Optional commit SHA prefix (defaults to latest ready deployment)",
        },
        hours: {
          type: "integer",
          minimum: 1,
          maximum: 168,
          description: "Comparison window in hours around the release (default 6)",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_commit_changes",
    description:
      "Inspects changed files, additions/deletions, commit message, author, associated PRs, and redacted diff previews for a deployed Git commit SHA via strictly read-only GitHub API. Sensitive secret/env file patches are never returned.",
    parameters: {
      type: "object",
      properties: {
        commitSha: {
          type: "string",
          description: "6-to-40 character hex commit SHA from a deployment or incident",
        },
        repo: {
          type: "string",
          description: "Optional owner/repo override if the commit spans multiple repositories",
        },
      },
      required: ["commitSha"],
      additionalProperties: false,
    },
  },
  {
    name: "get_resource_health",
    description:
      "Summarizes database, cache, background job saturation metrics plus latest public URL synthetic probes and TLS certificate expiry warnings.",
    parameters: {
      type: "object",
      properties: {
        hours: {
          type: "integer",
          minimum: 1,
          maximum: 48,
          description: "Lookback window in hours (default 6)",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_edge_and_dns_health",
    description:
      "Inspects Cloudflare DNS zone health and edge HTTP metrics (5xx, requests, cache hits) to distinguish edge/DNS outages from origin regressions.",
    parameters: {
      type: "object",
      properties: {
        hours: {
          type: "integer",
          minimum: 1,
          maximum: 168,
          description: "Lookback window in hours (default 24)",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "correlate_incident",
    description:
      "One-shot SRE evidence pack: gathers an incident (or latest open incident), nearest preceding deployment/commit, regressed routes, top error log clusters, slowest error traceId, and probe warnings.",
    parameters: {
      type: "object",
      properties: {
        incidentId: { type: "string", description: "Optional specific incident ID" },
        serviceId: { type: "string", description: "Optional service ID focus" },
        route: { type: "string", description: "Optional route pattern focus" },
        hours: {
          type: "integer",
          minimum: 1,
          maximum: 72,
          description: "Lookback window in hours (default 24)",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_analytics_summary",
    description:
      "Returns a unified production analytics snapshot: KPIs, DORA delivery metrics, active telemetry spikes, risk radar, provider notices, and compact HTTP/DB/cache/jobs/synthetic/compute summaries across the workspace or a project.",
    parameters: {
      type: "object",
      properties: {
        range: {
          type: "string",
          enum: ["24h", "7d", "14d", "30d"],
          description: "Analytics lookback range (default 7d)",
        },
        layer: {
          type: "string",
          enum: ["overview", "api", "frontend", "database", "cache", "jobs"],
          description: "Optional infrastructure layer focus",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_spend_summary",
    description:
      "Returns cross-provider infrastructure spend snapshots, plan tiers, overages, and quota meters for the workspace or active project.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "custom_telemetry_search",
    description:
      "Runs a safe, parameterized ad-hoc query across ClickHouse telemetry datasets (logs, traces, routes). Supports structured field/attribute filters, free-text search, groupBy dimensions, aggregations (count, error_count, avg, max, p50, p95, p99, uniq_traces), ordering, and up to 100 rows. Use this when pre-built tools are too narrow.",
    parameters: {
      type: "object",
      properties: {
        dataset: {
          type: "string",
          enum: ["logs", "traces", "routes"],
          description: "Telemetry dataset to query",
        },
        hours: {
          type: "integer",
          minimum: 1,
          maximum: 720,
          description: "Lookback window in hours (default 24)",
        },
        serviceId: { type: "string", description: "Optional service ID filter" },
        search: { type: "string", description: "Optional case-insensitive text search" },
        filters: {
          type: "array",
          description:
            "Up to 12 typed filters. Fields vary by dataset (e.g. status_code, duration_ms, level, route_pattern, method, commit_sha, trace_id, fingerprint, span_kind, error, name, or attr.<key>).",
          items: {
            type: "object",
            properties: {
              field: { type: "string" },
              op: {
                type: "string",
                enum: ["eq", "neq", "contains", "starts_with", "gt", "gte", "lt", "lte", "in"],
              },
              value: {
                description: "Scalar string/number, or array for op='in'",
              },
            },
            required: ["field", "op", "value"],
            additionalProperties: false,
          },
        },
        groupBy: {
          type: "array",
          items: {
            type: "string",
            enum: [
              "service_id",
              "service_name",
              "provider",
              "route_pattern",
              "method",
              "status_code",
              "level",
              "commit_sha",
              "fingerprint",
              "span_kind",
              "name",
              "hour",
              "minute",
            ],
          },
          description: "Up to 3 dimensions to group by",
        },
        metrics: {
          type: "array",
          items: {
            type: "string",
            enum: ["count", "error_count", "avg", "max", "p50", "p95", "p99", "uniq_traces"],
          },
          description: "Up to 5 aggregations for grouped queries",
        },
        orderBy: { type: "string", description: "Field or metric alias to sort by" },
        orderDir: { type: "string", enum: ["asc", "desc"] },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          description: "Maximum rows to return (default 40, max 100)",
        },
      },
      required: ["dataset"],
      additionalProperties: false,
    },
  },
];

const ALLOWLISTED_METRIC_TEMPLATES: Readonly<Record<string, { label: string; unit: string; build: (sel: string) => string }>> = {
  cpu_pct: { label: "CPU usage", unit: "%", build: (s) => `avg(sf_compute_cpu_pct{${s}})` },
  memory_pct: { label: "Memory usage", unit: "%", build: (s) => `avg(sf_compute_memory_pct{${s}})` },
  disk_pct: { label: "Disk usage", unit: "%", build: (s) => `max(sf_compute_disk_pct{${s}})` },
  http_rps: { label: "HTTP requests/min", unit: "req", build: (s) => `sum(sf_http_requests{${s}})` },
  http_5xx_rate: {
    label: "HTTP 5xx rate",
    unit: "%",
    build: (s) => `(sum(sf_http_5xx{${s}}) / clamp_min(sum(sf_http_requests{${s}}), 1)) * 100`,
  },
  http_p95_ms: { label: "HTTP p95 latency", unit: "ms", build: (s) => `avg(sf_http_p95_ms{${s}})` },
  db_connections: { label: "DB active connections", unit: "conn", build: (s) => `sum(sf_db_connections_active{${s}})` },
  db_cache_hit: { label: "DB cache hit ratio", unit: "%", build: (s) => `avg(sf_db_cache_hit_pct{${s}})` },
  db_deadlocks: { label: "DB deadlocks", unit: "locks", build: (s) => `sum(sf_db_deadlocks{${s}})` },
  db_storage_bytes: { label: "DB storage bytes", unit: "bytes", build: (s) => `max(sf_db_storage_bytes{${s}})` },
  cache_hit_pct: { label: "Cache hit ratio", unit: "%", build: (s) => `avg(sf_cache_hit_pct{${s}})` },
  cache_ops: { label: "Cache ops", unit: "ops", build: (s) => `sum(sf_cache_ops{${s}})` },
  cache_p99_ms: { label: "Cache p99 latency", unit: "ms", build: (s) => `max(sf_cache_latency_p99_ms{${s}})` },
  jobs_failed: { label: "Failed background jobs", unit: "jobs", build: (s) => `sum(sf_jobs_failed{${s}})` },
  jobs_queued: { label: "Queued background jobs", unit: "jobs", build: (s) => `sum(sf_jobs_queued{${s}})` },
  synthetic_ttfb_ms: { label: "Synthetic probe TTFB", unit: "ms", build: (s) => `avg(sf_synthetic_ttfb_ms{${s}})` },
  synthetic_uptime_pct: { label: "Synthetic uptime", unit: "%", build: (s) => `avg(sf_synthetic_uptime_pct{${s}})` },
};

function buildVmSelector(
  orgId: string,
  opts?: { serviceIds?: string[] | null; serviceId?: string | null; provider?: string },
): string {
  const parts = [`org_id="${escapePromLabel(orgId)}"`];
  if (opts?.serviceId) {
    parts.push(`service_id="${escapePromLabel(opts.serviceId)}"`);
  } else if (opts?.serviceIds && opts.serviceIds.length > 0) {
    parts.push(`service_id=~"${escapePromLabel(opts.serviceIds.map(escapePromRegex).join("|"))}"`);
  }
  if (opts?.provider) {
    parts.push(`provider="${escapePromLabel(opts.provider)}"`);
  }
  return parts.join(",");
}

function summarizeVmSeries(values: Array<[number, number]>) {
  if (values.length === 0) {
    return { sampleCount: 0, latest: null, min: null, max: null, avg: null, points: [] };
  }
  const nums = values.map((v) => v[1]).filter((n) => Number.isFinite(n));
  if (nums.length === 0) {
    return { sampleCount: 0, latest: null, min: null, max: null, avg: null, points: [] };
  }
  const round = (n: number) => Number(n.toFixed(2));
  const min = round(Math.min(...nums));
  const max = round(Math.max(...nums));
  const avg = round(nums.reduce((a, b) => a + b, 0) / nums.length);
  const latest = round(nums[nums.length - 1]!);
  const stride = Math.max(1, Math.ceil(values.length / 16));
  const points = values
    .filter((_, idx) => idx % stride === 0 || idx === values.length - 1)
    .map(([ts, val]) => ({ ts: new Date(ts).toISOString(), value: round(val) }));
  return { sampleCount: values.length, latest, min, max, avg, points };
}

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

      const edgeRows = await ctx.db
        .select({
          projectId: serviceEdges.projectId,
          sourceServiceId: serviceEdges.sourceServiceId,
          targetServiceId: serviceEdges.targetServiceId,
          edgeKind: serviceEdges.edgeKind,
        })
        .from(serviceEdges)
        .where(
          requestedProjectId
            ? and(
                eq(serviceEdges.organizationId, ctx.organizationId),
                eq(serviceEdges.projectId, requestedProjectId),
              )
            : eq(serviceEdges.organizationId, ctx.organizationId),
        )
        .limit(120);

      const svcNameById = new Map(rows.map((s) => [s.id, s.name]));
      const visibleIds = new Set(rows.map((s) => s.id));
      const edges = edgeRows
        .filter((e) => visibleIds.has(e.sourceServiceId) && visibleIds.has(e.targetServiceId))
        .map((e) => ({
          projectId: e.projectId,
          sourceServiceId: e.sourceServiceId,
          sourceName: svcNameById.get(e.sourceServiceId) ?? e.sourceServiceId,
          targetServiceId: e.targetServiceId,
          targetName: svcNameById.get(e.targetServiceId) ?? e.targetServiceId,
          edgeKind: e.edgeKind,
        }));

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
        edgeCount: edges.length,
        services: rows.map((s) => {
          const meta = (s.metadata ?? {}) as Record<string, unknown>;
          return {
            id: s.id,
            projectId: s.projectId,
            name: s.name,
            provider: s.provider,
            kind: s.kind,
            status: s.status,
            healthCode: typeof meta.healthCode === "string" ? meta.healthCode : null,
            healthReason: typeof meta.healthReason === "string" ? meta.healthReason : null,
            framework: typeof meta.framework === "string" ? meta.framework : null,
            rootDirectory: typeof meta.rootDirectory === "string" ? meta.rootDirectory : null,
            latestCommitSha:
              typeof meta.latestCommitSha === "string" ? meta.latestCommitSha.slice(0, 7) : null,
            region: s.region,
            url: s.url,
            lastSeenAt: s.lastSeenAt.toISOString(),
          };
        }),
        edges,
      });

      return {
        toolName,
        args: rawArgs,
        summary: `${healthy}/${rows.length} services healthy · ${edges.length} edge(s)`,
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

      const conds = [
        eq(deployments.organizationId, ctx.organizationId),
        ne(deployments.origin, "legacy_unscoped"),
      ];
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

      const [rows, svcRows] = await Promise.all([
        ctx.db
          .select()
          .from(deployments)
          .where(and(...conds))
          .orderBy(desc(deployments.startedAt))
          .limit(limit),
        ctx.db
          .select({ id: services.id, name: services.name })
          .from(services)
          .where(eq(services.organizationId, ctx.organizationId))
          .limit(100),
      ]);
      const svcNameById = new Map(svcRows.map((s) => [s.id, s.name]));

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
          serviceId: d.serviceId,
          serviceName: d.serviceId ? (svcNameById.get(d.serviceId) ?? null) : null,
          provider: d.provider,
          environment: d.environment,
          status: d.status,
          commitSha: d.commitSha?.slice(0, 7) ?? null,
          commitMessage: d.commitMessage,
          durationMs: d.durationMs,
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

    if (toolName === "get_trace") {
      const traceId = typeof rawArgs.traceId === "string" ? rawArgs.traceId.trim().toLowerCase() : "";
      if (!/^[0-9a-f]{32}$/.test(traceId)) {
        return {
          toolName,
          args: rawArgs,
          summary: "Invalid traceId format",
          inputPreview,
          outputLines: ["Expected a 32-character lowercase hexadecimal traceId."],
          serialized: JSON.stringify({ error: "Expected 32-character hex traceId." }),
          citations,
          durationMs: Date.now() - started,
          ok: false,
        };
      }
      if (!ctx.telemetry.clickhouse.isConfigured()) {
        const safe = sanitizeToolOutput({ configured: false, spans: [], logs: [] });
        return {
          toolName,
          args: rawArgs,
          summary: "Trace store unavailable",
          inputPreview,
          outputLines: ["ClickHouse trace store is not configured."],
          serialized: safe.serialized,
          citations,
          durationMs: Date.now() - started,
          ok: true,
        };
      }
      const hours = Math.min(720, Math.max(1, Number(rawArgs.hours ?? 168) || 168));
      const since = new Date(Date.now() - hours * 3_600_000);
      const { spans, logs } = await ctx.telemetry.clickhouse.queryTraceWaterfall({
        orgId: ctx.organizationId,
        projectId: ctx.projectId,
        traceId,
        since,
      });
      if (spans.length > 0 || logs.length > 0) {
        citations.push({
          label: `Trace ${traceId.slice(0, 8)}`,
          href: `/${ctx.orgSlug}/logs?search=${traceId}`,
          kind: "logs",
        });
      }
      const uniqueServices = new Set(spans.map((s) => s.serviceName || s.serviceId));
      const errSpans = spans.filter((s) => s.error === 1 || (s.statusCode ?? 0) >= 500);
      const safe = sanitizeToolOutput({
        traceId,
        spanCount: spans.length,
        serviceCount: uniqueServices.size,
        errorSpanCount: errSpans.length,
        correlatedLogCount: logs.length,
        spans: spans.slice(0, 80).map((s) => ({
          spanId: s.spanId,
          parentId: s.parentId || null,
          serviceId: s.serviceId,
          serviceName: s.serviceName ?? null,
          parentServiceId: s.parentServiceId ?? null,
          spanKind: s.spanKind ?? "INTERNAL",
          name: s.name,
          route: s.route || null,
          statusCode: s.statusCode ?? null,
          durationMs: Number(s.durationMs.toFixed(2)),
          error: s.error === 1,
          commitSha: s.commit || null,
          attributes: s.attributes ?? {},
          events: s.events ?? [],
          startMs: s.startMs,
        })),
        logs: logs.slice(0, 40).map((l) => ({
          timestamp: l.timestamp,
          level: l.level,
          serviceName: l.serviceName,
          spanId: l.spanId ?? null,
          message: l.message.slice(0, 320),
        })),
      });
      return {
        toolName,
        args: rawArgs,
        summary: `${spans.length} spans across ${uniqueServices.size} service(s), ${logs.length} logs`,
        inputPreview,
        outputLines: spans
          .slice(0, 6)
          .map(
            (s) =>
              `${(s.serviceName ?? s.serviceId.slice(0, 8)).padEnd(14)} ${s.name.slice(0, 28).padEnd(29)} ${s.durationMs.toFixed(1)}ms${s.error ? " ERR" : ""}`,
          ),
        serialized: safe.serialized,
        citations,
        durationMs: Date.now() - started,
        ok: true,
      };
    }

    if (toolName === "search_traces") {
      if (!ctx.telemetry.clickhouse.isConfigured()) {
        const safe = sanitizeToolOutput({ configured: false, spans: [] });
        return {
          toolName,
          args: rawArgs,
          summary: "Trace store unavailable",
          inputPreview,
          outputLines: ["ClickHouse trace store is not configured."],
          serialized: safe.serialized,
          citations,
          durationMs: Date.now() - started,
          ok: true,
        };
      }
      const hours = Math.min(168, Math.max(1, Number(rawArgs.hours ?? 24) || 24));
      const limit = Math.min(40, Math.max(1, Number(rawArgs.limit ?? 20) || 20));
      const scopedIds = await resolveScopedServiceIds(ctx);
      const serviceId =
        typeof rawArgs.serviceId === "string" && rawArgs.serviceId.trim()
          ? rawArgs.serviceId.trim()
          : undefined;
      const route =
        typeof rawArgs.route === "string" && rawArgs.route.trim()
          ? rawArgs.route.trim()
          : undefined;
      const commitSha =
        typeof rawArgs.commitSha === "string" && rawArgs.commitSha.trim()
          ? rawArgs.commitSha.trim()
          : undefined;
      const minDuration =
        typeof rawArgs.minDurationMs === "number" && Number.isFinite(rawArgs.minDurationMs)
          ? rawArgs.minDurationMs
          : undefined;
      const spans = await ctx.telemetry.clickhouse.querySpans({
        orgId: ctx.organizationId,
        projectId: ctx.projectId,
        serviceId,
        serviceIds: serviceId ? undefined : (scopedIds ?? undefined),
        since: new Date(Date.now() - hours * 3_600_000),
        route,
        commitSha,
        minDuration,
        errorOnly: rawArgs.errorOnly === true,
        limit,
      });
      const safe = sanitizeToolOutput({
        windowHours: hours,
        spanCount: spans.length,
        spans: spans.map((s) => ({
          traceId: s.traceId,
          spanId: s.spanId,
          serviceName: s.serviceName ?? s.serviceId,
          spanKind: s.spanKind ?? "INTERNAL",
          name: s.name,
          route: s.route || null,
          statusCode: s.statusCode ?? null,
          durationMs: Number(s.durationMs.toFixed(2)),
          error: s.error === 1,
          commitSha: s.commit ? s.commit.slice(0, 7) : null,
          startAt: new Date(s.startMs).toISOString(),
        })),
      });
      return {
        toolName,
        args: rawArgs,
        summary: `Found ${spans.length} matching spans (${hours}h)`,
        inputPreview,
        outputLines: spans
          .slice(0, 6)
          .map(
            (s) =>
              `${s.traceId.slice(0, 8)} ${(s.route || s.name).slice(0, 26).padEnd(27)} ${s.durationMs.toFixed(1)}ms${s.error ? " ERR" : ""}`,
          ),
        serialized: safe.serialized,
        citations,
        durationMs: Date.now() - started,
        ok: true,
      };
    }

    if (toolName === "cluster_error_logs") {
      if (!ctx.telemetry.clickhouse.isConfigured()) {
        const safe = sanitizeToolOutput({ configured: false, clusters: [] });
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
      const hours = Math.min(168, Math.max(1, Number(rawArgs.hours ?? 24) || 24));
      const limit = Math.min(25, Math.max(1, Number(rawArgs.limit ?? 12) || 12));
      const level = rawArgs.level === "error" || rawArgs.level === "warn" ? rawArgs.level : null;
      const serviceId =
        typeof rawArgs.serviceId === "string" && rawArgs.serviceId.trim()
          ? rawArgs.serviceId.trim()
          : null;
      const scopedIds = serviceId ? undefined : await resolveScopedServiceIds(ctx);
      const clusters = await ctx.telemetry.clickhouse.queryErrorClusters({
        orgId: ctx.organizationId,
        projectId: ctx.projectId,
        serviceId,
        serviceIds: scopedIds ?? undefined,
        since: new Date(Date.now() - hours * 3_600_000),
        level,
        limit,
      });
      if (clusters.length > 0) {
        citations.push({
          label: "Inspect error logs",
          href: `/${ctx.orgSlug}/logs?level=error`,
          kind: "logs",
        });
      }
      const safe = sanitizeToolOutput({
        windowHours: hours,
        clusterCount: clusters.length,
        clusters,
      });
      return {
        toolName,
        args: rawArgs,
        summary: `Grouped into ${clusters.length} error/warn cluster(s)`,
        inputPreview,
        outputLines: clusters
          .slice(0, 6)
          .map((c) => `${String(c.count).padStart(4)}x [${c.level.toUpperCase()}] ${c.sampleMessage.slice(0, 52)}`),
        serialized: safe.serialized,
        citations,
        durationMs: Date.now() - started,
        ok: true,
      };
    }

    if (toolName === "query_metrics") {
      const metricKey = typeof rawArgs.metric === "string" ? rawArgs.metric : "";
      const tpl = ALLOWLISTED_METRIC_TEMPLATES[metricKey];
      if (!tpl) {
        return {
          toolName,
          args: rawArgs,
          summary: "Unsupported metric template",
          inputPreview,
          outputLines: [`Allowed metrics: ${Object.keys(ALLOWLISTED_METRIC_TEMPLATES).join(", ")}`],
          serialized: JSON.stringify({ error: `Unsupported metric "${metricKey}".` }),
          citations,
          durationMs: Date.now() - started,
          ok: false,
        };
      }
      if (!ctx.telemetry.vm.isConfigured()) {
        const safe = sanitizeToolOutput({ configured: false, metric: metricKey, sampleCount: 0 });
        return {
          toolName,
          args: rawArgs,
          summary: "Metrics store unavailable",
          inputPreview,
          outputLines: ["VictoriaMetrics is not configured on this instance."],
          serialized: safe.serialized,
          citations,
          durationMs: Date.now() - started,
          ok: true,
        };
      }
      const hours = Math.min(168, Math.max(1, Number(rawArgs.hours ?? 6) || 6));
      const serviceId =
        typeof rawArgs.serviceId === "string" && rawArgs.serviceId.trim()
          ? rawArgs.serviceId.trim()
          : null;
      const scopedIds = serviceId ? null : await resolveScopedServiceIds(ctx);
      if (scopedIds && scopedIds.length === 0) {
        const safe = sanitizeToolOutput({ metric: metricKey, sampleCount: 0, points: [] });
        return {
          toolName,
          args: rawArgs,
          summary: "0 services in scope",
          inputPreview,
          outputLines: ["No mapped services in active project."],
          serialized: safe.serialized,
          citations,
          durationMs: Date.now() - started,
          ok: true,
        };
      }
      const endMs = Date.now();
      const startMs = endMs - hours * 3_600_000;
      const step = Math.max(60, Math.ceil((hours * 3600) / 60));
      const promql = tpl.build(buildVmSelector(ctx.organizationId, { serviceId, serviceIds: scopedIds }));
      const series = await ctx.telemetry.vm.queryRange(promql, startMs, endMs, step);
      const summary = summarizeVmSeries(series[0]?.values ?? []);
      const safe = sanitizeToolOutput({
        metric: metricKey,
        label: tpl.label,
        unit: tpl.unit,
        windowHours: hours,
        ...summary,
      });
      return {
        toolName,
        args: rawArgs,
        summary:
          summary.latest !== null
            ? `${tpl.label}: latest ${summary.latest}${tpl.unit} (max ${summary.max}${tpl.unit})`
            : `${tpl.label}: no samples in ${hours}h`,
        inputPreview,
        outputLines: [
          `${tpl.label} (${hours}h): latest=${summary.latest ?? "—"} min=${summary.min ?? "—"} avg=${summary.avg ?? "—"} max=${summary.max ?? "—"} ${tpl.unit}`,
        ],
        serialized: safe.serialized,
        citations,
        durationMs: Date.now() - started,
        ok: true,
      };
    }

    if (toolName === "get_service_metrics") {
      const serviceId =
        typeof rawArgs.serviceId === "string" ? rawArgs.serviceId.trim() : "";
      if (!serviceId) {
        return {
          toolName,
          args: rawArgs,
          summary: "Missing serviceId",
          inputPreview,
          outputLines: ["Provide a serviceId from get_topology."],
          serialized: JSON.stringify({ error: "Missing required serviceId." }),
          citations,
          durationMs: Date.now() - started,
          ok: false,
        };
      }
      const rangeRaw = typeof rawArgs.range === "string" ? rawArgs.range : "24h";
      const range: "24h" | "7d" | "14d" | "30d" =
        rangeRaw === "7d" || rangeRaw === "14d" || rangeRaw === "30d" ? rangeRaw : "24h";

      const [svc] = await ctx.db
        .select()
        .from(services)
        .where(
          and(
            eq(services.organizationId, ctx.organizationId),
            eq(services.id, serviceId),
          ),
        )
        .limit(1);

      if (!svc) {
        return {
          toolName,
          args: rawArgs,
          summary: "Service not found",
          inputPreview,
          outputLines: [`No service with id "${serviceId}" in this workspace.`],
          serialized: JSON.stringify({ error: "Service not found in this workspace." }),
          citations,
          durationMs: Date.now() - started,
          ok: false,
        };
      }

      const detail = ctx.fetchServiceMetrics
        ? await ctx.fetchServiceMetrics({ serviceId, range }).catch(() => null)
        : null;

      const meta = (svc.metadata ?? {}) as Record<string, unknown>;
      const providerDiagnostics: Record<string, unknown> = {};
      for (const key of [
        "healthCode",
        "healthReason",
        "latestCommitSha",
        "framework",
        "rootDirectory",
        "topCommands",
        "slowCommands",
        "luaScripts",
        "registeredFunctions",
        "accountUsage",
        "throughputRpm",
        "hitRatePct",
        "memoryUsedBytes",
        "memoryLimitBytes",
        "storageUsedBytes",
        "activeConnections",
        "maxConnections",
      ]) {
        if (meta[key] !== undefined && meta[key] !== null) {
          providerDiagnostics[key] = meta[key];
        }
      }

      citations.push({
        label: svc.name,
        href: `/${ctx.orgSlug}/connections`,
        kind: "service",
      });

      const compactDetail =
        detail && typeof detail === "object"
          ? {
              ...detail,
              series: Array.isArray((detail as { series?: unknown[] }).series)
                ? (detail as { series: unknown[] }).series.slice(-16)
                : undefined,
            }
          : null;

      const safe = sanitizeToolOutput({
        service: {
          id: svc.id,
          name: svc.name,
          provider: svc.provider,
          kind: svc.kind,
          status: svc.status,
          region: svc.region,
          url: svc.url,
          lastSeenAt: svc.lastSeenAt.toISOString(),
        },
        range,
        providerDiagnostics,
        telemetryDetail: compactDetail,
      });

      return {
        toolName,
        args: rawArgs,
        summary: `${svc.name} (${svc.provider} · ${svc.status}) metrics (${range})`,
        inputPreview,
        outputLines: [
          `${svc.name} [${svc.provider}/${svc.kind}] status=${svc.status}`,
          typeof meta.healthReason === "string" ? `health: ${meta.healthReason}` : `diagnostics keys: ${Object.keys(providerDiagnostics).length}`,
        ],
        serialized: safe.serialized,
        citations,
        durationMs: Date.now() - started,
        ok: true,
      };
    }

    if (toolName === "get_commit_changes") {
      const commitSha =
        typeof rawArgs.commitSha === "string" ? rawArgs.commitSha.trim() : "";
      const repo =
        typeof rawArgs.repo === "string" && rawArgs.repo.trim()
          ? rawArgs.repo.trim()
          : null;
      if (!/^[0-9a-f]{6,40}$/i.test(commitSha)) {
        return {
          toolName,
          args: rawArgs,
          summary: "Invalid commitSha format",
          inputPreview,
          outputLines: ["Expected a 6-to-40 character hexadecimal commit SHA."],
          serialized: JSON.stringify({ error: "Expected a 6-to-40 character hex commit SHA." }),
          citations,
          durationMs: Date.now() - started,
          ok: false,
        };
      }
      if (!ctx.fetchCommitChanges) {
        const safe = sanitizeToolOutput({
          found: false,
          reason: "GitHub commit lookup is not wired in this runtime context.",
        });
        return {
          toolName,
          args: rawArgs,
          summary: "Commit lookup unavailable",
          inputPreview,
          outputLines: ["GitHub commit lookup is not enabled in this runtime."],
          serialized: safe.serialized,
          citations,
          durationMs: Date.now() - started,
          ok: true,
        };
      }

      const lookup = await ctx.fetchCommitChanges({
        commitSha,
        projectId: ctx.projectId,
        repo,
      });
      if (!lookup.found || !lookup.commit) {
        const safe = sanitizeToolOutput({
          found: false,
          commitSha,
          reason: lookup.reason ?? "Commit not found in connected repositories.",
        });
        return {
          toolName,
          args: rawArgs,
          summary: `Commit ${commitSha.slice(0, 7)} not found`,
          inputPreview,
          outputLines: [lookup.reason ?? "Commit not found in connected repositories."],
          serialized: safe.serialized,
          citations,
          durationMs: Date.now() - started,
          ok: true,
        };
      }

      const commitObj = lookup.commit as {
        repo?: string;
        shortSha?: string;
        message?: string;
        stats?: { additions?: number; deletions?: number };
        files?: Array<{ filename?: string; status?: string; additions?: number; deletions?: number }>;
      };
      const fileList = Array.isArray(commitObj.files) ? commitObj.files : [];
      citations.push({
        label: `Commit ${commitObj.shortSha ?? commitSha.slice(0, 7)}`,
        href: `/${ctx.orgSlug}/deployments`,
        kind: "deployment",
      });
      const safe = sanitizeToolOutput({ found: true, commit: lookup.commit });
      return {
        toolName,
        args: rawArgs,
        summary: `${commitObj.shortSha ?? commitSha.slice(0, 7)}: ${fileList.length} file(s) (+${commitObj.stats?.additions ?? 0}/-${commitObj.stats?.deletions ?? 0})`,
        inputPreview,
        outputLines: [
          `${commitObj.repo ?? "repo"}@${commitObj.shortSha ?? commitSha.slice(0, 7)} — ${(commitObj.message ?? "").split("\n")[0]?.slice(0, 60)}`,
          ...fileList
            .slice(0, 5)
            .map((f) => `${(f.status ?? "M").slice(0, 1).toUpperCase()} ${f.filename ?? ""} (+${f.additions ?? 0}/-${f.deletions ?? 0})`),
        ],
        serialized: safe.serialized,
        citations,
        durationMs: Date.now() - started,
        ok: true,
      };
    }

    if (toolName === "get_release_diff") {
      const hours = Math.min(168, Math.max(1, Number(rawArgs.hours ?? 6) || 6));
      const scopedIds = await resolveScopedServiceIds(ctx);
      const depConds = [
        eq(deployments.organizationId, ctx.organizationId),
        eq(deployments.status, "ready"),
      ];
      if (scopedIds !== null && scopedIds.length > 0) {
        depConds.push(inArray(deployments.serviceId, scopedIds));
      }
      const recentDeps =
        scopedIds !== null && scopedIds.length === 0
          ? []
          : await ctx.db
              .select({
                id: deployments.id,
                serviceId: deployments.serviceId,
                provider: deployments.provider,
                commitSha: deployments.commitSha,
                commitMessage: deployments.commitMessage,
                environment: deployments.environment,
                startedAt: deployments.startedAt,
              })
              .from(deployments)
              .where(and(...depConds))
              .orderBy(desc(deployments.startedAt))
              .limit(40);

      const requestedSha =
        typeof rawArgs.commitSha === "string" && rawArgs.commitSha.trim()
          ? rawArgs.commitSha.trim().toLowerCase()
          : null;
      const targetDep = requestedSha
        ? recentDeps.find((d) => d.commitSha?.toLowerCase().startsWith(requestedSha))
        : recentDeps.find((d) => Boolean(d.commitSha)) ?? recentDeps[0];

      if (!targetDep) {
        const safe = sanitizeToolOutput({ found: false, note: "No matching ready deployment found." });
        return {
          toolName,
          args: rawArgs,
          summary: "No matching release found",
          inputPreview,
          outputLines: ["No matching ready deployments in scope."],
          serialized: safe.serialized,
          citations,
          durationMs: Date.now() - started,
          ok: true,
        };
      }

      const pivotMs = targetDep.startedAt.getTime();
      const targetSha = targetDep.commitSha?.toLowerCase() ?? null;
      const releaseMembers = targetSha
        ? recentDeps.filter((d) => d.commitSha?.toLowerCase() === targetSha)
        : [targetDep];
      const priorByService: Record<string, string> = {};
      for (const d of recentDeps) {
        if (!d.serviceId || d.startedAt.getTime() >= pivotMs) continue;
        if (targetSha && d.commitSha?.toLowerCase() === targetSha) continue;
        if (!priorByService[d.serviceId]) {
          priorByService[d.serviceId] = d.commitSha?.slice(0, 7) ?? d.id.slice(0, 7);
        }
      }

      const since = new Date(pivotMs);
      const until = new Date(Math.min(Date.now(), pivotMs + hours * 3_600_000));
      const baselineSince = new Date(pivotMs - hours * 3_600_000);

      const [routeDeltas, postClusters] = ctx.telemetry.clickhouse.isConfigured()
        ? await Promise.all([
            ctx.telemetry.clickhouse
              .queryRouteStats({
                orgId: ctx.organizationId,
                serviceIds: scopedIds ?? undefined,
                since,
                until,
                baselineSince,
                limit: 12,
              })
              .catch(() => []),
            ctx.telemetry.clickhouse
              .queryErrorClusters({
                orgId: ctx.organizationId,
                projectId: ctx.projectId,
                serviceIds: scopedIds ?? undefined,
                since,
                until,
                level: "error",
                limit: 5,
              })
              .catch(() => []),
          ])
        : [[], []];

      const regressed = routeDeltas.filter((r) => r.isRegressed || (r.p95DeltaPct ?? 0) >= 40);
      citations.push({
        label: `Deployments`,
        href: `/${ctx.orgSlug}/deployments`,
        kind: "deployment",
      });

      const safe = sanitizeToolOutput({
        commitSha: targetDep.commitSha?.slice(0, 7) ?? null,
        commitMessage: targetDep.commitMessage,
        deployedAt: targetDep.startedAt.toISOString(),
        updatedServices: releaseMembers.map((m) => ({
          serviceId: m.serviceId,
          provider: m.provider,
          environment: m.environment,
          previousCommit: m.serviceId ? (priorByService[m.serviceId] ?? null) : null,
        })),
        regressedRoutes: regressed.map((r) => ({
          method: r.method,
          routePattern: r.routePattern,
          p95Ms: r.p95Ms,
          baselineP95Ms: r.baselineP95Ms,
          p95DeltaPct: r.p95DeltaPct,
          count5xx: r.count5xx,
        })),
        postDeployErrorClusters: postClusters,
      });

      return {
        toolName,
        args: rawArgs,
        summary: `Release ${targetDep.commitSha?.slice(0, 7) ?? "—"}: ${releaseMembers.length} svc, ${regressed.length} regressed route(s)`,
        inputPreview,
        outputLines: [
          `commit ${targetDep.commitSha?.slice(0, 7) ?? "—"} · ${releaseMembers.length} service(s) updated`,
          ...regressed
            .slice(0, 4)
            .map((r) => `${r.method} ${r.routePattern}: ${r.baselineP95Ms ?? "—"}→${r.p95Ms ?? "—"}ms (${r.count5xx} 5xx)`),
        ],
        serialized: safe.serialized,
        citations,
        durationMs: Date.now() - started,
        ok: true,
      };
    }

    if (toolName === "get_resource_health") {
      const hours = Math.min(48, Math.max(1, Number(rawArgs.hours ?? 6) || 6));
      const scopedIds = await resolveScopedServiceIds(ctx);
      const since = new Date(Date.now() - hours * 3_600_000);
      const svcRows =
        scopedIds === null
          ? await ctx.db
              .select({
                id: services.id,
                name: services.name,
                provider: services.provider,
                kind: services.kind,
                status: services.status,
                metadata: services.metadata,
              })
              .from(services)
              .where(eq(services.organizationId, ctx.organizationId))
              .limit(60)
          : scopedIds.length === 0
            ? []
            : await ctx.db
                .select({
                  id: services.id,
                  name: services.name,
                  provider: services.provider,
                  kind: services.kind,
                  status: services.status,
                  metadata: services.metadata,
                })
                .from(services)
                .where(
                  and(
                    eq(services.organizationId, ctx.organizationId),
                    inArray(services.id, scopedIds),
                  ),
                )
                .limit(60);

      const ruleRows = await ctx.db
        .select({
          id: monitors.id,
          name: monitors.name,
          state: monitors.state,
          config: monitors.config,
          lastSeen: monitors.lastSeen,
          serviceId: projectServices.serviceId,
          projectId: projectServices.projectId,
        })
        .from(monitors)
        .innerJoin(projectServices, eq(monitors.linkId, projectServices.id))
        .where(
          and(
            eq(monitors.organizationId, ctx.organizationId),
            eq(monitors.kind, "rule"),
            ...(ctx.projectId ? [eq(projectServices.projectId, ctx.projectId)] : []),
          ),
        )
        .limit(40);

      const probeConds = [
        eq(syntheticProbes.organizationId, ctx.organizationId),
        gte(syntheticProbes.checkedAt, since),
      ];
      if (scopedIds !== null && scopedIds.length > 0) {
        probeConds.push(inArray(syntheticProbes.serviceId, scopedIds));
      }
      const probeRows =
        scopedIds !== null && scopedIds.length === 0
          ? []
          : await ctx.db
              .select({
                serviceId: syntheticProbes.serviceId,
                url: syntheticProbes.url,
                statusCode: syntheticProbes.statusCode,
                ttfbMs: syntheticProbes.ttfbMs,
                sslDaysRemaining: syntheticProbes.sslDaysRemaining,
                ok: syntheticProbes.ok,
                errorCode: syntheticProbes.errorCode,
                checkedAt: syntheticProbes.checkedAt,
              })
              .from(syntheticProbes)
              .where(and(...probeConds))
              .orderBy(desc(syntheticProbes.checkedAt))
              .limit(50);

      const latestByService = new Map<string, (typeof probeRows)[number]>();
      for (const p of probeRows) {
        if (!latestByService.has(p.serviceId)) latestByService.set(p.serviceId, p);
      }
      const probes = Array.from(latestByService.values()).map((p) => ({
        ...p,
        checkedAt: p.checkedAt.toISOString(),
        tlsWarning:
          p.sslDaysRemaining !== null && p.sslDaysRemaining <= 2
            ? "critical"
            : p.sslDaysRemaining !== null && p.sslDaysRemaining <= 7
              ? "high"
              : p.sslDaysRemaining !== null && p.sslDaysRemaining <= 14
                ? "warn"
                : null,
      }));

      const vmMetrics: Record<string, number | null> = {};
      if (ctx.telemetry.vm.isConfigured() && (scopedIds === null || scopedIds.length > 0)) {
        const sel = buildVmSelector(ctx.organizationId, { serviceIds: scopedIds });
        const keys = ["db_connections", "db_cache_hit", "db_deadlocks", "cache_hit_pct", "jobs_failed"] as const;
        const results = await Promise.all(
          keys.map(async (k) => {
            const rows = await ctx.telemetry.vm
              .queryInstant(ALLOWLISTED_METRIC_TEMPLATES[k]!.build(sel))
              .catch(() => []);
            const val = rows[0]?.values?.at(-1)?.[1];
            return [k, typeof val === "number" && Number.isFinite(val) ? Number(val.toFixed(2)) : null] as const;
          }),
        );
        for (const [k, v] of results) vmMetrics[k] = v;
      }

      const failingProbes = probes.filter((p) => !p.ok).length;
      const tlsWarnings = probes.filter((p) => p.tlsWarning !== null).length;
      const firingRules = ruleRows.filter((r) => r.state === "firing" || r.state === "alerting").length;
      const svcNameMap = new Map(svcRows.map((s) => [s.id, s.name]));

      const safe = sanitizeToolOutput({
        resources: svcRows
          .filter((s) => ["database", "db_proxy", "cache", "queue", "worker"].includes(s.kind))
          .map((s) => {
            const meta = (s.metadata ?? {}) as Record<string, unknown>;
            return {
              id: s.id,
              name: s.name,
              provider: s.provider,
              kind: s.kind,
              status: s.status,
              healthReason: typeof meta.healthReason === "string" ? meta.healthReason : null,
              slowCommandsCount: Array.isArray(meta.slowCommands) ? meta.slowCommands.length : undefined,
              registeredFunctionsCount: Array.isArray(meta.registeredFunctions)
                ? meta.registeredFunctions.length
                : undefined,
            };
          }),
        syntheticProbes: probes,
        alertRules: ruleRows.map((r) => ({
          id: r.id,
          name: r.name,
          state: r.state,
          serviceId: r.serviceId,
          serviceName: svcNameMap.get(r.serviceId) ?? null,
          config: r.config,
          lastSeen: r.lastSeen?.toISOString() ?? null,
        })),
        metrics: vmMetrics,
      });
      return {
        toolName,
        args: rawArgs,
        summary: `${probes.length} probe(s) (${failingProbes} failing, ${tlsWarnings} TLS warn) · ${ruleRows.length} rule(s) (${firingRules} firing)`,
        inputPreview,
        outputLines: [
          `Probes: ${probes.length - failingProbes}/${probes.length} ok · TLS warnings: ${tlsWarnings} · Alert rules: ${ruleRows.length} (${firingRules} firing)`,
          ...Object.entries(vmMetrics)
            .filter(([, v]) => v !== null)
            .map(([k, v]) => `${k}=${v}`),
        ],
        serialized: safe.serialized,
        citations,
        durationMs: Date.now() - started,
        ok: true,
      };
    }

    if (toolName === "get_edge_and_dns_health") {
      const hours = Math.min(168, Math.max(1, Number(rawArgs.hours ?? 24) || 24));
      const zones = await ctx.db
        .select({
          id: services.id,
          name: services.name,
          status: services.status,
          url: services.url,
          lastSeenAt: services.lastSeenAt,
        })
        .from(services)
        .where(
          and(
            eq(services.organizationId, ctx.organizationId),
            eq(services.provider, "cloudflare_dns"),
          ),
        )
        .limit(40);

      let edgeRequests: number | null = null;
      let edge5xx: number | null = null;
      let edgeCached: number | null = null;
      let analyticsAvailable = false;

      if (ctx.telemetry.vm.isConfigured() && zones.length > 0) {
        const sel = buildVmSelector(ctx.organizationId, { provider: "cloudflare_dns" });
        const endMs = Date.now();
        const startMs = endMs - hours * 3_600_000;
        const step = Math.max(300, Math.ceil((hours * 3600) / 24));
        const [reqRows, errRows, cacheRows] = await Promise.all([
          ctx.telemetry.vm.queryRange(`sum(sf_http_requests{${sel}})`, startMs, endMs, step).catch(() => []),
          ctx.telemetry.vm.queryRange(`sum(sf_http_5xx{${sel}})`, startMs, endMs, step).catch(() => []),
          ctx.telemetry.vm.queryRange(`sum(sf_http_cached_requests{${sel}})`, startMs, endMs, step).catch(() => []),
        ]);
        const sumVals = (rows: typeof reqRows) =>
          (rows[0]?.values ?? []).reduce((a, [, v]) => a + (Number.isFinite(v) ? v : 0), 0);
        if ((reqRows[0]?.values ?? []).length > 0) {
          analyticsAvailable = true;
          edgeRequests = Math.round(sumVals(reqRows));
          edge5xx = Math.round(sumVals(errRows));
          edgeCached = Math.round(sumVals(cacheRows));
        }
      }

      const safe = sanitizeToolOutput({
        windowHours: hours,
        zoneCount: zones.length,
        analyticsAvailable,
        note:
          zones.length === 0
            ? "No Cloudflare DNS zones connected."
            : analyticsAvailable
              ? "Cloudflare edge analytics active."
              : "DNS zone health only; grant read-only Zone Analytics Read scope on the Cloudflare token for edge 5xx/cache ratios.",
        zones: zones.map((z) => ({
          ...z,
          lastSeenAt: z.lastSeenAt.toISOString(),
        })),
        edge: {
          requests: edgeRequests,
          status5xx: edge5xx,
          cachedRequests: edgeCached,
          cacheHitPct:
            edgeRequests && edgeRequests > 0 && edgeCached !== null
              ? Number(((edgeCached / edgeRequests) * 100).toFixed(1))
              : null,
        },
      });
      return {
        toolName,
        args: rawArgs,
        summary: `${zones.length} CF zone(s)${analyticsAvailable ? ` · ${edge5xx ?? 0} edge 5xx` : " (DNS only)"}`,
        inputPreview,
        outputLines: zones
          .slice(0, 5)
          .map((z) => `${z.name.padEnd(28)} ${z.status}`),
        serialized: safe.serialized,
        citations,
        durationMs: Date.now() - started,
        ok: true,
      };
    }

    if (toolName === "correlate_incident") {
      const hours = Math.min(72, Math.max(1, Number(rawArgs.hours ?? 24) || 24));
      const scopedIds = await resolveScopedServiceIds(ctx);
      const focusServiceId =
        typeof rawArgs.serviceId === "string" && rawArgs.serviceId.trim()
          ? rawArgs.serviceId.trim()
          : null;
      const focusRoute =
        typeof rawArgs.route === "string" && rawArgs.route.trim() ? rawArgs.route.trim() : undefined;
      const requestedIncidentId =
        typeof rawArgs.incidentId === "string" && rawArgs.incidentId.trim()
          ? rawArgs.incidentId.trim()
          : null;

      const incRows = requestedIncidentId
        ? await ctx.db
            .select()
            .from(incidents)
            .where(
              and(
                eq(incidents.organizationId, ctx.organizationId),
                eq(incidents.id, requestedIncidentId),
              ),
            )
            .limit(1)
        : await ctx.db
            .select()
            .from(incidents)
            .where(
              and(
                eq(incidents.organizationId, ctx.organizationId),
                ...(focusServiceId
                  ? [eq(incidents.serviceId, focusServiceId)]
                  : scopedIds && scopedIds.length > 0
                    ? [inArray(incidents.serviceId, scopedIds)]
                    : []),
              ),
            )
            .orderBy(desc(incidents.detectedAt))
            .limit(1);

      const targetIncident = incRows[0] ?? null;
      const anchorServiceId = focusServiceId ?? targetIncident?.serviceId ?? null;
      const until = new Date();
      const since = new Date(until.getTime() - hours * 3_600_000);
      const baselineSince = new Date(since.getTime() - hours * 3_600_000);

      const [recentDeploys, routes, clusters, errSpans, probeRows, orgServices, orgEdges, ruleRows] =
        await Promise.all([
          ctx.db
            .select({
              id: deployments.id,
              serviceId: deployments.serviceId,
              provider: deployments.provider,
              status: deployments.status,
              commitSha: deployments.commitSha,
              commitMessage: deployments.commitMessage,
              startedAt: deployments.startedAt,
            })
            .from(deployments)
            .where(
              and(
                eq(deployments.organizationId, ctx.organizationId),
                ...(anchorServiceId
                  ? [eq(deployments.serviceId, anchorServiceId)]
                  : scopedIds && scopedIds.length > 0
                    ? [inArray(deployments.serviceId, scopedIds)]
                    : []),
              ),
            )
            .orderBy(desc(deployments.startedAt))
            .limit(6),
          ctx.telemetry.clickhouse.isConfigured()
            ? ctx.telemetry.clickhouse
                .queryRouteStats({
                  orgId: ctx.organizationId,
                  serviceIds: anchorServiceId ? [anchorServiceId] : (scopedIds ?? undefined),
                  since,
                  until,
                  baselineSince,
                  limit: 8,
                })
                .catch(() => [])
            : Promise.resolve([]),
          ctx.telemetry.clickhouse.isConfigured()
            ? ctx.telemetry.clickhouse
                .queryErrorClusters({
                  orgId: ctx.organizationId,
                  projectId: ctx.projectId,
                  serviceId: anchorServiceId,
                  serviceIds: anchorServiceId ? undefined : (scopedIds ?? undefined),
                  since,
                  level: "error",
                  limit: 3,
                })
                .catch(() => [])
            : Promise.resolve([]),
          ctx.telemetry.clickhouse.isConfigured()
            ? ctx.telemetry.clickhouse
                .querySpans({
                  orgId: ctx.organizationId,
                  projectId: ctx.projectId,
                  serviceId: anchorServiceId ?? undefined,
                  serviceIds: anchorServiceId ? undefined : (scopedIds ?? undefined),
                  since,
                  route: focusRoute,
                  errorOnly: true,
                  limit: 5,
                })
                .catch(() => [])
            : Promise.resolve([]),
          ctx.db
            .select({
              serviceId: syntheticProbes.serviceId,
              url: syntheticProbes.url,
              ok: syntheticProbes.ok,
              statusCode: syntheticProbes.statusCode,
              sslDaysRemaining: syntheticProbes.sslDaysRemaining,
              checkedAt: syntheticProbes.checkedAt,
            })
            .from(syntheticProbes)
            .where(
              and(
                eq(syntheticProbes.organizationId, ctx.organizationId),
                gte(syntheticProbes.checkedAt, since),
                ...(anchorServiceId ? [eq(syntheticProbes.serviceId, anchorServiceId)] : []),
              ),
            )
            .orderBy(desc(syntheticProbes.checkedAt))
            .limit(10),
          ctx.db
            .select({
              id: services.id,
              name: services.name,
              provider: services.provider,
              kind: services.kind,
              status: services.status,
              metadata: services.metadata,
            })
            .from(services)
            .where(eq(services.organizationId, ctx.organizationId))
            .limit(80),
          ctx.db
            .select({
              sourceServiceId: serviceEdges.sourceServiceId,
              targetServiceId: serviceEdges.targetServiceId,
              edgeKind: serviceEdges.edgeKind,
            })
            .from(serviceEdges)
            .where(
              ctx.projectId
                ? and(
                    eq(serviceEdges.organizationId, ctx.organizationId),
                    eq(serviceEdges.projectId, ctx.projectId),
                  )
                : eq(serviceEdges.organizationId, ctx.organizationId),
            )
            .limit(120),
          ctx.db
            .select({
              id: monitors.id,
              name: monitors.name,
              state: monitors.state,
              serviceId: projectServices.serviceId,
              lastSeen: monitors.lastSeen,
            })
            .from(monitors)
            .innerJoin(projectServices, eq(monitors.linkId, projectServices.id))
            .where(
              and(
                eq(monitors.organizationId, ctx.organizationId),
                eq(monitors.kind, "rule"),
              ),
            )
            .limit(30),
        ]);

      const svcById = new Map(orgServices.map((s) => [s.id, s]));
      const anchorSvc = anchorServiceId ? svcById.get(anchorServiceId) ?? null : null;
      const anchorMeta = (anchorSvc?.metadata ?? {}) as Record<string, unknown>;
      const upstream = anchorServiceId
        ? orgEdges
            .filter((e) => e.targetServiceId === anchorServiceId)
            .map((e) => {
              const s = svcById.get(e.sourceServiceId);
              return {
                serviceId: e.sourceServiceId,
                name: s?.name ?? e.sourceServiceId,
                provider: s?.provider ?? null,
                status: s?.status ?? null,
                edgeKind: e.edgeKind,
              };
            })
        : [];
      const downstream = anchorServiceId
        ? orgEdges
            .filter((e) => e.sourceServiceId === anchorServiceId)
            .map((e) => {
              const s = svcById.get(e.targetServiceId);
              return {
                serviceId: e.targetServiceId,
                name: s?.name ?? e.targetServiceId,
                provider: s?.provider ?? null,
                status: s?.status ?? null,
                edgeKind: e.edgeKind,
              };
            })
        : [];

      if (targetIncident) {
        citations.push({
          label: targetIncident.title.slice(0, 32),
          href: `/${ctx.orgSlug}/incidents`,
          kind: "incident",
        });
      }
      const sampleTraceId = errSpans[0]?.traceId ?? clusters[0]?.sampleTraceId ?? null;
      const safe = sanitizeToolOutput({
        incident: targetIncident
          ? {
              id: targetIncident.id,
              title: targetIncident.title,
              summary: targetIncident.summary,
              severity: targetIncident.severity,
              status: targetIncident.status,
              serviceId: targetIncident.serviceId,
              serviceName: targetIncident.serviceId
                ? (svcById.get(targetIncident.serviceId)?.name ?? null)
                : null,
              rootCauseCommitSha: targetIncident.rootCauseCommitSha,
              detectedAt: targetIncident.detectedAt.toISOString(),
            }
          : null,
        anchorService: anchorSvc
          ? {
              id: anchorSvc.id,
              name: anchorSvc.name,
              provider: anchorSvc.provider,
              kind: anchorSvc.kind,
              status: anchorSvc.status,
              healthCode: typeof anchorMeta.healthCode === "string" ? anchorMeta.healthCode : null,
              healthReason:
                typeof anchorMeta.healthReason === "string" ? anchorMeta.healthReason : null,
            }
          : null,
        blastRadius: {
          upstreamCount: upstream.length,
          downstreamCount: downstream.length,
          upstream,
          downstream,
        },
        activeAlertRules: ruleRows
          .filter((r) => !anchorServiceId || r.serviceId === anchorServiceId || r.state === "firing")
          .slice(0, 10)
          .map((r) => ({
            id: r.id,
            name: r.name,
            state: r.state,
            serviceId: r.serviceId,
            serviceName: svcById.get(r.serviceId)?.name ?? null,
            lastSeen: r.lastSeen?.toISOString() ?? null,
          })),
        precedingDeployments: recentDeploys.map((d) => ({
          ...d,
          serviceName: d.serviceId ? (svcById.get(d.serviceId)?.name ?? null) : null,
          commitSha: d.commitSha?.slice(0, 7) ?? null,
          startedAt: d.startedAt.toISOString(),
        })),
        regressedRoutes: routes
          .filter((r) => r.isRegressed || r.count5xx > 0)
          .slice(0, 5)
          .map((r) => ({
            method: r.method,
            routePattern: r.routePattern,
            p95Ms: r.p95Ms,
            baselineP95Ms: r.baselineP95Ms,
            count5xx: r.count5xx,
          })),
        topErrorClusters: clusters,
        sampleErrorTraceId: sampleTraceId,
        errorSpans: errSpans.slice(0, 3).map((s) => ({
          traceId: s.traceId,
          name: s.name,
          route: s.route,
          durationMs: Number(s.durationMs.toFixed(1)),
          commitSha: s.commit || null,
        })),
        probeIssues: probeRows
          .filter((p) => !p.ok || (p.sslDaysRemaining !== null && p.sslDaysRemaining <= 14))
          .slice(0, 5)
          .map((p) => ({ ...p, checkedAt: p.checkedAt.toISOString() })),
      });
      return {
        toolName,
        args: rawArgs,
        summary: `Correlated ${recentDeploys.length} deploy(s), ${clusters.length} cluster(s), ${errSpans.length} err span(s)`,
        inputPreview,
        outputLines: [
          targetIncident ? `Incident: ${targetIncident.title.slice(0, 48)}` : "No matching incident row",
          `Sample error trace: ${sampleTraceId ? sampleTraceId.slice(0, 12) : "none"} · clusters: ${clusters.length}`,
        ],
        serialized: safe.serialized,
        citations,
        durationMs: Date.now() - started,
        ok: true,
      };
    }

    if (toolName === "get_analytics_summary") {
      const rangeRaw = typeof rawArgs.range === "string" ? rawArgs.range : "7d";
      const range: "24h" | "7d" | "14d" | "30d" =
        rangeRaw === "24h" || rangeRaw === "14d" || rangeRaw === "30d" ? rangeRaw : "7d";
      const layerRaw = typeof rawArgs.layer === "string" ? rawArgs.layer : undefined;
      const layer =
        layerRaw === "overview" ||
        layerRaw === "api" ||
        layerRaw === "frontend" ||
        layerRaw === "database" ||
        layerRaw === "cache" ||
        layerRaw === "jobs"
          ? layerRaw
          : undefined;

      if (!ctx.fetchAnalyticsSummary) {
        const safe = sanitizeToolOutput({
          available: false,
          note: "Analytics summary is not wired in this runtime context.",
        });
        return {
          toolName,
          args: rawArgs,
          summary: "Analytics summary unavailable",
          inputPreview,
          outputLines: ["Analytics summary callback not configured."],
          serialized: safe.serialized,
          citations,
          durationMs: Date.now() - started,
          ok: true,
        };
      }

      const summary = await ctx.fetchAnalyticsSummary({
        range,
        projectId: ctx.projectId,
        layer,
      });
      if (!summary) {
        const safe = sanitizeToolOutput({ available: false, note: "No analytics data." });
        return {
          toolName,
          args: rawArgs,
          summary: "No analytics data",
          inputPreview,
          outputLines: ["No analytics snapshot available."],
          serialized: safe.serialized,
          citations,
          durationMs: Date.now() - started,
          ok: true,
        };
      }

      const kpis = (summary.kpis ?? {}) as Record<string, unknown>;
      const spikes = Array.isArray(summary.activeSpikes) ? summary.activeSpikes.length : 0;
      const risks = Array.isArray(summary.riskRadar) ? summary.riskRadar.length : 0;
      const safe = sanitizeToolOutput(summary);
      return {
        toolName,
        args: rawArgs,
        summary: `Analytics (${range}): ${String(kpis.onlineServices ?? "?")}/${String(kpis.totalServices ?? "?")} online · ${spikes} spike(s) · ${risks} risk(s)`,
        inputPreview,
        outputLines: [
          `Services: ${String(kpis.onlineServices ?? "—")}/${String(kpis.totalServices ?? "—")} online · Open incidents: ${String(kpis.openIncidents ?? 0)}`,
          `Deploys (${range}): ${String(kpis.totalDeployments ?? 0)} · Active spikes: ${spikes} · Risk radar: ${risks}`,
        ],
        serialized: safe.serialized,
        citations,
        durationMs: Date.now() - started,
        ok: true,
      };
    }

    if (toolName === "get_spend_summary") {
      const conds = [eq(spendSnapshots.organizationId, ctx.organizationId)];
      if (ctx.projectId) conds.push(eq(spendSnapshots.projectId, ctx.projectId));

      const rows = await ctx.db
        .select()
        .from(spendSnapshots)
        .where(and(...conds))
        .orderBy(desc(spendSnapshots.periodStart))
        .limit(40);

      const totalCents = rows.reduce((sum, r) => sum + r.amountCents, 0);
      const safe = sanitizeToolOutput({
        projectId: ctx.projectId,
        totalCents,
        totalUsd: Number((totalCents / 100).toFixed(2)),
        snapshotCount: rows.length,
        snapshots: rows.map((r) => ({
          id: r.id,
          projectId: r.projectId,
          provider: r.provider,
          currency: r.currency,
          amountCents: r.amountCents,
          breakdown: r.breakdown ?? {},
          periodStart: r.periodStart.toISOString(),
          periodEnd: r.periodEnd.toISOString(),
        })),
      });
      return {
        toolName,
        args: rawArgs,
        summary: `$${(totalCents / 100).toFixed(2)} across ${rows.length} spend snapshot(s)`,
        inputPreview,
        outputLines: rows
          .slice(0, 5)
          .map((r) => `${r.provider.padEnd(14)} $${(r.amountCents / 100).toFixed(2)} ${r.currency}`),
        serialized: safe.serialized,
        citations,
        durationMs: Date.now() - started,
        ok: true,
      };
    }

    if (toolName === "custom_telemetry_search") {
      const parsed = customTelemetryQuery.safeParse(rawArgs);
      if (!parsed.success) {
        return {
          toolName,
          args: rawArgs,
          summary: "Invalid custom query",
          inputPreview,
          outputLines: [parsed.error.issues[0]?.message ?? "Check dataset, filters, and groupBy."],
          serialized: JSON.stringify({
            error: "Invalid custom_telemetry_search query.",
            details: parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`),
          }),
          citations,
          durationMs: Date.now() - started,
          ok: false,
        };
      }
      if (!ctx.telemetry.clickhouse.isConfigured()) {
        const safe = sanitizeToolOutput({
          configured: false,
          dataset: parsed.data.dataset,
          rows: [],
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
      const scopedIds = parsed.data.serviceId ? undefined : await resolveScopedServiceIds(ctx);
      const result = await ctx.telemetry.clickhouse.customSearch({
        orgId: ctx.organizationId,
        projectId: ctx.projectId,
        serviceIds: scopedIds ?? undefined,
        query: parsed.data,
      });
      if (result.rowCount > 0) {
        citations.push({
          label: `Explore ${result.dataset}`,
          href: `/${ctx.orgSlug}/logs`,
          kind: "logs",
        });
      }
      const safe = sanitizeToolOutput(result);
      return {
        toolName,
        args: rawArgs,
        summary: `${result.rowCount} ${result.mode === "grouped" ? "group" : "row"}(s) from ${result.dataset} (${result.windowHours}h)`,
        inputPreview,
        outputLines: result.rows
          .slice(0, 5)
          .map((row) => JSON.stringify(row).slice(0, 88)),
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

  if (/\b(incidents?|alerts?|outages?|down|spikes?|errors?|diagnos\w*)\b/.test(lower)) {
    steps.push({
      toolName: "correlate_incident",
      args: { hours: 24 },
      reason: "Bundle incident context with recent deploys, regressed routes, error clusters, and sample traces.",
    });
  }
  if (/\b(deploy|release|build|commit|ship|regression)\b/.test(lower)) {
    steps.push({
      toolName: "get_release_diff",
      args: { hours: 6 },
      reason: "Compare the latest release against prior active versions and post-deploy latency/errors.",
    });
    const shaMatch = prompt.match(/\b([0-9a-f]{7,40})\b/i);
    if (shaMatch?.[1]) {
      steps.push({
        toolName: "get_commit_changes",
        args: { commitSha: shaMatch[1] },
        reason: `Inspect files changed in commit ${shaMatch[1].slice(0, 7)} via read-only GitHub API.`,
      });
    }
  }
  if (/\b(trace|waterfall|span|slowest)\b/.test(lower)) {
    steps.push({
      toolName: "search_traces",
      args: { errorOnly: /\b(err|fail|5xx)\b/.test(lower), hours: 24, limit: 20 },
      reason: "Locate matching distributed traces across connected services.",
    });
  }
  if (/\b(slow|latency|p95|route|endpoint|5xx|api|traffic)\b/.test(lower)) {
    steps.push({
      toolName: "get_endpoint_apm",
      args: { hours: 24, limit: 10 },
      reason: "Check route p95 latency and 5xx error distribution.",
    });
  }
  if (/\b(clusters?|groups?|exceptions?|stacks?|crash\w*|logs?)\b/.test(lower)) {
    steps.push({
      toolName: "cluster_error_logs",
      args: { level: "error", hours: 24, limit: 12 },
      reason: "Group repeating error logs into deduplicated fingerprint clusters.",
    });
  }
  if (/\b(cpu|memory|ram|disk|db|postgres|database|redis|cache|ssl|tls|cert|probe|job)\b/.test(lower)) {
    steps.push({
      toolName: "get_resource_health",
      args: { hours: 6 },
      reason: "Inspect DB/cache/job saturation metrics, synthetic probes, and TLS certificate expiry.",
    });
  }
  if (/\b(cloudflare|dns|edge|cdn)\b/.test(lower)) {
    steps.push({
      toolName: "get_edge_and_dns_health",
      args: { hours: 24 },
      reason: "Compare Cloudflare DNS/edge 5xx metrics against origin behavior.",
    });
  }
  if (/\b(spend|cost|billing|overage|quota|budget|price|usd)\b/.test(lower)) {
    steps.push({
      toolName: "get_spend_summary",
      args: {},
      reason: "Inspect cross-provider infrastructure spend snapshots, plan tiers, and overage meters.",
    });
  }
  if (/\b(summary|overview|audit|dora|kpi|risk|radar|report|health check)\b/.test(lower)) {
    steps.push({
      toolName: "get_analytics_summary",
      args: { range: "7d" },
      reason: "Fetch unified production KPIs, DORA metrics, active spikes, and risk radar.",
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
