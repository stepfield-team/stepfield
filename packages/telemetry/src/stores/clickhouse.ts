import type {
  CustomTelemetryDataset,
  CustomTelemetryFilter,
  CustomTelemetryQuery,
  CustomTelemetrySearchResult,
  LogErrorCluster,
  ProviderId,
  TraceSpan,
  TraceSpanEvent,
} from "@stepfield/contracts";
import type { NormalizedLogEvent, NormalizedRouteEvent } from "../schema";

export interface QueriedLogRow {
  id: string;
  timestamp: string;
  level: "info" | "warn" | "error";
  provider: ProviderId;
  serviceId: string;
  serviceName: string;
  deploymentId: string | null;
  routePattern: string | null;
  method: string | null;
  statusCode: number | null;
  durationMs: number | null;
  message: string;
  traceId?: string | null;
  spanId?: string | null;
  commitSha?: string | null;
  fingerprint?: string | null;
}

export interface CrossServiceEdgeStat {
  sourceServiceId: string;
  targetServiceId: string;
  callCount: number;
  errorCount: number;
  p95Ms: number | null;
}

export interface QueriedRouteStat {
  serviceId: string;
  provider: ProviderId;
  method: string;
  routePattern: string;
  requestCount: number;
  count2xx: number;
  count4xx: number;
  count5xx: number;
  p50Ms: number | null;
  p95Ms: number | null;
  p99Ms: number | null;
  baselineP95Ms: number | null;
  p95DeltaPct: number | null;
  isRegressed: boolean;
}

export interface QueriedHttpBucket {
  bucketMs: number;
  requests: number;
  count2xx: number;
  count4xx: number;
  count5xx: number;
  p50Ms: number | null;
  p95Ms: number | null;
  p99Ms: number | null;
}

export interface QueryLogsInput {
  minStatus?: number;
  minDuration?: number;
  field?: string;
  value?: string;
  histogram?: Array<{ time: number; count: number }>;
  bucketSeconds?: number;
  orgId: string;
  projectId?: string | null;
  serviceId?: string | null;
  serviceIds?: readonly string[];
  provider?: ProviderId | null;
  level?: "info" | "warn" | "error" | null;
  statusClass?: "2xx" | "3xx" | "4xx" | "5xx" | null;
  routePattern?: string | null;
  search?: string | null;
  since: Date;
  until?: Date | null;
  limit?: number;
  offset?: number;
}

export interface PaginatedLogsResult {
  items: QueriedLogRow[];
  total: number;
  countsByLevel: {
    all: number;
    info: number;
    warn: number;
    error: number;
  };
}

export interface ClickHouseStore {
  isConfigured(): boolean;
  ping(): Promise<boolean>;
  ensureSchema(): Promise<boolean>;
  insertLogs(rows: readonly NormalizedLogEvent[]): Promise<number>;
  insertRouteEvents(rows: readonly NormalizedRouteEvent[]): Promise<number>;
  insertSpans(
    scope: { orgId: string; projectId: string; retentionDays: number },
    spans: TraceSpan[],
  ): Promise<void>;
  querySpans(input: {
    orgId: string;
    projectId?: string | null;
    serviceId?: string | null;
    serviceIds?: readonly string[];
    traceId?: string;
    since: Date;
    until?: Date | null;
    route?: string;
    commitSha?: string;
    minDuration?: number;
    errorOnly?: boolean;
    limit?: number;
  }): Promise<TraceSpan[]>;
  queryTraceWaterfall(input: {
    orgId: string;
    projectId?: string | null;
    traceId: string;
    since?: Date;
  }): Promise<{ spans: TraceSpan[]; logs: QueriedLogRow[] }>;
  queryErrorClusters(input: {
    orgId: string;
    projectId?: string | null;
    serviceId?: string | null;
    serviceIds?: readonly string[];
    since: Date;
    until?: Date | null;
    level?: "error" | "warn" | null;
    limit?: number;
  }): Promise<LogErrorCluster[]>;
  queryCrossServiceEdges(input: {
    orgId: string;
    projectId?: string | null;
    since: Date;
    limit?: number;
  }): Promise<CrossServiceEdgeStat[]>;
  customSearch(input: {
    orgId: string;
    projectId?: string | null;
    serviceIds?: readonly string[];
    query: CustomTelemetryQuery;
    maxRetentionDays?: number;
  }): Promise<CustomTelemetrySearchResult>;
  queryLogs(args: QueryLogsInput): Promise<QueriedLogRow[]>;
  queryLogsPage(args: QueryLogsInput): Promise<PaginatedLogsResult>;
  queryDataCoverage(args: {
    orgId: string;
    projectId?: string | null;
    serviceIds?: readonly string[];
  }): Promise<{ earliestAt: Date | null }>;
  deleteProjectData(args: {
    orgId: string;
    projectId: string;
    exclusiveServiceIds?: readonly string[];
  }): Promise<void>;
  queryRouteStats(args: {
    orgId: string;
    serviceIds?: readonly string[];
    since: Date;
    until: Date;
    baselineSince: Date;
    limit?: number;
  }): Promise<QueriedRouteStat[]>;
  queryHttpBuckets(args: {
    orgId: string;
    serviceIds?: readonly string[];
    since: Date;
    until: Date;
    bucketSeconds: number;
  }): Promise<QueriedHttpBucket[]>;
}

function toClickHouseDateTime64(dt: Date): string {
  return dt.toISOString().replace("T", " ").replace("Z", "");
}

function toClickHouseDateTime(dt: Date): string {
  return dt.toISOString().slice(0, 19).replace("T", " ");
}

export function sanitizeClickHouseIdent(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_]/g, "");
  return cleaned || "stepfield_telemetry";
}

interface DatasetFieldSpec {
  expr: string;
  type: "str" | "num";
  groupable?: boolean;
}

const DATASET_TABLES: Readonly<Record<CustomTelemetryDataset, string>> = {
  logs: "sf_logs",
  traces: "sf_traces",
  routes: "sf_http_route_events",
};

const DATASET_FIELDS: Readonly<
  Record<CustomTelemetryDataset, Readonly<Record<string, DatasetFieldSpec>>>
> = {
  logs: {
    service_id: { expr: "service_id", type: "str", groupable: true },
    service_name: { expr: "service_name", type: "str", groupable: true },
    provider: { expr: "provider", type: "str", groupable: true },
    level: { expr: "level", type: "str", groupable: true },
    route_pattern: { expr: "route_pattern", type: "str", groupable: true },
    method: { expr: "method", type: "str", groupable: true },
    status_code: { expr: "status_code", type: "num", groupable: true },
    duration_ms: { expr: "duration_ms", type: "num" },
    message: { expr: "message", type: "str" },
    trace_id: { expr: "trace_id", type: "str" },
    span_id: { expr: "span_id", type: "str" },
    commit_sha: { expr: "commit_sha", type: "str", groupable: true },
    fingerprint: { expr: "fingerprint", type: "str", groupable: true },
  },
  traces: {
    service_id: { expr: "service_id", type: "str", groupable: true },
    service_name: { expr: "service_name", type: "str", groupable: true },
    trace_id: { expr: "trace_id", type: "str" },
    span_id: { expr: "span_id", type: "str" },
    parent_id: { expr: "parent_id", type: "str" },
    name: { expr: "name", type: "str", groupable: true },
    route_pattern: { expr: "route", type: "str", groupable: true },
    route: { expr: "route", type: "str", groupable: true },
    span_kind: { expr: "span_kind", type: "str", groupable: true },
    status_code: { expr: "status_code", type: "num", groupable: true },
    duration_ms: { expr: "duration_ms", type: "num" },
    error: { expr: "error", type: "num" },
    commit_sha: { expr: "commit_sha", type: "str", groupable: true },
  },
  routes: {
    service_id: { expr: "service_id", type: "str", groupable: true },
    provider: { expr: "provider", type: "str", groupable: true },
    route_pattern: { expr: "route_pattern", type: "str", groupable: true },
    method: { expr: "method", type: "str", groupable: true },
    status_code: { expr: "status_code", type: "num", groupable: true },
    duration_ms: { expr: "duration_ms", type: "num" },
  },
};

const SAFE_ATTR_KEY_RE = /^attr\.([A-Za-z0-9_.:-]{1,48})$/;
const DATASET_SELECT_COLS: Readonly<Record<CustomTelemetryDataset, string>> = {
  logs: "id, formatDateTime(ts, '%Y-%m-%dT%H:%i:%S.%fZ', 'UTC') AS timestamp, level, provider, service_id, service_name, route_pattern, method, status_code, duration_ms, trace_id, span_id, commit_sha, fingerprint, substring(message, 1, 400) AS message",
  traces: "formatDateTime(ts, '%Y-%m-%dT%H:%i:%S.%fZ', 'UTC') AS timestamp, trace_id, span_id, parent_id, service_id, service_name, span_kind, name, route, status_code, duration_ms, error, commit_sha",
  routes: "formatDateTime(ts, '%Y-%m-%dT%H:%i:%S.%fZ', 'UTC') AS timestamp, service_id, provider, method, route_pattern, status_code, duration_ms",
};

/**
 * Pure, strictly parameterized ClickHouse SQL builder for AI / API custom
 * telemetry searches. Rejects unknown fields, raw SQL fragments, and unbounded limits.
 */
export function buildCustomSearchSql(
  database: string,
  args: {
    orgId: string;
    projectId?: string | null;
    serviceIds?: readonly string[];
    query: CustomTelemetryQuery;
    since: Date;
    until: Date;
  },
): { sql: string; params: Record<string, string>; mode: "rows" | "grouped" } {
  const db = sanitizeClickHouseIdent(database);
  const { query } = args;
  const dataset = query.dataset;
  const table = DATASET_TABLES[dataset];
  const fields = DATASET_FIELDS[dataset];
  const limit = Math.max(1, Math.min(100, Math.floor(query.limit || 40)));
  const finalClause = dataset === "routes" ? "" : " FINAL";

  const params: Record<string, string> = {
    orgId: args.orgId,
    since: args.since.toISOString(),
    until: args.until.toISOString(),
    limit: String(limit),
  };
  let pIdx = 0;
  const bind = (val: string | number, chType: "String" | "Float64") => {
    const key = `p${pIdx++}`;
    params[key] = String(val);
    return `{${key}:${chType}}`;
  };

  const where = [
    "org_id = {orgId:String}",
    "expires_at > now()",
    "ts >= parseDateTime64BestEffort({since:String}, 3, 'UTC')",
    "ts <= parseDateTime64BestEffort({until:String}, 3, 'UTC')",
  ];

  if (query.serviceId) {
    where.push(`service_id = ${bind(query.serviceId, "String")}`);
  } else if (args.serviceIds && args.serviceIds.length > 0 && args.projectId) {
    where.push(
      `(project_id = ${bind(args.projectId, "String")} OR has(splitByChar(',', ${bind(args.serviceIds.join(","), "String")}), service_id))`,
    );
  } else if (args.serviceIds && args.serviceIds.length > 0) {
    where.push(`has(splitByChar(',', ${bind(args.serviceIds.join(","), "String")}), service_id)`);
  } else if (args.projectId) {
    where.push(`project_id = ${bind(args.projectId, "String")}`);
  }

  if (query.search?.trim()) {
    const needle = bind(query.search.trim().slice(0, 160), "String");
    if (dataset === "logs") {
      where.push(
        `(positionCaseInsensitive(message, ${needle}) > 0 OR positionCaseInsensitive(route_pattern, ${needle}) > 0 OR positionCaseInsensitive(service_name, ${needle}) > 0)`,
      );
    } else if (dataset === "traces") {
      where.push(
        `(positionCaseInsensitive(name, ${needle}) > 0 OR positionCaseInsensitive(route, ${needle}) > 0 OR positionCaseInsensitive(service_name, ${needle}) > 0)`,
      );
    } else {
      where.push(`positionCaseInsensitive(route_pattern, ${needle}) > 0`);
    }
  }

  for (const f of query.filters.slice(0, 12) as CustomTelemetryFilter[]) {
    const attrMatch = f.field.match(SAFE_ATTR_KEY_RE);
    let expr: string;
    let fieldType: "str" | "num";
    if (attrMatch) {
      if (dataset === "routes") throw new Error("Attribute filters are unsupported on routes.");
      expr = `attributes[${bind(attrMatch[1]!, "String")}]`;
      fieldType = "str";
    } else {
      const spec = fields[f.field];
      if (!spec) throw new Error(`Unknown filter field "${f.field}" for dataset "${dataset}".`);
      expr = spec.expr;
      fieldType = spec.type;
    }

    if (f.op === "in") {
      if (!Array.isArray(f.value) || f.value.length === 0) {
        throw new Error(`Filter "${f.field}" with op "in" requires a non-empty array.`);
      }
      if (fieldType === "num") {
        const placeholders = f.value.map((v) => {
          const n = Number(v);
          if (!Number.isFinite(n)) throw new Error(`Numeric filter "${f.field}" received NaN.`);
          return bind(n, "Float64");
        });
        where.push(`${expr} IN (${placeholders.join(", ")})`);
      } else {
        const placeholders = f.value.map((v) => bind(String(v).slice(0, 128), "String"));
        where.push(`${expr} IN (${placeholders.join(", ")})`);
      }
      continue;
    }

    if (Array.isArray(f.value)) {
      throw new Error(`Filter "${f.field}" with op "${f.op}" requires a scalar value.`);
    }
    if (f.op === "contains" || f.op === "starts_with") {
      const s = bind(String(f.value).slice(0, 200), "String");
      where.push(
        f.op === "contains"
          ? `positionCaseInsensitive(${expr}, ${s}) > 0`
          : `startsWith(lower(${expr}), lower(${s}))`,
      );
      continue;
    }

    const opSql =
      f.op === "eq"
        ? "="
        : f.op === "neq"
          ? "!="
          : f.op === "gt"
            ? ">"
            : f.op === "gte"
              ? ">="
              : f.op === "lt"
                ? "<"
                : "<=";
    if (fieldType === "num") {
      const n = Number(f.value);
      if (!Number.isFinite(n)) throw new Error(`Numeric filter "${f.field}" received NaN.`);
      where.push(`${expr} ${opSql} ${bind(n, "Float64")}`);
    } else {
      where.push(`${expr} ${opSql} ${bind(String(f.value).slice(0, 200), "String")}`);
    }
  }

  const orderDir = query.orderDir === "asc" ? "ASC" : "DESC";
  const hasGroup = query.groupBy.length > 0 || query.metrics.length > 0;

  if (hasGroup) {
    const groupSelects: string[] = [];
    const groupExprs: string[] = [];
    const allowedOrderAliases = new Set<string>();
    for (const g of query.groupBy.slice(0, 3)) {
      if (g === "hour") {
        groupSelects.push("formatDateTime(toStartOfHour(ts), '%Y-%m-%dT%H:00:00Z', 'UTC') AS hour");
        groupExprs.push("hour");
        allowedOrderAliases.add("hour");
        continue;
      }
      if (g === "minute") {
        groupSelects.push(
          "formatDateTime(toStartOfMinute(ts), '%Y-%m-%dT%H:%i:00Z', 'UTC') AS minute",
        );
        groupExprs.push("minute");
        allowedOrderAliases.add("minute");
        continue;
      }
      const spec = fields[g];
      if (!spec || !spec.groupable) {
        throw new Error(`Field "${g}" cannot be grouped on dataset "${dataset}".`);
      }
      groupSelects.push(`${spec.expr} AS ${g}`);
      groupExprs.push(g);
      allowedOrderAliases.add(g);
    }

    const reqMetrics = query.metrics.length > 0 ? query.metrics : (["count"] as const);
    const metricSelects: string[] = [];
    for (const m of reqMetrics) {
      if (m === "count") {
        metricSelects.push("toUInt64(count()) AS count");
        allowedOrderAliases.add("count");
      } else if (m === "error_count") {
        const cond =
          dataset === "logs"
            ? "level = 'error' OR status_code >= 500"
            : dataset === "traces"
              ? "error = 1 OR status_code >= 500"
              : "status_code >= 500";
        metricSelects.push(`toUInt64(countIf(${cond})) AS error_count`);
        allowedOrderAliases.add("error_count");
      } else if (m === "avg") {
        metricSelects.push("round(avgIf(duration_ms, duration_ms IS NOT NULL), 2) AS avg");
        allowedOrderAliases.add("avg");
      } else if (m === "max") {
        metricSelects.push("round(maxIf(duration_ms, duration_ms IS NOT NULL), 2) AS max");
        allowedOrderAliases.add("max");
      } else if (m === "p50") {
        metricSelects.push(
          "round(quantileIf(0.50)(duration_ms, duration_ms IS NOT NULL), 2) AS p50",
        );
        allowedOrderAliases.add("p50");
      } else if (m === "p95") {
        metricSelects.push(
          "round(quantileIf(0.95)(duration_ms, duration_ms IS NOT NULL), 2) AS p95",
        );
        allowedOrderAliases.add("p95");
      } else if (m === "p99") {
        metricSelects.push(
          "round(quantileIf(0.99)(duration_ms, duration_ms IS NOT NULL), 2) AS p99",
        );
        allowedOrderAliases.add("p99");
      } else if (m === "uniq_traces" && dataset !== "routes") {
        metricSelects.push("toUInt64(uniqExactIf(trace_id, trace_id != '')) AS uniq_traces");
        allowedOrderAliases.add("uniq_traces");
      }
    }
    if (metricSelects.length === 0) {
      metricSelects.push("toUInt64(count()) AS count");
      allowedOrderAliases.add("count");
    }

    const orderAlias =
      query.orderBy && allowedOrderAliases.has(query.orderBy)
        ? query.orderBy
        : allowedOrderAliases.has("count")
          ? "count"
          : Array.from(allowedOrderAliases)[0]!;

    const groupClause = groupExprs.length > 0 ? `GROUP BY ${groupExprs.join(", ")}` : "";
    const sql = `SELECT ${[...groupSelects, ...metricSelects].join(", ")} FROM ${db}.${table}${finalClause} WHERE ${where.join(" AND ")} ${groupClause} ORDER BY ${orderAlias} ${orderDir} LIMIT {limit:UInt32}`;
    return { sql, params, mode: "grouped" };
  }

  const rowOrderAllowed = new Set<string>(["ts", "duration_ms", "status_code"]);
  const rowOrderCol = query.orderBy && rowOrderAllowed.has(query.orderBy) ? query.orderBy : "ts";
  const sql = `SELECT ${DATASET_SELECT_COLS[dataset]} FROM ${db}.${table}${finalClause} WHERE ${where.join(" AND ")} ORDER BY ${rowOrderCol} ${orderDir} LIMIT {limit:UInt32}`;
  return { sql, params, mode: "rows" };
}

export function createClickHouseStore(options: {
  url?: string;
  user?: string;
  password?: string;
  database?: string;
  fetchImpl?: typeof fetch;
}): ClickHouseStore {
  const baseUrl = (options.url ?? "").trim().replace(/\/+$/, "");
  const user = (options.user ?? "stepfield").trim();
  const password = options.password ?? "";
  const db = sanitizeClickHouseIdent(options.database ?? "stepfield_telemetry");
  const fetchImpl = options.fetchImpl ?? fetch;

  function authHeaders(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = {
      ...(extra ?? {}),
    };
    if (user) headers["X-ClickHouse-User"] = user;
    if (password) headers["X-ClickHouse-Key"] = password;
    return headers;
  }

  async function exec(
    sql: string,
    opts?: {
      database?: string;
      params?: Record<string, string>;
      settings?: Record<string, string>;
      body?: string;
      timeoutMs?: number;
    },
  ): Promise<Response> {
    const qs = new URLSearchParams();
    if (opts?.database) qs.set("database", opts.database);
    if (opts?.settings) {
      for (const [k, v] of Object.entries(opts.settings)) {
        qs.set(k, v);
      }
    }
    if (opts?.params) {
      for (const [k, v] of Object.entries(opts.params)) {
        qs.set(`param_${k}`, v);
      }
    }
    if (opts?.body !== undefined) {
      qs.set("query", sql);
      // Batch high-frequency inserts server-side in ClickHouse to prevent "Too many parts"
      // under bursty multi-tenant ingest and background log tailing.
      if (!opts?.settings?.async_insert) {
        qs.set("async_insert", "1");
        qs.set("wait_for_async_insert", "0");
        qs.set("async_insert_busy_timeout_ms", "500");
      }
    }
    const url = `${baseUrl}/?${qs.toString()}`;
    return fetchImpl(url, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "text/plain; charset=utf-8" }),
      body: opts?.body !== undefined ? opts.body : sql,
      signal: AbortSignal.timeout(opts?.timeoutMs ?? 8000),
    });
  }

  async function queryJson<T>(
    sql: string,
    params: Record<string, string>,
    strict = false,
  ): Promise<T[]> {
    if (!baseUrl) return [];
    const res = await exec(`${sql} FORMAT JSONEachRow`, {
      database: db,
      params,
      settings: {
        max_execution_time: "6",
        max_memory_usage: "2147483648",
        cancel_http_readonly_queries_on_client_close: "1",
      },
      timeoutMs: 6500,
    });
    if (!res.ok && strict) throw new Error("Telemetry query failed");
    if (!res.ok) return [];
    const text = (await res.text()).trim();
    if (!text) return [];
    const out: T[] = [];
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        out.push(JSON.parse(trimmed) as T);
      } catch {
        // Ignore malformed NDJSON line
      }
    }
    return out;
  }

  return {
    isConfigured() {
      return baseUrl.length > 0;
    },

    async ping(): Promise<boolean> {
      if (!baseUrl) return false;
      try {
        const res = await fetchImpl(`${baseUrl}/ping`, {
          signal: AbortSignal.timeout(2500),
        });
        return res.ok;
      } catch {
        return false;
      }
    },

    async ensureSchema(): Promise<boolean> {
      if (!baseUrl) return false;
      const createDbRes = await exec(`CREATE DATABASE IF NOT EXISTS ${db}`);
      if (!createDbRes.ok) return false;

      const createLogsSql = `
        CREATE TABLE IF NOT EXISTS ${db}.sf_logs (
          id String,
          org_id LowCardinality(String),
          project_id String,
          service_id String,
          provider LowCardinality(String),
          service_name String,
          deployment_id String,
          level LowCardinality(String),
          route_pattern String,
          method LowCardinality(String),
          status_code UInt16,
          duration_ms Nullable(Float32),
          message String,
          trace_id String DEFAULT '',
          span_id String DEFAULT '',
          commit_sha LowCardinality(String) DEFAULT '',
          fingerprint String DEFAULT '',
          attributes Map(LowCardinality(String), String) DEFAULT map(),
          ts DateTime64(3, 'UTC'),
          expires_at DateTime('UTC')
        )
        ENGINE = ReplacingMergeTree
        PARTITION BY toYYYYMMDD(ts)
        ORDER BY (org_id, service_id, ts, id)
        TTL expires_at DELETE
        SETTINGS index_granularity = 8192
      `;

      const createRoutesSql = `
        CREATE TABLE IF NOT EXISTS ${db}.sf_http_route_events (
          org_id LowCardinality(String),
          project_id String,
          service_id String,
          provider LowCardinality(String),
          method LowCardinality(String),
          route_pattern String,
          status_code UInt16,
          duration_ms Nullable(Float32),
          ts DateTime64(3, 'UTC'),
          expires_at DateTime('UTC')
        )
        ENGINE = MergeTree
        PARTITION BY toYYYYMMDD(ts)
        ORDER BY (org_id, service_id, route_pattern, method, ts)
        TTL expires_at DELETE
        SETTINGS index_granularity = 8192
      `;

      const tracesSql = `CREATE TABLE IF NOT EXISTS ${db}.sf_traces (
        org_id LowCardinality(String), project_id String, service_id String,
        service_name String DEFAULT '', parent_service_id String DEFAULT '',
        trace_id String, span_id String, parent_id String, name String,
        span_kind LowCardinality(String) DEFAULT 'INTERNAL',
        route String, status_code UInt16 DEFAULT 0,
        duration_ms Float64, error UInt8, commit_sha String,
        attributes Map(LowCardinality(String), String) DEFAULT map(),
        events String DEFAULT '',
        ts DateTime64(3, 'UTC'), expires_at DateTime('UTC')
      ) ENGINE = ReplacingMergeTree
      PARTITION BY toYYYYMMDD(ts)
      ORDER BY (org_id, project_id, trace_id, span_id)
      TTL expires_at DELETE`;

      const [r1, r2, r3] = await Promise.all([
        exec(tracesSql, { database: db }),
        exec(createLogsSql, { database: db }),
        exec(createRoutesSql, { database: db }),
      ]);
      if (!r1.ok || !r2.ok || !r3.ok) return false;

      // Best-effort idempotent upgrades for existing deployments + skip indexes + 1m RED rollup.
      const upgradeStmts = [
        `ALTER TABLE ${db}.sf_logs ADD COLUMN IF NOT EXISTS trace_id String DEFAULT ''`,
        `ALTER TABLE ${db}.sf_logs ADD COLUMN IF NOT EXISTS span_id String DEFAULT ''`,
        `ALTER TABLE ${db}.sf_logs ADD COLUMN IF NOT EXISTS commit_sha LowCardinality(String) DEFAULT ''`,
        `ALTER TABLE ${db}.sf_logs ADD COLUMN IF NOT EXISTS fingerprint String DEFAULT ''`,
        `ALTER TABLE ${db}.sf_logs ADD COLUMN IF NOT EXISTS attributes Map(LowCardinality(String), String) DEFAULT map()`,
        `ALTER TABLE ${db}.sf_logs ADD INDEX IF NOT EXISTS idx_logs_trace_id trace_id TYPE bloom_filter(0.01) GRANULARITY 1`,
        `ALTER TABLE ${db}.sf_logs ADD INDEX IF NOT EXISTS idx_logs_commit commit_sha TYPE bloom_filter(0.01) GRANULARITY 1`,
        `ALTER TABLE ${db}.sf_logs ADD INDEX IF NOT EXISTS idx_logs_fingerprint fingerprint TYPE bloom_filter(0.01) GRANULARITY 1`,
        `ALTER TABLE ${db}.sf_logs ADD INDEX IF NOT EXISTS idx_logs_route route_pattern TYPE bloom_filter(0.01) GRANULARITY 1`,
        `ALTER TABLE ${db}.sf_logs ADD INDEX IF NOT EXISTS idx_logs_message_tok lower(message) TYPE tokenbf_v1(32768, 3, 0) GRANULARITY 2`,
        `ALTER TABLE ${db}.sf_traces ADD COLUMN IF NOT EXISTS service_name String DEFAULT ''`,
        `ALTER TABLE ${db}.sf_traces ADD COLUMN IF NOT EXISTS parent_service_id String DEFAULT ''`,
        `ALTER TABLE ${db}.sf_traces ADD COLUMN IF NOT EXISTS span_kind LowCardinality(String) DEFAULT 'INTERNAL'`,
        `ALTER TABLE ${db}.sf_traces ADD COLUMN IF NOT EXISTS status_code UInt16 DEFAULT 0`,
        `ALTER TABLE ${db}.sf_traces ADD COLUMN IF NOT EXISTS attributes Map(LowCardinality(String), String) DEFAULT map()`,
        `ALTER TABLE ${db}.sf_traces ADD COLUMN IF NOT EXISTS events String DEFAULT ''`,
        `ALTER TABLE ${db}.sf_traces ADD INDEX IF NOT EXISTS idx_traces_service service_id TYPE bloom_filter(0.01) GRANULARITY 1`,
        `ALTER TABLE ${db}.sf_traces ADD INDEX IF NOT EXISTS idx_traces_route route TYPE bloom_filter(0.01) GRANULARITY 1`,
        `ALTER TABLE ${db}.sf_traces ADD INDEX IF NOT EXISTS idx_traces_commit commit_sha TYPE bloom_filter(0.01) GRANULARITY 1`,
        `CREATE TABLE IF NOT EXISTS ${db}.sf_http_route_1m (
          org_id LowCardinality(String),
          service_id String,
          provider LowCardinality(String),
          method LowCardinality(String),
          route_pattern String,
          bucket DateTime('UTC'),
          req_state AggregateFunction(count),
          c2_state AggregateFunction(countIf, UInt8),
          c4_state AggregateFunction(countIf, UInt8),
          c5_state AggregateFunction(countIf, UInt8),
          dur_state AggregateFunction(quantilesTDigest(0.5, 0.95, 0.99), Float32),
          expires_at DateTime('UTC')
        ) ENGINE = AggregatingMergeTree
        PARTITION BY toYYYYMM(bucket)
        ORDER BY (org_id, service_id, route_pattern, method, bucket)
        TTL expires_at DELETE`,
        `CREATE MATERIALIZED VIEW IF NOT EXISTS ${db}.sf_http_route_1m_mv TO ${db}.sf_http_route_1m AS
        SELECT
          org_id,
          service_id,
          provider,
          method,
          route_pattern,
          toStartOfMinute(ts) AS bucket,
          countState() AS req_state,
          countIfState(toUInt8(status_code >= 200 AND status_code < 400)) AS c2_state,
          countIfState(toUInt8(status_code >= 400 AND status_code < 500)) AS c4_state,
          countIfState(toUInt8(status_code >= 500)) AS c5_state,
          quantilesTDigestState(0.5, 0.95, 0.99)(coalesce(duration_ms, toFloat32(0))) AS dur_state,
          max(expires_at) AS expires_at
        FROM ${db}.sf_http_route_events
        WHERE duration_ms IS NOT NULL
        GROUP BY org_id, service_id, provider, method, route_pattern, bucket`,
      ];
      for (const stmt of upgradeStmts) {
        await exec(stmt, { database: db }).catch(() => null);
      }
      return true;
    },

    async insertLogs(rows: readonly NormalizedLogEvent[]): Promise<number> {
      if (!baseUrl || rows.length === 0) return 0;
      const ndjson = rows
        .map((r) =>
          JSON.stringify({
            id: r.id,
            org_id: r.org_id,
            project_id: r.project_id,
            service_id: r.service_id,
            provider: r.provider,
            service_name: r.service_name,
            deployment_id: r.deployment_id,
            level: r.level,
            route_pattern: r.route_pattern,
            method: r.method,
            status_code: r.status_code,
            duration_ms: r.duration_ms,
            message: r.message,
            trace_id: r.trace_id ?? "",
            span_id: r.span_id ?? "",
            commit_sha: r.commit_sha ?? "",
            fingerprint: r.fingerprint ?? "",
            attributes: r.attributes ?? {},
            ts: toClickHouseDateTime64(r.ts),
            expires_at: toClickHouseDateTime(r.expires_at),
          }),
        )
        .join("\n");

      const res = await exec(`INSERT INTO ${db}.sf_logs FORMAT JSONEachRow`, {
        database: db,
        body: ndjson,
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(`ClickHouse insertLogs failed (${res.status}): ${errText.slice(0, 200)}`);
      }
      return rows.length;
    },

    async insertRouteEvents(rows: readonly NormalizedRouteEvent[]): Promise<number> {
      if (!baseUrl || rows.length === 0) return 0;
      const ndjson = rows
        .map((r) =>
          JSON.stringify({
            org_id: r.org_id,
            project_id: r.project_id,
            service_id: r.service_id,
            provider: r.provider,
            method: r.method,
            route_pattern: r.route_pattern,
            status_code: r.status_code,
            duration_ms: r.duration_ms,
            ts: toClickHouseDateTime64(r.ts),
            expires_at: toClickHouseDateTime(r.expires_at),
          }),
        )
        .join("\n");

      const res = await exec(`INSERT INTO ${db}.sf_http_route_events FORMAT JSONEachRow`, {
        database: db,
        body: ndjson,
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(
          `ClickHouse insertRouteEvents failed (${res.status}): ${errText.slice(0, 200)}`,
        );
      }
      return rows.length;
    },

    async insertSpans(scope, spans) {
      if (!spans.length) return;
      const body = spans
        .map((s) =>
          JSON.stringify({
            org_id: scope.orgId,
            project_id: scope.projectId,
            service_id: s.serviceId,
            service_name: s.serviceName ?? "",
            parent_service_id: s.parentServiceId ?? "",
            trace_id: s.traceId,
            span_id: s.spanId,
            parent_id: s.parentId,
            name: s.name,
            span_kind: s.spanKind ?? "INTERNAL",
            route: s.route,
            status_code: s.statusCode ?? 0,
            duration_ms: s.durationMs,
            error: s.error,
            commit_sha: s.commit,
            attributes: s.attributes ?? {},
            events: s.events?.length ? JSON.stringify(s.events).slice(0, 4096) : "",
            ts: toClickHouseDateTime64(new Date(s.startMs)),
            expires_at: toClickHouseDateTime(new Date(s.startMs + scope.retentionDays * 86400000)),
          }),
        )
        .join("\n");
      const res = await exec(`INSERT INTO ${db}.sf_traces FORMAT JSONEachRow`, {
        database: db,
        body,
      });
      if (!res.ok) throw new Error("Trace insert failed");
    },

    async querySpans({
      orgId,
      projectId,
      serviceId,
      serviceIds,
      traceId,
      since,
      until,
      route,
      commitSha,
      minDuration,
      errorOnly,
      limit,
    }) {
      // Selecting a trace expands it across all services within the current org/project.
      const where = [
        "org_id = {orgId:String}",
        "expires_at > now()",
        "ts >= parseDateTime64BestEffort({since:String}, 3, 'UTC')",
      ];
      const params: Record<string, string> = {
        orgId,
        since: since.toISOString(),
        limit: String(Math.max(1, Math.min(traceId ? 1000 : 100, limit ?? (traceId ? 1000 : 60)))),
      };
      if (projectId) {
        where.push("project_id = {projectId:String}");
        params.projectId = projectId;
      }
      if (until) {
        where.push("ts <= parseDateTime64BestEffort({until:String}, 3, 'UTC')");
        params.until = until.toISOString();
      }
      if (traceId) {
        where.push("trace_id = {traceId:String}");
        params.traceId = traceId;
      } else {
        if (serviceId) {
          where.push("service_id = {serviceId:String}");
          params.serviceId = serviceId;
        } else if (serviceIds && serviceIds.length > 0) {
          where.push("has(splitByChar(',', {serviceIds:String}), service_id)");
          params.serviceIds = serviceIds.join(",");
        }
        if (minDuration !== undefined && minDuration > 0) {
          where.push("duration_ms >= {min:Float64}");
          params.min = String(minDuration);
        }
        if (route) {
          where.push("route = {route:String}");
          params.route = route;
        }
        if (commitSha) {
          where.push("startsWith(lower(commit_sha), lower({commitSha:String}))");
          params.commitSha = commitSha;
        }
        if (errorOnly) {
          where.push("(error = 1 OR status_code >= 500)");
        }
      }
      const rows = await queryJson<{
        traceId: string;
        spanId: string;
        parentId: string;
        serviceId: string;
        serviceName: string;
        parentServiceId: string;
        spanKind: string;
        statusCode: number;
        name: string;
        route: string;
        durationMs: number;
        error: number;
        commit: string;
        attributes: Record<string, string> | null;
        events: string;
        startMs: number;
      }>(
        `SELECT trace_id AS traceId, span_id AS spanId, parent_id AS parentId,
          service_id AS serviceId, service_name AS serviceName, parent_service_id AS parentServiceId,
          span_kind AS spanKind, status_code AS statusCode, name, route,
          duration_ms AS durationMs, error, commit_sha AS commit,
          attributes, events,
          toFloat64(toUnixTimestamp64Milli(ts)) AS startMs
        FROM ${db}.sf_traces FINAL
        WHERE ${where.join(" AND ")}
        ORDER BY ts ${traceId ? "ASC" : "DESC"}
        LIMIT {limit:UInt32}`,
        params,
        true,
      );
      return rows.map((r) => {
        let parsedEvents: TraceSpanEvent[] | undefined;
        if (r.events) {
          try {
            const arr = JSON.parse(r.events);
            if (Array.isArray(arr)) parsedEvents = arr as TraceSpanEvent[];
          } catch {
            // ignore malformed historical event blob
          }
        }
        return {
          traceId: r.traceId,
          spanId: r.spanId,
          parentId: r.parentId,
          serviceId: r.serviceId,
          serviceName: r.serviceName || undefined,
          parentServiceId: r.parentServiceId || undefined,
          spanKind: r.spanKind || undefined,
          statusCode: r.statusCode > 0 ? r.statusCode : undefined,
          name: r.name,
          route: r.route,
          durationMs: Number(r.durationMs),
          error: Number(r.error),
          commit: r.commit,
          startMs: Number(r.startMs),
          ...(r.attributes && Object.keys(r.attributes).length ? { attributes: r.attributes } : {}),
          ...(parsedEvents?.length ? { events: parsedEvents } : {}),
        };
      });
    },

    async queryTraceWaterfall({ orgId, projectId, traceId, since }) {
      const lookback = since ?? new Date(Date.now() - 30 * 86_400_000);
      const [spans, logRows] = await Promise.all([
        this.querySpans({ orgId, projectId, traceId, since: lookback, limit: 1000 }),
        queryJson<{
          id: string;
          timestamp: string;
          level: string;
          provider: string;
          service_id: string;
          service_name: string;
          deployment_id: string;
          route_pattern: string;
          method: string;
          status_code: number;
          duration_ms: number | null;
          message: string;
          trace_id: string;
          span_id: string;
          commit_sha: string;
          fingerprint: string;
        }>(
          `SELECT id, formatDateTime(ts, '%Y-%m-%dT%H:%i:%S.%fZ', 'UTC') AS timestamp,
            level, provider, service_id, service_name, deployment_id,
            route_pattern, method, status_code, duration_ms, message,
            trace_id, span_id, commit_sha, fingerprint
          FROM ${db}.sf_logs FINAL
          WHERE org_id = {orgId:String} AND expires_at > now()
            AND ts >= parseDateTime64BestEffort({since:String}, 3, 'UTC')
            AND (trace_id = {traceId:String} OR positionCaseInsensitive(message, {traceId:String}) > 0)
            ${projectId ? "AND project_id = {projectId:String}" : ""}
          ORDER BY ts ASC LIMIT 200`,
          {
            orgId,
            traceId,
            since: lookback.toISOString(),
            ...(projectId ? { projectId } : {}),
          },
        ).catch(() => []),
      ]);
      const bySpan = new Map(spans.map((s) => [s.spanId, s]));
      const enrichedSpans = spans.map((s) => {
        if (!s.parentServiceId && s.parentId) {
          const parent = bySpan.get(s.parentId);
          if (parent) return { ...s, parentServiceId: parent.serviceId };
        }
        return s;
      });
      const logs: QueriedLogRow[] = logRows.map((r) => ({
        id: r.id,
        timestamp: r.timestamp.replace(/(\.\d{3})\d+Z$/, "$1Z"),
        level: r.level === "error" ? "error" : r.level === "warn" ? "warn" : "info",
        provider: r.provider as ProviderId,
        serviceId: r.service_id,
        serviceName: r.service_name,
        deploymentId: r.deployment_id || null,
        routePattern: r.route_pattern || null,
        method: r.method || null,
        statusCode: r.status_code > 0 ? r.status_code : null,
        durationMs: typeof r.duration_ms === "number" ? Number(r.duration_ms.toFixed(1)) : null,
        message: r.message,
        traceId: r.trace_id || traceId,
        spanId: r.span_id || null,
        commitSha: r.commit_sha || null,
        fingerprint: r.fingerprint || null,
      }));
      return { spans: enrichedSpans, logs };
    },

    async queryErrorClusters(args): Promise<LogErrorCluster[]> {
      if (!baseUrl) return [];
      const limit = Math.max(1, Math.min(50, args.limit ?? 15));
      const where = [
        "org_id = {orgId:String}",
        "expires_at > now()",
        "ts >= parseDateTime64BestEffort({since:String}, 3, 'UTC')",
        args.level === "warn"
          ? "level = 'warn'"
          : args.level === "error"
            ? "level = 'error'"
            : "level IN ('error', 'warn')",
      ];
      const params: Record<string, string> = {
        orgId: args.orgId,
        since: args.since.toISOString(),
        limit: String(limit),
      };
      if (args.until) {
        where.push("ts <= parseDateTime64BestEffort({until:String}, 3, 'UTC')");
        params.until = args.until.toISOString();
      }
      if (args.serviceId) {
        where.push("service_id = {serviceId:String}");
        params.serviceId = args.serviceId;
      } else if (args.serviceIds && args.serviceIds.length > 0 && args.projectId) {
        where.push(
          "(project_id = {projectId:String} OR has(splitByChar(',', {serviceIds:String}), service_id))",
        );
        params.projectId = args.projectId;
        params.serviceIds = args.serviceIds.join(",");
      } else if (args.serviceIds && args.serviceIds.length > 0) {
        where.push("has(splitByChar(',', {serviceIds:String}), service_id)");
        params.serviceIds = args.serviceIds.join(",");
      } else if (args.projectId) {
        where.push("project_id = {projectId:String}");
        params.projectId = args.projectId;
      }
      const rows = await queryJson<{
        fp: string;
        sample_msg: string;
        lvl: string;
        cnt: number;
        svc_ids: string[];
        svc_names: string[];
        route: string;
        first_seen: string;
        last_seen: string;
        trace_id: string;
        commit_sha: string;
      }>(
        `SELECT
          if(fingerprint != '', fingerprint, left(lower(message), 64)) AS fp,
          anyLast(substring(message, 1, 320)) AS sample_msg,
          if(countIf(level = 'error') > 0, 'error', 'warn') AS lvl,
          toUInt64(count()) AS cnt,
          groupUniqArray(8)(service_id) AS svc_ids,
          groupUniqArray(8)(service_name) AS svc_names,
          anyIf(route_pattern, route_pattern != '') AS route,
          formatDateTime(min(ts), '%Y-%m-%dT%H:%i:%SZ', 'UTC') AS first_seen,
          formatDateTime(max(ts), '%Y-%m-%dT%H:%i:%SZ', 'UTC') AS last_seen,
          anyIf(trace_id, trace_id != '') AS trace_id,
          anyIf(commit_sha, commit_sha != '') AS commit_sha
        FROM ${db}.sf_logs FINAL
        WHERE ${where.join(" AND ")}
        GROUP BY fp
        ORDER BY (lvl = 'error') DESC, cnt DESC, last_seen DESC
        LIMIT {limit:UInt32}`,
        params,
      );
      return rows.map((r) => ({
        fingerprint: r.fp,
        sampleMessage: r.sample_msg,
        level: r.lvl === "warn" ? "warn" : "error",
        count: Number(r.cnt ?? 0),
        serviceIds: Array.isArray(r.svc_ids) ? r.svc_ids : [],
        serviceNames: Array.isArray(r.svc_names) ? r.svc_names : [],
        routePattern: r.route || null,
        firstSeen: r.first_seen,
        lastSeen: r.last_seen,
        sampleTraceId: r.trace_id || null,
        sampleCommitSha: r.commit_sha || null,
      }));
    },

    async queryCrossServiceEdges({ orgId, projectId, since, limit }): Promise<CrossServiceEdgeStat[]> {
      if (!baseUrl) return [];
      const params: Record<string, string> = {
        orgId,
        since: since.toISOString(),
        limit: String(Math.max(1, Math.min(100, limit ?? 50))),
      };
      if (projectId) params.projectId = projectId;
      const projectClause = projectId ? "AND project_id = {projectId:String}" : "";
      const rows = await queryJson<{
        src: string;
        dst: string;
        cnt: number;
        errs: number;
        p95: number | null;
      }>(
        `WITH scoped AS (
          SELECT trace_id, span_id, parent_id, service_id, duration_ms, error, status_code
          FROM ${db}.sf_traces FINAL
          WHERE org_id = {orgId:String} ${projectClause} AND expires_at > now()
            AND ts >= parseDateTime64BestEffort({since:String}, 3, 'UTC')
        )
        SELECT
          p.service_id AS src,
          c.service_id AS dst,
          toUInt64(count()) AS cnt,
          toUInt64(countIf(c.error = 1 OR c.status_code >= 500)) AS errs,
          round(quantile(0.95)(c.duration_ms), 2) AS p95
        FROM scoped c
        INNER JOIN scoped p ON c.trace_id = p.trace_id AND c.parent_id = p.span_id
        WHERE c.parent_id != '' AND p.service_id != c.service_id
        GROUP BY src, dst
        ORDER BY cnt DESC
        LIMIT {limit:UInt32}`,
        params,
      ).catch(() => []);
      return rows.map((r) => ({
        sourceServiceId: r.src,
        targetServiceId: r.dst,
        callCount: Number(r.cnt ?? 0),
        errorCount: Number(r.errs ?? 0),
        p95Ms: typeof r.p95 === "number" && Number.isFinite(r.p95) ? r.p95 : null,
      }));
    },

    async customSearch(args): Promise<CustomTelemetrySearchResult> {
      if (!baseUrl) {
        return {
          dataset: args.query.dataset,
          mode: args.query.groupBy.length || args.query.metrics.length ? "grouped" : "rows",
          windowHours: args.query.hours,
          rowCount: 0,
          rows: [],
        };
      }
      const maxDays = Math.max(1, Math.min(30, args.maxRetentionDays ?? 30));
      const hours = Math.max(1, Math.min(maxDays * 24, args.query.hours));
      const until = new Date();
      const since = new Date(until.getTime() - hours * 3_600_000);
      const { sql, params, mode } = buildCustomSearchSql(db, {
        orgId: args.orgId,
        projectId: args.projectId,
        serviceIds: args.serviceIds,
        query: { ...args.query, hours },
        since,
        until,
      });
      const rows = await queryJson<Record<string, unknown>>(sql, params, true);
      return {
        dataset: args.query.dataset,
        mode,
        windowHours: hours,
        rowCount: rows.length,
        rows,
      };
    },

    async queryLogs(args): Promise<QueriedLogRow[]> {
      if (!baseUrl) return [];
      const limit = Math.max(1, Math.min(500, args.limit ?? 150));
      const offset = Math.max(0, Math.floor(args.offset ?? 0));
      const where = [
        "org_id = {orgId:String}",
        "ts >= parseDateTime64BestEffort({since:String}, 3, 'UTC')",
        "expires_at > now()",
      ];
      const params: Record<string, string> = {
        orgId: args.orgId,
        since: args.since.toISOString(),
        limit: String(limit),
        offset: String(offset),
      };

      if (args.until) {
        where.push("ts <= parseDateTime64BestEffort({until:String}, 3, 'UTC')");
        params.until = args.until.toISOString();
      }
      if (args.serviceId) {
        where.push("service_id = {serviceId:String}");
        params.serviceId = args.serviceId;
      } else if (args.serviceIds && args.serviceIds.length > 0 && args.projectId) {
        where.push(
          "(project_id = {projectId:String} OR has(splitByChar(',', {serviceIds:String}), service_id))",
        );
        params.projectId = args.projectId;
        params.serviceIds = args.serviceIds.join(",");
      } else if (args.serviceIds && args.serviceIds.length > 0) {
        where.push("has(splitByChar(',', {serviceIds:String}), service_id)");
        params.serviceIds = args.serviceIds.join(",");
      } else if (args.projectId) {
        where.push("project_id = {projectId:String}");
        params.projectId = args.projectId;
      }
      if (args.provider) {
        where.push("provider = {provider:String}");
        params.provider = args.provider;
      }
      if (args.level) {
        where.push("level = {level:String}");
        params.level = args.level;
      }
      if (args.statusClass === "2xx") {
        where.push("status_code >= 200 AND status_code < 300");
      } else if (args.statusClass === "3xx") {
        where.push("status_code >= 300 AND status_code < 400");
      } else if (args.statusClass === "4xx") {
        where.push("status_code >= 400 AND status_code < 500");
      } else if (args.statusClass === "5xx") {
        where.push("status_code >= 500");
      }
      if (args.routePattern) {
        where.push("route_pattern = {routePattern:String}");
        params.routePattern = args.routePattern;
      }
      if (args.field) {
        where.push(
          "JSONExtractRaw(message, {field:String}) != '' AND (JSONExtractString(message, {field:String}) = {fieldValue:String} OR JSONExtractRaw(message, {field:String}) = {fieldValue:String})",
        );
        params.field = args.field;
        params.fieldValue = args.value ?? "";
      }
      if (args.minStatus !== undefined) {
        where.push("status_code >= {minCode:UInt16}");
        params.minCode = String(args.minStatus);
      }
      if (args.minDuration !== undefined) {
        where.push("duration_ms >= {minMs:Float64}");
        params.minMs = String(args.minDuration);
      }
      if (args.search?.trim()) {
        where.push(
          "(trace_id = {search:String} OR position(lower(message), lower({search:String})) > 0 OR positionCaseInsensitive(service_name, {search:String}) > 0 OR positionCaseInsensitive(route_pattern, {search:String}) > 0)",
        );
        params.search = args.search.trim();
      }

      if (args.histogram) {
        const buckets = await queryJson<{ time: number; count: number }>(
          `
          SELECT toFloat64(intDiv(toUnixTimestamp(ts), {step:UInt32}) * {step:UInt32}) * 1000 AS time,
            toFloat64(count()) AS count FROM ${db}.sf_logs FINAL
          WHERE ${where.join(" AND ")} GROUP BY time ORDER BY time LIMIT 240`,
          { ...params, step: String(args.bucketSeconds ?? 3600) },
          true,
        );
        args.histogram.push(...buckets);
      }
      const sql = `
        SELECT
          id,
          formatDateTime(ts, '%Y-%m-%dT%H:%i:%S.%fZ', 'UTC') AS timestamp,
          level,
          provider,
          service_id,
          service_name,
          deployment_id,
          route_pattern,
          method,
          status_code,
          duration_ms,
          message,
          trace_id,
          span_id,
          commit_sha,
          fingerprint
        FROM ${db}.sf_logs FINAL
        WHERE ${where.join(" AND ")}
        ORDER BY ts DESC
        LIMIT {limit:UInt32}
        OFFSET {offset:UInt32}
      `;

      const rows = await queryJson<{
        id: string;
        timestamp: string;
        level: string;
        provider: string;
        service_id: string;
        service_name: string;
        deployment_id: string;
        route_pattern: string;
        method: string;
        status_code: number;
        duration_ms: number | null;
        message: string;
        trace_id: string;
        span_id: string;
        commit_sha: string;
        fingerprint: string;
      }>(sql, params, Boolean(args.histogram));

      return rows.map((r) => ({
        id: r.id,
        timestamp: r.timestamp.replace(/(\.\d{3})\d+Z$/, "$1Z"),
        level: r.level === "error" ? "error" : r.level === "warn" ? "warn" : "info",
        provider: r.provider as ProviderId,
        serviceId: r.service_id,
        serviceName: r.service_name,
        deploymentId: r.deployment_id || null,
        routePattern: r.route_pattern || null,
        method: r.method || null,
        statusCode: r.status_code > 0 ? r.status_code : null,
        durationMs: typeof r.duration_ms === "number" ? Number(r.duration_ms.toFixed(1)) : null,
        message: r.message,
        traceId: r.trace_id || null,
        spanId: r.span_id || null,
        commitSha: r.commit_sha || null,
        fingerprint: r.fingerprint || null,
      }));
    },

    async queryLogsPage(args): Promise<PaginatedLogsResult> {
      if (!baseUrl) {
        return { items: [], total: 0, countsByLevel: { all: 0, info: 0, warn: 0, error: 0 } };
      }
      const baseWhere = [
        "org_id = {orgId:String}",
        "ts >= parseDateTime64BestEffort({since:String}, 3, 'UTC')",
        "expires_at > now()",
      ];
      const countParams: Record<string, string> = {
        orgId: args.orgId,
        since: args.since.toISOString(),
      };
      if (args.until) {
        baseWhere.push("ts <= parseDateTime64BestEffort({until:String}, 3, 'UTC')");
        countParams.until = args.until.toISOString();
      }
      if (args.serviceId) {
        baseWhere.push("service_id = {serviceId:String}");
        countParams.serviceId = args.serviceId;
      } else if (args.serviceIds && args.serviceIds.length > 0 && args.projectId) {
        baseWhere.push(
          "(project_id = {projectId:String} OR has(splitByChar(',', {serviceIds:String}), service_id))",
        );
        countParams.projectId = args.projectId;
        countParams.serviceIds = args.serviceIds.join(",");
      } else if (args.serviceIds && args.serviceIds.length > 0) {
        baseWhere.push("has(splitByChar(',', {serviceIds:String}), service_id)");
        countParams.serviceIds = args.serviceIds.join(",");
      } else if (args.projectId) {
        baseWhere.push("project_id = {projectId:String}");
        countParams.projectId = args.projectId;
      }
      if (args.provider) {
        baseWhere.push("provider = {provider:String}");
        countParams.provider = args.provider;
      }
      if (args.statusClass === "2xx") {
        baseWhere.push("status_code >= 200 AND status_code < 300");
      } else if (args.statusClass === "3xx") {
        baseWhere.push("status_code >= 300 AND status_code < 400");
      } else if (args.statusClass === "4xx") {
        baseWhere.push("status_code >= 400 AND status_code < 500");
      } else if (args.statusClass === "5xx") {
        baseWhere.push("status_code >= 500");
      }
      if (args.routePattern) {
        baseWhere.push("route_pattern = {routePattern:String}");
        countParams.routePattern = args.routePattern;
      }
      if (args.search?.trim()) {
        baseWhere.push(
          "(trace_id = {search:String} OR position(lower(message), lower({search:String})) > 0 OR positionCaseInsensitive(service_name, {search:String}) > 0 OR positionCaseInsensitive(route_pattern, {search:String}) > 0)",
        );
        countParams.search = args.search.trim();
      }

      const [items, levelRows] = await Promise.all([
        this.queryLogs(args),
        queryJson<{
          all_cnt: number;
          info_cnt: number;
          warn_cnt: number;
          error_cnt: number;
        }>(
          `
          SELECT
            toUInt64(count()) AS all_cnt,
            toUInt64(countIf(level = 'info')) AS info_cnt,
            toUInt64(countIf(level = 'warn')) AS warn_cnt,
            toUInt64(countIf(level = 'error')) AS error_cnt
          FROM ${db}.sf_logs FINAL
          WHERE ${baseWhere.join(" AND ")}
          `,
          countParams,
        ),
      ]);

      const agg = levelRows[0];
      const countsByLevel = {
        all: Number(agg?.all_cnt ?? 0),
        info: Number(agg?.info_cnt ?? 0),
        warn: Number(agg?.warn_cnt ?? 0),
        error: Number(agg?.error_cnt ?? 0),
      };
      const total = args.level ? countsByLevel[args.level] : countsByLevel.all;
      return { items, total, countsByLevel };
    },

    async queryDataCoverage(args): Promise<{ earliestAt: Date | null }> {
      if (!baseUrl) return { earliestAt: null };
      const where = ["org_id = {orgId:String}", "expires_at > now()"];
      const params: Record<string, string> = { orgId: args.orgId };
      if (args.serviceIds && args.serviceIds.length > 0 && args.projectId) {
        where.push(
          "(project_id = {projectId:String} OR has(splitByChar(',', {serviceIds:String}), service_id))",
        );
        params.projectId = args.projectId;
        params.serviceIds = args.serviceIds.join(",");
      } else if (args.serviceIds && args.serviceIds.length > 0) {
        where.push("has(splitByChar(',', {serviceIds:String}), service_id)");
        params.serviceIds = args.serviceIds.join(",");
      } else if (args.projectId) {
        where.push("project_id = {projectId:String}");
        params.projectId = args.projectId;
      }

      const [logRows, routeRows] = await Promise.all([
        queryJson<{ min_ms: number }>(
          `SELECT toUnixTimestamp64Milli(min(ts)) AS min_ms FROM ${db}.sf_logs WHERE ${where.join(" AND ")}`,
          params,
        ).catch(() => []),
        queryJson<{ min_ms: number }>(
          `SELECT toUnixTimestamp64Milli(min(ts)) AS min_ms FROM ${db}.sf_http_route_events WHERE ${where.join(" AND ")}`,
          params,
        ).catch(() => []),
      ]);

      const candidates = [Number(logRows[0]?.min_ms ?? 0), Number(routeRows[0]?.min_ms ?? 0)].filter(
        (ms) => Number.isFinite(ms) && ms > Date.UTC(2015, 0, 1),
      );
      if (candidates.length === 0) return { earliestAt: null };
      return { earliestAt: new Date(Math.min(...candidates)) };
    },

    async deleteProjectData(args): Promise<void> {
      if (!baseUrl) return;
      const params: Record<string, string> = {
        orgId: args.orgId,
        projectId: args.projectId,
      };
      let scopeClause = "project_id = {projectId:String}";
      if (args.exclusiveServiceIds && args.exclusiveServiceIds.length > 0) {
        scopeClause =
          "(project_id = {projectId:String} OR has(splitByChar(',', {serviceIds:String}), service_id))";
        params.serviceIds = args.exclusiveServiceIds.join(",");
      }
      const where = `org_id = {orgId:String} AND ${scopeClause}`;
      await Promise.allSettled([
        exec(`ALTER TABLE ${db}.sf_logs DELETE WHERE ${where}`, { database: db, params }),
        exec(`ALTER TABLE ${db}.sf_http_route_events DELETE WHERE ${where}`, {
          database: db,
          params,
        }),
        exec(`ALTER TABLE ${db}.sf_traces DELETE WHERE ${where}`, { database: db, params }),
      ]);
    },

    async queryRouteStats(args): Promise<QueriedRouteStat[]> {
      if (!baseUrl) return [];
      const limit = Math.max(1, Math.min(100, args.limit ?? 50));
      const baseWhere = ["org_id = {orgId:String}", "expires_at > now()"];
      const params: Record<string, string> = {
        orgId: args.orgId,
        since: args.since.toISOString(),
        until: args.until.toISOString(),
        baselineSince: args.baselineSince.toISOString(),
        limit: String(limit),
      };

      if (args.serviceIds && args.serviceIds.length > 0) {
        baseWhere.push("has(splitByChar(',', {serviceIds:String}), service_id)");
        params.serviceIds = args.serviceIds.join(",");
      }

      const sql = `
        WITH current_stats AS (
          SELECT
            service_id,
            any(provider) AS provider,
            method,
            route_pattern,
            toUInt32(count()) AS request_count,
            toUInt32(countIf(status_code >= 200 AND status_code < 400)) AS count_2xx,
            toUInt32(countIf(status_code >= 400 AND status_code < 500)) AS count_4xx,
            toUInt32(countIf(status_code >= 500)) AS count_5xx,
            quantileIf(0.50)(duration_ms, duration_ms IS NOT NULL) AS p50_ms,
            quantileIf(0.95)(duration_ms, duration_ms IS NOT NULL) AS p95_ms,
            quantileIf(0.99)(duration_ms, duration_ms IS NOT NULL) AS p99_ms
          FROM ${db}.sf_http_route_events
          WHERE ${baseWhere.join(" AND ")}
            AND ts >= parseDateTime64BestEffort({since:String}, 3, 'UTC')
            AND ts <= parseDateTime64BestEffort({until:String}, 3, 'UTC')
          GROUP BY service_id, method, route_pattern
        ),
        baseline_stats AS (
          SELECT
            service_id,
            method,
            route_pattern,
            quantileIf(0.95)(duration_ms, duration_ms IS NOT NULL) AS baseline_p95_ms
          FROM ${db}.sf_http_route_events
          WHERE ${baseWhere.join(" AND ")}
            AND ts >= parseDateTime64BestEffort({baselineSince:String}, 3, 'UTC')
            AND ts < parseDateTime64BestEffort({since:String}, 3, 'UTC')
          GROUP BY service_id, method, route_pattern
        )
        SELECT
          c.service_id AS service_id,
          c.provider AS provider,
          c.method AS method,
          c.route_pattern AS route_pattern,
          c.request_count AS request_count,
          c.count_2xx AS count_2xx,
          c.count_4xx AS count_4xx,
          c.count_5xx AS count_5xx,
          c.p50_ms AS p50_ms,
          c.p95_ms AS p95_ms,
          c.p99_ms AS p99_ms,
          b.baseline_p95_ms AS baseline_p95_ms
        FROM current_stats c
        LEFT JOIN baseline_stats b
          ON c.service_id = b.service_id
          AND c.method = b.method
          AND c.route_pattern = b.route_pattern
        ORDER BY c.count_5xx DESC, coalesce(c.p95_ms, 0) DESC, c.request_count DESC
        LIMIT {limit:UInt32}
      `;

      const rows = await queryJson<{
        service_id: string;
        provider: string;
        method: string;
        route_pattern: string;
        request_count: number;
        count_2xx: number;
        count_4xx: number;
        count_5xx: number;
        p50_ms: number | null;
        p95_ms: number | null;
        p99_ms: number | null;
        baseline_p95_ms: number | null;
      }>(sql, params);

      const safeNum = (v: unknown): number | null =>
        typeof v === "number" && Number.isFinite(v) ? Number(v.toFixed(1)) : null;

      const LONG_LIVED_ROUTE_RE =
        /(?:^|\/)(?:inngest|stream|sse|events|ws|websocket|mcp)(?:$|\/)/i;

      return rows.map((r) => {
        const p95 = safeNum(r.p95_ms);
        const baseP95 = safeNum(r.baseline_p95_ms);
        const deltaPct =
          p95 !== null && baseP95 !== null && baseP95 > 5
            ? Math.round(((p95 - baseP95) / baseP95) * 100)
            : null;
        const highErrorRate = Boolean(
          r.request_count >= 5 && r.count_5xx / r.request_count >= 0.05,
        );
        const isLongLived = LONG_LIVED_ROUTE_RE.test(r.route_pattern);
        const latencyRegressed = Boolean(
          !isLongLived &&
            ((p95 !== null && p95 >= 500 && deltaPct !== null && deltaPct >= 150) ||
              (p95 !== null && p95 >= 1500)),
        );
        const isRegressed = Boolean(
          latencyRegressed || highErrorRate || (isLongLived && r.count_5xx >= 3),
        );

        return {
          serviceId: r.service_id,
          provider: r.provider as ProviderId,
          method: r.method,
          routePattern: r.route_pattern,
          requestCount: Number(r.request_count ?? 0),
          count2xx: Number(r.count_2xx ?? 0),
          count4xx: Number(r.count_4xx ?? 0),
          count5xx: Number(r.count_5xx ?? 0),
          p50Ms: safeNum(r.p50_ms),
          p95Ms: p95,
          p99Ms: safeNum(r.p99_ms),
          baselineP95Ms: baseP95,
          p95DeltaPct: deltaPct,
          isRegressed,
        };
      });
    },

    async queryHttpBuckets(args): Promise<QueriedHttpBucket[]> {
      if (!baseUrl) return [];
      const bucketSec = Math.max(60, Math.round(args.bucketSeconds));
      const where = [
        "org_id = {orgId:String}",
        "expires_at > now()",
        "ts >= parseDateTime64BestEffort({since:String}, 3, 'UTC')",
        "ts <= parseDateTime64BestEffort({until:String}, 3, 'UTC')",
      ];
      const params: Record<string, string> = {
        orgId: args.orgId,
        since: args.since.toISOString(),
        until: args.until.toISOString(),
        bucketSec: String(bucketSec),
      };
      if (args.serviceIds && args.serviceIds.length > 0) {
        where.push("has(splitByChar(',', {serviceIds:String}), service_id)");
        params.serviceIds = args.serviceIds.join(",");
      }

      const sql = `
        SELECT
          toUnixTimestamp(toStartOfInterval(ts, INTERVAL {bucketSec:UInt32} SECOND)) * 1000 AS bucket_ms,
          toUInt32(count()) AS requests,
          toUInt32(countIf(status_code >= 200 AND status_code < 400)) AS count_2xx,
          toUInt32(countIf(status_code >= 400 AND status_code < 500)) AS count_4xx,
          toUInt32(countIf(status_code >= 500)) AS count_5xx,
          quantileIf(0.50)(duration_ms, duration_ms IS NOT NULL) AS p50_ms,
          quantileIf(0.95)(duration_ms, duration_ms IS NOT NULL) AS p95_ms,
          quantileIf(0.99)(duration_ms, duration_ms IS NOT NULL) AS p99_ms
        FROM ${db}.sf_http_route_events
        WHERE ${where.join(" AND ")}
        GROUP BY bucket_ms
        ORDER BY bucket_ms ASC
      `;

      const rows = await queryJson<{
        bucket_ms: number;
        requests: number;
        count_2xx: number;
        count_4xx: number;
        count_5xx: number;
        p50_ms: number | null;
        p95_ms: number | null;
        p99_ms: number | null;
      }>(sql, params);

      const safeNum = (v: unknown): number | null =>
        typeof v === "number" && Number.isFinite(v) ? Number(v.toFixed(1)) : null;

      return rows.map((r) => ({
        bucketMs: Number(r.bucket_ms),
        requests: Number(r.requests ?? 0),
        count2xx: Number(r.count_2xx ?? 0),
        count4xx: Number(r.count_4xx ?? 0),
        count5xx: Number(r.count_5xx ?? 0),
        p50Ms: safeNum(r.p50_ms),
        p95Ms: safeNum(r.p95_ms),
        p99Ms: safeNum(r.p99_ms),
      }));
    },
  };
}
