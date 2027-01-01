import type { TraceSpan, ProviderId } from "@stepfield/contracts";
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
    projectId: string;
    serviceId: string;
    traceId?: string;
    since: Date;
    route?: string;
    minDuration?: number;
  }): Promise<TraceSpan[]>;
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
    opts?: { database?: string; params?: Record<string, string>; body?: string; timeoutMs?: number },
  ): Promise<Response> {
    const qs = new URLSearchParams();
    if (opts?.database) qs.set("database", opts.database);
    if (opts?.params) {
      for (const [k, v] of Object.entries(opts.params)) {
        qs.set(`param_${k}`, v);
      }
    }
    if (opts?.body !== undefined) {
      qs.set("query", sql);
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
      timeoutMs: 6000,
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
        trace_id String, span_id String, parent_id String, name String, route String,
        duration_ms Float64, error UInt8, commit_sha String,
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
      return r1.ok && r2.ok && r3.ok;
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
            trace_id: s.traceId,
            span_id: s.spanId,
            parent_id: s.parentId,
            name: s.name,
            route: s.route,
            duration_ms: s.durationMs,
            error: s.error,
            commit_sha: s.commit,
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

    async querySpans({ orgId, projectId, serviceId, traceId, since, route, minDuration }) {
      // Selecting a trace expands it across services within the current project only.
      const filter = traceId
        ? "trace_id={traceId:String}"
        : `service_id={serviceId:String} AND duration_ms >= {min:Float64} ${route ? "AND route={route:String}" : ""}`;
      return queryJson<TraceSpan>(
        `SELECT trace_id AS traceId, span_id AS spanId, parent_id AS parentId,
          service_id AS serviceId, name, route, duration_ms AS durationMs, error, commit_sha AS commit,
          toFloat64(toUnixTimestamp64Milli(ts)) AS startMs
        FROM ${db}.sf_traces FINAL
        WHERE org_id={orgId:String} AND project_id={projectId:String} AND expires_at>now()
          AND ts>=parseDateTime64BestEffort({since:String},3,'UTC') AND ${filter}
        ORDER BY ts ${traceId ? "ASC LIMIT 1000" : "DESC LIMIT 100"}`,
        {
          orgId,
          projectId,
          serviceId,
          traceId: traceId ?? "",
          since: since.toISOString(),
          route: route ?? "",
          min: String(minDuration ?? 0),
        },
        true,
      );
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
          "(positionCaseInsensitive(message, {search:String}) > 0 OR positionCaseInsensitive(service_name, {search:String}) > 0 OR positionCaseInsensitive(route_pattern, {search:String}) > 0)",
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
          message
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
          "(positionCaseInsensitive(message, {search:String}) > 0 OR positionCaseInsensitive(service_name, {search:String}) > 0 OR positionCaseInsensitive(route_pattern, {search:String}) > 0)",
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
