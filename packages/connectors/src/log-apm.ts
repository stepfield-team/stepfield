import type { ConnectorLogEntry } from "./types";

export interface ParsedHttpLogSample {
  timestamp: Date;
  method: string;
  routePattern: string;
  statusCode: number;
  durationMs: number | null;
}

export interface AggregatedEndpointBucket {
  method: string;
  routePattern: string;
  bucketStart: Date;
  requestCount: number;
  count2xx: number;
  count4xx: number;
  count5xx: number;
  p50Ms: number | null;
  p95Ms: number | null;
  p99Ms: number | null;
}

export interface AggregatedHttpBucket {
  bucketStart: Date;
  bucketEnd: Date;
  requests: number;
  count2xx: number;
  count4xx: number;
  count5xx: number;
  p50Ms: number | null;
  p95Ms: number | null;
  p99Ms: number | null;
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
const OPAQUE_TOKEN_RE = /^(?:[a-zA-Z0-9_-]{22,}|(?:usr|org|prj|srv|dep|con|inc|evt|req|tok|key)_[a-zA-Z0-9_-]{6,})$/;

/**
 * Normalizes raw HTTP paths into clean, low-cardinality route patterns so per-endpoint
 * APM tables group dynamic IDs cleanly (e.g. `/api/v1/projects/abc-123` -> `/api/v1/projects/:uuid`).
 * Returns `null` for noisy static assets.
 */
export function normalizeRoutePattern(rawPath: string): string | null {
  if (!rawPath || typeof rawPath !== "string") return null;
  let path = rawPath.trim();
  if (!path) return null;

  // Strip full URL origin if present
  if (/^https?:\/\//i.test(path)) {
    try {
      path = new URL(path).pathname;
    } catch {
      return null;
    }
  }

  // Strip query string and hash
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

function tryParseJsonHttpLine(
  message: string,
  fallbackTimestamp: Date,
): ParsedHttpLogSample | null {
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

// Matches Nginx/Traefik/Apache/Hono/Morgan/Uvicorn/FastAPI HTTP access lines:
//   "GET /api/v1/health HTTP/1.1" 200 42 12.4ms
//   <-- POST /api/v1/connections 400 995ms
//   INFO: 127.0.0.1 - "GET /items/42 HTTP/1.1" 200 OK
const TEXT_HTTP_RE =
  /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+((?:https?:\/\/[^\s"']+)?\/[^\s"']*)(?:\s+HTTP\/[0-9.]+)?"?\s+(?:->\s*)?([1-5]\d{2})\b/i;
const TEXT_DURATION_RE = /\b(\d+(?:\.\d+)?)\s*(ms|s)\b/i;

function tryParseTextHttpLine(
  message: string,
  fallbackTimestamp: Date,
): ParsedHttpLogSample | null {
  const m = TEXT_HTTP_RE.exec(message);
  if (!m) return null;

  const method = m[1]!.toUpperCase();
  const routePattern = normalizeRoutePattern(m[2]!);
  if (!routePattern) return null;

  const statusCode = Number(m[3]);
  if (!Number.isInteger(statusCode) || statusCode < 100 || statusCode > 599) return null;

  // Prefer duration appearing after the status code if present
  const tail = message.slice(m.index + m[0].length);
  const durMatch = TEXT_DURATION_RE.exec(tail) ?? TEXT_DURATION_RE.exec(message);
  const durationMs = durMatch
    ? parseDurationToMs(`${durMatch[1]}${durMatch[2]}`)
    : null;

  return {
    timestamp: fallbackTimestamp,
    method,
    routePattern,
    statusCode,
    durationMs,
  };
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

function floorToHourUtc(dt: Date): Date {
  return new Date(
    Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate(), dt.getUTCHours()),
  );
}

/**
 * Deterministic, strictly read-only Log-to-Endpoint APM parser.
 * Extracts normalized HTTP endpoint metrics and hourly HTTP rollups from redacted
 * container/runtime logs across Coolify, Vercel, Render, Railway, and Fly.io.
 */
export function parseLogEndpointMetrics(logs: readonly ConnectorLogEntry[]): {
  samples: ParsedHttpLogSample[];
  endpointBuckets: AggregatedEndpointBucket[];
  httpBuckets: AggregatedHttpBucket[];
} {
  const samples: ParsedHttpLogSample[] = [];

  for (const entry of logs) {
    if (!entry.message) continue;
    const rawTs = new Date(entry.timestamp);
    const ts = Number.isNaN(rawTs.getTime()) ? new Date() : rawTs;

    const parsed =
      tryParseJsonHttpLine(entry.message, ts) ?? tryParseTextHttpLine(entry.message, ts);
    if (parsed) {
      samples.push(parsed);
    }
  }

  type BucketAcc = {
    method: string;
    routePattern: string;
    bucketStart: Date;
    requestCount: number;
    count2xx: number;
    count4xx: number;
    count5xx: number;
    durations: number[];
  };

  type HttpAcc = {
    bucketStart: Date;
    requests: number;
    count2xx: number;
    count4xx: number;
    count5xx: number;
    durations: number[];
  };

  const epMap = new Map<string, BucketAcc>();
  const httpMap = new Map<string, HttpAcc>();

  for (const s of samples) {
    const bucketStart = floorToHourUtc(s.timestamp);
    const hourKey = bucketStart.toISOString();
    const epKey = `${hourKey}|${s.method}|${s.routePattern}`;

    let ep = epMap.get(epKey);
    if (!ep) {
      ep = {
        method: s.method,
        routePattern: s.routePattern,
        bucketStart,
        requestCount: 0,
        count2xx: 0,
        count4xx: 0,
        count5xx: 0,
        durations: [],
      };
      epMap.set(epKey, ep);
    }
    ep.requestCount++;
    if (s.statusCode >= 200 && s.statusCode < 400) ep.count2xx++;
    else if (s.statusCode >= 400 && s.statusCode < 500) ep.count4xx++;
    else if (s.statusCode >= 500) ep.count5xx++;
    if (s.durationMs !== null) ep.durations.push(s.durationMs);

    let hb = httpMap.get(hourKey);
    if (!hb) {
      hb = {
        bucketStart,
        requests: 0,
        count2xx: 0,
        count4xx: 0,
        count5xx: 0,
        durations: [],
      };
      httpMap.set(hourKey, hb);
    }
    hb.requests++;
    if (s.statusCode >= 200 && s.statusCode < 400) hb.count2xx++;
    else if (s.statusCode >= 400 && s.statusCode < 500) hb.count4xx++;
    else if (s.statusCode >= 500) hb.count5xx++;
    if (s.durationMs !== null) hb.durations.push(s.durationMs);
  }

  const endpointBuckets: AggregatedEndpointBucket[] = Array.from(epMap.values()).map((acc) => {
    acc.durations.sort((a, b) => a - b);
    return {
      method: acc.method,
      routePattern: acc.routePattern,
      bucketStart: acc.bucketStart,
      requestCount: acc.requestCount,
      count2xx: acc.count2xx,
      count4xx: acc.count4xx,
      count5xx: acc.count5xx,
      p50Ms: percentile(acc.durations, 50),
      p95Ms: percentile(acc.durations, 95),
      p99Ms: percentile(acc.durations, 99),
    };
  });

  const httpBuckets: AggregatedHttpBucket[] = Array.from(httpMap.values()).map((acc) => {
    acc.durations.sort((a, b) => a - b);
    return {
      bucketStart: acc.bucketStart,
      bucketEnd: new Date(acc.bucketStart.getTime() + 3_600_000),
      requests: acc.requests,
      count2xx: acc.count2xx,
      count4xx: acc.count4xx,
      count5xx: acc.count5xx,
      p50Ms: percentile(acc.durations, 50),
      p95Ms: percentile(acc.durations, 95),
      p99Ms: percentile(acc.durations, 99),
    };
  });

  return { samples, endpointBuckets, httpBuckets };
}
