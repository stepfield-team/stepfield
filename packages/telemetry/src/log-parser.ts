import type { ProviderId } from "@stepfield/contracts";
import { redactSecrets } from "@stepfield/crypto";
import {
  computeExpiryDate,
  type NormalizedLogEvent,
  type NormalizedMetricPoint,
  type NormalizedRouteEvent,
  type RawProviderLogEntry,
} from "./schema";

export interface ParsedHttpLine {
  timestamp: Date;
  method: string;
  routePattern: string;
  statusCode: number;
  durationMs: number | null;
}

const VALID_METHODS = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
]);

const STATIC_EXT_RE =
  /\.(?:js|mjs|cjs|css|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|eot|otf|txt|xml|webmanifest)$/i;
const STATIC_PREFIX_RE =
  /^\/(?:_next\/static|_next\/image|assets|static|favicon\.ico|robots\.txt|sitemap\.xml)\b/i;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEX_ID_RE = /^[0-9a-f]{20,}$/i;
const NUMERIC_ID_RE = /^\d+$/;
const OPAQUE_TOKEN_RE =
  /^(?:[a-zA-Z0-9_-]{22,}|(?:usr|org|prj|srv|dep|con|inc|evt|req|tok|key)_[a-zA-Z0-9_-]{6,})$/;

/**
 * Normalizes raw HTTP paths into low-cardinality route patterns so per-endpoint
 * tables group dynamic IDs cleanly (e.g. `/filter?tag=a` -> `/filter`, `/items/42` -> `/items/:id`).
 */
export function normalizeRoutePattern(rawPath: string): string | null {
  if (!rawPath || typeof rawPath !== "string") return null;
  let path = rawPath.trim();
  if (!path) return null;

  if (/^https?:\/\//i.test(path)) {
    try {
      path = new URL(path).pathname;
    } catch {
      return null;
    }
  }

  const qIdx = path.indexOf("?");
  if (qIdx >= 0) path = path.slice(0, qIdx);
  const hIdx = path.indexOf("#");
  if (hIdx >= 0) path = path.slice(0, hIdx);

  if (!path.startsWith("/")) path = `/${path}`;
  path = path.replace(/\/{2,}/g, "/");
  if (path.length > 1 && path.endsWith("/")) {
    path = path.slice(0, -1);
  }

  if (STATIC_PREFIX_RE.test(path) || STATIC_EXT_RE.test(path)) {
    return null;
  }

  const segments = path.split("/").map((seg, idx) => {
    if (idx === 0 || !seg) return seg;
    if (/^<REDACTED>$|^\[REDACTED\]$/i.test(seg)) return ":slug";
    if (UUID_RE.test(seg)) return ":uuid";
    if (NUMERIC_ID_RE.test(seg)) return ":id";
    if (HEX_ID_RE.test(seg)) return ":id";
    if (OPAQUE_TOKEN_RE.test(seg)) return ":id";
    return seg;
  });

  const normalized = segments.join("/") || "/";
  return normalized.length > 120 ? `${normalized.slice(0, 117)}...` : normalized;
}

function parseDurationToMs(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0 && raw < 600_000) {
    return Number(raw.toFixed(1));
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    const msMatch = /^(\d+(?:\.\d+)?)\s*ms$/i.exec(trimmed);
    if (msMatch) return Number(parseFloat(msMatch[1]!).toFixed(1));
    const secMatch = /^(\d+(?:\.\d+)?)\s*s$/i.exec(trimmed);
    if (secMatch) return Number((parseFloat(secMatch[1]!) * 1000).toFixed(1));
    const num = Number(trimmed);
    if (Number.isFinite(num) && num >= 0 && num < 600_000) {
      return Number(num.toFixed(1));
    }
  }
  return null;
}

function tryParseJsonHttpLine(message: string, fallbackTimestamp: Date): ParsedHttpLine | null {
  const start = message.indexOf("{");
  const end = message.lastIndexOf("}");
  if (start < 0 || end <= start) return null;

  let obj: Record<string, unknown>;
  try {
    const parsed = JSON.parse(message.slice(start, end + 1));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    obj = parsed as Record<string, unknown>;
  } catch {
    return null;
  }

  const req = (obj.req && typeof obj.req === "object" ? obj.req : null) as Record<
    string,
    unknown
  > | null;
  const res = (obj.res && typeof obj.res === "object" ? obj.res : null) as Record<
    string,
    unknown
  > | null;

  const rawMethod = String(
    obj.method ?? obj.httpMethod ?? req?.method ?? obj.requestMethod ?? "",
  ).toUpperCase();
  if (!VALID_METHODS.has(rawMethod)) return null;

  const rawPath = String(
    obj.path ??
      obj.route ??
      obj.requestPath ??
      obj.url ??
      req?.url ??
      req?.path ??
      "",
  );
  const routePattern = normalizeRoutePattern(rawPath);
  if (!routePattern) return null;

  const rawStatus = Number(
    obj.status ??
      obj.statusCode ??
      obj.responseStatusCode ??
      res?.statusCode ??
      res?.status ??
      NaN,
  );
  if (!Number.isInteger(rawStatus) || rawStatus < 100 || rawStatus > 599) return null;

  const durationMs = parseDurationToMs(
    obj.durationMs ??
      obj.duration_ms ??
      obj.responseTime ??
      obj.latencyMs ??
      obj.latency_ms ??
      obj.elapsedMs ??
      obj.duration,
  );

  const rawTs = obj.ts ?? obj.timestamp ?? obj.time;
  let timestamp = fallbackTimestamp;
  if (typeof rawTs === "string" || typeof rawTs === "number") {
    const parsedTs = new Date(rawTs);
    if (!Number.isNaN(parsedTs.getTime())) timestamp = parsedTs;
  }

  return {
    timestamp,
    method: rawMethod,
    routePattern,
    statusCode: rawStatus,
    durationMs,
  };
}

const TEXT_HTTP_RE =
  /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+((?:https?:\/\/[^\s"']+)?\/[^\s"']*)(?:\s+HTTP\/[0-9.]+)?"?\s+(?:->\s*)?([1-5]\d{2})\b/i;
const TEXT_DURATION_RE = /\b(\d+(?:\.\d+)?)\s*(ms|s)\b/i;

function tryParseTextHttpLine(message: string, fallbackTimestamp: Date): ParsedHttpLine | null {
  const m = TEXT_HTTP_RE.exec(message);
  if (!m) return null;

  const method = m[1]!.toUpperCase();
  const routePattern = normalizeRoutePattern(m[2]!);
  if (!routePattern) return null;

  const statusCode = Number(m[3]);
  if (!Number.isInteger(statusCode) || statusCode < 100 || statusCode > 599) return null;

  const tail = message.slice(m.index + m[0].length);
  const durMatch = TEXT_DURATION_RE.exec(tail) ?? TEXT_DURATION_RE.exec(message);
  const durationMs = durMatch ? parseDurationToMs(`${durMatch[1]}${durMatch[2]}`) : null;

  return {
    timestamp: fallbackTimestamp,
    method,
    routePattern,
    statusCode,
    durationMs,
  };
}

export function parseHttpLogLine(message: string, fallbackTimestamp: Date): ParsedHttpLine | null {
  return tryParseJsonHttpLine(message, fallbackTimestamp) ?? tryParseTextHttpLine(message, fallbackTimestamp);
}

export function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return Number(sorted[0]!.toFixed(1));
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return Number(sorted[idx]!.toFixed(1));
}

function floorTo5MinUtc(dt: Date): number {
  const ms = dt.getTime();
  return Math.floor(ms / 300_000) * 300_000;
}

/**
 * Redacts secrets, assigns plan-derived per-row expiration (`expires_at`),
 * extracts HTTP route access events for ClickHouse, and builds 5-min VictoriaMetrics
 * HTTP rollups from raw provider logs.
 */
export function normalizeLogBatch(args: {
  logs: readonly RawProviderLogEntry[];
  orgId: string;
  projectId: string | null;
  serviceId: string;
  serviceName: string;
  serviceKind: string;
  provider: ProviderId;
  retentionDays: number;
}): {
  logEvents: NormalizedLogEvent[];
  routeEvents: NormalizedRouteEvent[];
  httpMetrics: NormalizedMetricPoint[];
} {
  const {
    logs,
    orgId,
    projectId,
    serviceId,
    serviceName,
    serviceKind,
    provider,
    retentionDays,
  } = args;

  const logEvents: NormalizedLogEvent[] = [];
  const routeEvents: NormalizedRouteEvent[] = [];

  type BucketAcc = {
    tsMs: number;
    requests: number;
    c2: number;
    c4: number;
    c5: number;
    durations: number[];
  };
  const httpBuckets = new Map<number, BucketAcc>();

  for (const raw of logs) {
    const rawMsg = raw.message?.trim();
    if (!rawMsg) continue;
    const redactedMessage = redactSecrets(rawMsg);
    const parsedDate = new Date(raw.timestamp);
    const ts = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
    const http = parseHttpLogLine(redactedMessage, ts);
    const eventTs = http?.timestamp ?? ts;
    const expiresAt = computeExpiryDate(eventTs, retentionDays);

    logEvents.push({
      id: raw.id,
      org_id: orgId,
      project_id: projectId ?? "",
      service_id: serviceId,
      provider,
      service_name: serviceName,
      deployment_id: raw.deploymentId ?? "",
      level: raw.level,
      route_pattern: http?.routePattern ?? "",
      method: http?.method ?? "",
      status_code: http?.statusCode ?? 0,
      duration_ms: http?.durationMs ?? null,
      message: redactedMessage.slice(0, 4096),
      ts: eventTs,
      expires_at: expiresAt,
    });

    if (http) {
      routeEvents.push({
        org_id: orgId,
        project_id: projectId ?? "",
        service_id: serviceId,
        provider,
        method: http.method,
        route_pattern: http.routePattern,
        status_code: http.statusCode,
        duration_ms: http.durationMs,
        ts: eventTs,
        expires_at: expiresAt,
      });

      const bucketMs = floorTo5MinUtc(eventTs);
      let acc = httpBuckets.get(bucketMs);
      if (!acc) {
        acc = { tsMs: bucketMs, requests: 0, c2: 0, c4: 0, c5: 0, durations: [] };
        httpBuckets.set(bucketMs, acc);
      }
      acc.requests++;
      if (http.statusCode >= 200 && http.statusCode < 400) acc.c2++;
      else if (http.statusCode >= 400 && http.statusCode < 500) acc.c4++;
      else if (http.statusCode >= 500) acc.c5++;
      if (http.durationMs !== null) acc.durations.push(http.durationMs);
    }
  }

  const httpMetrics: NormalizedMetricPoint[] = [];
  const baseLabels = {
    org_id: orgId,
    project_id: projectId ?? "",
    service_id: serviceId,
    provider,
    service_kind: serviceKind,
  };

  for (const acc of httpBuckets.values()) {
    acc.durations.sort((a, b) => a - b);
    httpMetrics.push(
      { metric: "sf_http_requests", value: acc.requests, timestampMs: acc.tsMs, labels: baseLabels },
      { metric: "sf_http_2xx", value: acc.c2, timestampMs: acc.tsMs, labels: baseLabels },
      { metric: "sf_http_4xx", value: acc.c4, timestampMs: acc.tsMs, labels: baseLabels },
      { metric: "sf_http_5xx", value: acc.c5, timestampMs: acc.tsMs, labels: baseLabels },
    );
    const p50 = percentile(acc.durations, 50);
    const p95 = percentile(acc.durations, 95);
    const p99 = percentile(acc.durations, 99);
    if (p50 !== null) {
      httpMetrics.push({ metric: "sf_http_latency_p50_ms", value: p50, timestampMs: acc.tsMs, labels: baseLabels });
    }
    if (p95 !== null) {
      httpMetrics.push({ metric: "sf_http_latency_p95_ms", value: p95, timestampMs: acc.tsMs, labels: baseLabels });
    }
    if (p99 !== null) {
      httpMetrics.push({ metric: "sf_http_latency_p99_ms", value: p99, timestampMs: acc.tsMs, labels: baseLabels });
    }
  }

  return { logEvents, routeEvents, httpMetrics };
}
