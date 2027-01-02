import { createHash } from "node:crypto";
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

export interface PendingHttpRequest {
  method: string;
  routePattern: string;
  timestampMs: number;
}

export interface NormalizeLogBatchResult {
  logEvents: NormalizedLogEvent[];
  routeEvents: NormalizedRouteEvent[];
  httpMetrics: NormalizedMetricPoint[];
  pendingRequests: Record<string, PendingHttpRequest>;
  newSeenKeys: string[];
  duplicatesSkipped: number;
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
const SLUG_ID_RE = /^[a-z0-9][a-z0-9-]{2,}-(?:[a-z]?\d{2,}|[a-f0-9]{4,})$/i;
const MULTI_WORD_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+){2,}$/i;
const SIGNED_TOKEN_RE = /^[a-zA-Z0-9_-]{8,}(?:\.[a-zA-Z0-9_-]{8,})+$/;
const OPAQUE_TOKEN_RE =
  /^(?:[a-zA-Z0-9_-]{22,}|(?:usr|org|prj|srv|dep|con|inc|evt|req|tok|key)_[a-zA-Z0-9_-]{6,})$/;

const ANSI_ESCAPE_RE = /\u001B\[[0-9;]*[A-Za-z]/g;
const STREAM_PREFIX_RE = /^\[(build|runtime|stdout|stderr)\]\s*/i;
const DOCKER_TS_PREFIX_RE =
  /^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.(\d+))?(?:Z|[+-]\d{2}:?\d{2}))\s+/;
const CLF_TS_RE =
  /\[(\d{2})\/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\/(\d{4}):(\d{2}):(\d{2}):(\d{2})\s+([+-]\d{4})\]/i;
const BRACKET_TOD_RE = /^\[(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?\s*(AM|PM)?\]/i;
const POSITIONAL_ID_RE =
  /^(?:coolify-log|rw-build|rw-run|vercel-rt|vercel-ev|render-log|supa-log)-/;

const MONTHS: Readonly<Record<string, number>> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

const MIN_VALID_TS_MS = Date.UTC(2015, 0, 1);
const PENDING_TTL_MS = 180_000;
const PENDING_MAX_ENTRIES = 1000;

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
    if (SIGNED_TOKEN_RE.test(seg)) return ":token";
    if (SLUG_ID_RE.test(seg)) return ":slug";
    if (seg.length >= 14 && MULTI_WORD_SLUG_RE.test(seg)) return ":slug";
    if (OPAQUE_TOKEN_RE.test(seg)) return ":id";
    return seg;
  });

  const normalized = segments.join("/") || "/";
  return normalized.length > 120 ? `${normalized.slice(0, 117)}...` : normalized;
}

function normalizeRfc3339(raw: string): string {
  const spaced = raw.trim().replace(" ", "T");
  // Truncate sub-millisecond fractional digits so JS Date parses Docker nanosecond timestamps cleanly.
  return spaced.replace(/(\.\d{3})\d+(Z|[+-]\d{2}:?\d{2})?$/i, "$1$2");
}

function isReasonableTimestamp(ms: number): boolean {
  return Number.isFinite(ms) && ms >= MIN_VALID_TS_MS && ms <= Date.now() + 10 * 60_000;
}

/**
 * Parses epoch seconds, milliseconds, microseconds, nanoseconds (number or numeric string),
 * or RFC3339/ISO date strings safely into a `Date`.
 */
export function parseFlexibleTimestamp(raw: unknown): Date | null {
  if (raw === null || raw === undefined) return null;

  let num: number | null = null;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    num = raw;
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      num = Number(trimmed);
    } else {
      const parsed = Date.parse(normalizeRfc3339(trimmed));
      if (isReasonableTimestamp(parsed)) return new Date(parsed);
      return null;
    }
  } else {
    return null;
  }

  if (num === null || !Number.isFinite(num) || num <= 0) return null;
  let ms: number;
  if (num > 1e17) ms = num / 1e6;
  else if (num > 1e14) ms = num / 1e3;
  else if (num > 1e11) ms = num;
  else if (num > 1e9) ms = num * 1000;
  else return null;

  return isReasonableTimestamp(ms) ? new Date(ms) : null;
}

export function parseDurationToMs(
  raw: unknown,
  unitHint?: "ms" | "s" | "ns" | "us",
): number | null {
  let ms: number | null = null;
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
    if (unitHint === "ns") ms = raw / 1e6;
    else if (unitHint === "us") ms = raw / 1e3;
    else if (unitHint === "s") ms = raw * 1000;
    else ms = raw;
  } else if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const nsMatch = /^(\d+(?:\.\d+)?)\s*ns$/i.exec(trimmed);
    if (nsMatch) ms = parseFloat(nsMatch[1]!) / 1e6;
    else {
      const usMatch = /^(\d+(?:\.\d+)?)\s*(?:µs|μs|us)$/i.exec(trimmed);
      if (usMatch) ms = parseFloat(usMatch[1]!) / 1e3;
      else {
        const msMatch = /^(\d+(?:\.\d+)?)\s*ms$/i.exec(trimmed);
        if (msMatch) ms = parseFloat(msMatch[1]!);
        else {
          const sMatch = /^(\d+(?:\.\d+)?)\s*s$/i.exec(trimmed);
          if (sMatch) ms = parseFloat(sMatch[1]!) * 1000;
          else {
            const mMatch = /^(\d+(?:\.\d+)?)\s*m$/i.exec(trimmed);
            if (mMatch) ms = parseFloat(mMatch[1]!) * 60_000;
            else if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
              const num = Number(trimmed);
              if (Number.isFinite(num) && num >= 0) {
                if (unitHint === "ns") ms = num / 1e6;
                else if (unitHint === "us") ms = num / 1e3;
                else if (unitHint === "s") ms = num * 1000;
                else ms = num;
              }
            }
          }
        }
      }
    }
  }

  if (ms === null || !Number.isFinite(ms) || ms < 0 || ms >= 600_000) return null;
  return Number(ms.toFixed(1));
}

interface PreprocessedLine {
  cleanBody: string;
  displayMessage: string;
  isBuildLine: boolean;
  prefixTimestamp: Date | null;
}

function preprocessLogLine(rawMessage: string): PreprocessedLine {
  let working = rawMessage.replace(ANSI_ESCAPE_RE, "").trim();
  let isBuildLine = false;

  const streamMatch = STREAM_PREFIX_RE.exec(working);
  if (streamMatch) {
    const tag = streamMatch[1]!.toLowerCase();
    if (tag === "build") {
      isBuildLine = true;
    } else {
      working = working.slice(streamMatch[0].length).trimStart();
    }
  }

  let prefixTimestamp: Date | null = null;
  const dockerTsMatch = DOCKER_TS_PREFIX_RE.exec(working);
  if (dockerTsMatch) {
    prefixTimestamp = parseFlexibleTimestamp(dockerTsMatch[1]!);
    if (prefixTimestamp) {
      working = working.slice(dockerTsMatch[0].length).trimStart();
    }
  }

  return {
    cleanBody: working,
    displayMessage: working,
    isBuildLine,
    prefixTimestamp,
  };
}

function extractTextTimestamp(body: string, fallback: Date): Date | null {
  const clfMatch = CLF_TS_RE.exec(body);
  if (clfMatch) {
    const day = clfMatch[1]!;
    const month = MONTHS[clfMatch[2]!.toLowerCase()];
    const year = clfMatch[3]!;
    const hh = clfMatch[4]!;
    const mm = clfMatch[5]!;
    const ss = clfMatch[6]!;
    const tzRaw = clfMatch[7]!;
    const tz = `${tzRaw.slice(0, 3)}:${tzRaw.slice(3)}`;
    if (month !== undefined) {
      const monthNum = String(month + 1).padStart(2, "0");
      const iso = `${year}-${monthNum}-${day}T${hh}:${mm}:${ss}${tz}`;
      const dt = parseFlexibleTimestamp(iso);
      if (dt) return dt;
    }
  }

  const todMatch = BRACKET_TOD_RE.exec(body);
  if (todMatch) {
    let hour = Number(todMatch[1]);
    const min = Number(todMatch[2]);
    const sec = Number(todMatch[3]);
    const ms = todMatch[4] ? Number(todMatch[4].padEnd(3, "0")) : 0;
    const ampm = todMatch[5]?.toUpperCase();
    if (ampm === "PM" && hour < 12) hour += 12;
    else if (ampm === "AM" && hour === 12) hour = 0;
    if (hour >= 0 && hour <= 23 && min >= 0 && min <= 59 && sec >= 0 && sec <= 59) {
      let candidate = Date.UTC(
        fallback.getUTCFullYear(),
        fallback.getUTCMonth(),
        fallback.getUTCDate(),
        hour,
        min,
        sec,
        ms,
      );
      if (candidate > fallback.getTime() + 5 * 60_000) {
        candidate -= 86_400_000;
      }
      if (isReasonableTimestamp(candidate)) {
        return new Date(candidate);
      }
    }
  }

  return null;
}

interface ExtractedJsonFields {
  correlationId: string | null;
  method: string | null;
  routePattern: string | null;
  statusCode: number | null;
  durationMs: number | null;
  timestamp: Date | null;
  level: "info" | "warn" | "error" | null;
  rawObj: Record<string, unknown> | null;
}

function mapLevelValue(raw: unknown): "info" | "warn" | "error" | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    if (raw >= 50) return "error";
    if (raw >= 40) return "warn";
    return "info";
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed) return null;
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      if (n >= 50) return "error";
      if (n >= 40) return "warn";
      return "info";
    }
    if (/^(?:fatal|error|err|crit|critical|alert|emerg|panic)$/.test(trimmed)) return "error";
    if (/^(?:warn|warning)$/.test(trimmed)) return "warn";
    if (/^(?:info|debug|trace|notice|log)$/.test(trimmed)) return "info";
  }
  return null;
}

function asObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function strField(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : null;
}

function extractCorrelationId(obj: Record<string, unknown>, req: Record<string, unknown> | null): string | null {
  const candidates = [
    obj.reqId,
    obj.requestId,
    obj.request_id,
    obj.traceId,
    obj.trace_id,
    obj.correlationId,
    obj.correlation_id,
    obj["x-request-id"],
    req?.id,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim().length > 0) return c.trim().slice(0, 128);
    if (typeof c === "number" && Number.isFinite(c)) return String(c);
  }
  return null;
}

function extractJsonFieldsFallback(slice: string): ExtractedJsonFields | null {
  const readStr = (keys: string): string | null => {
    const re = new RegExp(`"(?:${keys})"\\s*:\\s*"([^",}\\s]+)`, "i");
    const m = re.exec(slice);
    return m ? m[1]!.trim() : null;
  };
  const readNumOrStr = (keys: string): string | number | null => {
    const re = new RegExp(`"(?:${keys})"\\s*:\\s*(?:"([^"\\r\\n]+)"|(\\d+(?:\\.\\d+)?))`, "i");
    const m = re.exec(slice);
    if (!m) return null;
    if (m[1] !== undefined) return m[1];
    if (m[2] !== undefined) return Number(m[2]);
    return null;
  };

  const levelRaw = readNumOrStr("level|severity|lvl");
  const tsRaw = readNumOrStr("timestampInMs|time|ts|timestamp|StartUTC|@timestamp");
  const correlationId = readStr("reqId|requestId|request_id|traceId|trace_id|correlationId|correlation_id");
  const rawMethod = readStr("RequestMethod|requestMethod|httpMethod|http_method|method")?.toUpperCase() ?? null;
  const method = rawMethod && VALID_METHODS.has(rawMethod) ? rawMethod : null;

  // Stop at quote, comma, brace, or whitespace so upstream redactions that eat closing quotes still recover the route.
  const rawPath = readStr("RequestPath|requestPath|requestUrl|route|path|url|uri");
  const routePattern = rawPath ? normalizeRoutePattern(rawPath) : null;

  const rawStatus = readNumOrStr("DownstreamStatus|OriginStatus|responseStatusCode|statusCode|status_code|status");
  const statusNum = rawStatus !== null ? Number(rawStatus) : NaN;
  const statusCode =
    Number.isInteger(statusNum) && statusNum >= 100 && statusNum <= 599 ? statusNum : null;

  const durTraefik = readNumOrStr("Duration");
  const durMs =
    readNumOrStr("durationMs|duration_ms|responseTime|latencyMs|latency_ms|elapsedMs|response_time_ms|response_time|latency|elapsed|duration");
  const durationMs =
    durTraefik !== null && durMs === null
      ? parseDurationToMs(durTraefik, "ns")
      : durMs !== null
        ? parseDurationToMs(durMs)
        : null;

  const timestamp = parseFlexibleTimestamp(tsRaw);
  const level = mapLevelValue(levelRaw);

  if (!correlationId && !method && !routePattern && !statusCode && !timestamp && !level) {
    return null;
  }

  return {
    correlationId,
    method,
    routePattern,
    statusCode,
    durationMs,
    timestamp,
    level,
    rawObj: null,
  };
}

function extractJsonFields(body: string): ExtractedJsonFields | null {
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) return null;

  const slice = body.slice(start, end + 1);
  let obj: Record<string, unknown> | null = null;
  try {
    obj = asObj(JSON.parse(slice));
  } catch {
    return extractJsonFieldsFallback(slice);
  }
  if (!obj) return null;

  const req = asObj(obj.req) ?? asObj(obj.request);
  const res = asObj(obj.res) ?? asObj(obj.response);
  const proxy = asObj(obj.proxy);
  const httpRequest = asObj(obj.httpRequest);

  const correlationId = extractCorrelationId(obj, req);

  const rawMethod = (
    strField(obj.method) ??
    strField(obj.httpMethod) ??
    strField(obj.http_method) ??
    strField(obj.requestMethod) ??
    strField(obj.RequestMethod) ??
    strField(proxy?.method) ??
    strField(httpRequest?.requestMethod) ??
    strField(req?.method) ??
    ""
  ).toUpperCase();
  const method = VALID_METHODS.has(rawMethod) ? rawMethod : null;

  const rawPath =
    strField(obj.path) ??
    strField(obj.route) ??
    strField(obj.requestPath) ??
    strField(obj.RequestPath) ??
    strField(obj.uri) ??
    strField(obj.url) ??
    strField(proxy?.path) ??
    strField(httpRequest?.requestUrl) ??
    strField(req?.url) ??
    strField(req?.path) ??
    strField(req?.uri) ??
    null;
  const routePattern = rawPath ? normalizeRoutePattern(rawPath) : null;

  const rawStatus = Number(
    obj.status ??
      obj.statusCode ??
      obj.status_code ??
      obj.responseStatusCode ??
      obj.DownstreamStatus ??
      obj.OriginStatus ??
      proxy?.statusCode ??
      httpRequest?.status ??
      res?.statusCode ??
      res?.status ??
      (rawMethod && rawPath ? obj.code : NaN) ??
      NaN,
  );
  const statusCode =
    Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus <= 599 ? rawStatus : null;

  let durationMs: number | null = null;
  if (obj.RequestMethod !== undefined || obj.DownstreamStatus !== undefined) {
    // Traefik JSON access logs report `Duration` in nanoseconds.
    durationMs =
      parseDurationToMs(obj.Duration, "ns") ??
      parseDurationToMs(obj.OriginDuration, "ns") ??
      parseDurationToMs(obj.durationMs ?? obj.duration_ms);
  } else if (asObj(obj.request) && obj.duration !== undefined && typeof obj.duration === "number") {
    // Caddy JSON access logs report `duration` in fractional seconds.
    durationMs = parseDurationToMs(obj.duration, "s");
  } else if (httpRequest?.latency !== undefined) {
    durationMs = parseDurationToMs(httpRequest.latency, "s");
  } else {
    durationMs =
      parseDurationToMs(
        obj.durationMs ??
          obj.duration_ms ??
          obj.responseTime ??
          obj.latencyMs ??
          obj.latency_ms ??
          obj.elapsedMs ??
          obj.response_time_ms ??
          obj.response_time,
      ) ??
      parseDurationToMs(obj.latency ?? obj.elapsed ?? obj.duration);
  }

  const timestamp =
    parseFlexibleTimestamp(obj.timestampInMs) ??
    parseFlexibleTimestamp(obj.time) ??
    parseFlexibleTimestamp(obj.ts) ??
    parseFlexibleTimestamp(obj.timestamp) ??
    parseFlexibleTimestamp(obj.StartUTC) ??
    parseFlexibleTimestamp(obj["@timestamp"]) ??
    parseFlexibleTimestamp(obj.date);

  const level =
    mapLevelValue(obj.level) ??
    mapLevelValue(obj.severity) ??
    mapLevelValue(obj.lvl);

  return {
    correlationId,
    method,
    routePattern,
    statusCode,
    durationMs,
    timestamp,
    level,
    rawObj: obj,
  };
}

const GIN_PIPE_RE =
  /\|\s*([1-5]\d{2})\s*\|\s*(\d+(?:\.\d+)?\s*(?:ns|µs|μs|us|ms|s))\s*\|[^|]*\|\s*(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+"?((?:https?:\/\/[^\s"']+)?\/[^\s"']*)"?/i;

const LOGFMT_PAIR_RE = /([a-zA-Z_][a-zA-Z0-9_.-]*)=(?:"([^"]*)"|'([^']*)'|([^\s]+))/g;

const TEXT_HTTP_RE =
  /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+((?:https?:\/\/[^\s"']+)?\/[^\s"']*)(?:\s+HTTP\/[0-9.]+)?"?\s+(?:->\s*)?([1-5]\d{2})\b/i;
const TEXT_DURATION_RE = /\b(\d+(?:\.\d+)?)\s*(ns|µs|μs|us|ms|s)\b/i;
const NGINX_RT_RE = /\b(?:rt|request_time|upstream_response_time)=(\d+(?:\.\d+)?)(ms|s)?\b/i;
const NGINX_TRAILING_SEC_RE = /\s(\d+\.\d{2,4})\s*$/;

function tryParseLogfmt(body: string, fallbackTimestamp: Date): ParsedHttpLine | null {
  if (!body.includes("method=") || !body.includes("=")) return null;
  const pairs: Record<string, string> = {};
  LOGFMT_PAIR_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = LOGFMT_PAIR_RE.exec(body)) !== null) {
    pairs[m[1]!.toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  const method = (pairs.method ?? pairs.http_method ?? "").toUpperCase();
  if (!VALID_METHODS.has(method)) return null;
  const rawPath = pairs.path ?? pairs.url ?? pairs.uri ?? pairs.route ?? "";
  const routePattern = normalizeRoutePattern(rawPath);
  if (!routePattern) return null;
  const statusCode = Number(pairs.status ?? pairs.status_code ?? pairs.code ?? NaN);
  if (!Number.isInteger(statusCode) || statusCode < 100 || statusCode > 599) return null;

  const durationMs =
    parseDurationToMs(pairs.duration_ms ?? pairs.latency_ms ?? pairs.response_time_ms, "ms") ??
    parseDurationToMs(pairs.rt ?? pairs.request_time, "s") ??
    parseDurationToMs(pairs.duration ?? pairs.latency ?? pairs.elapsed ?? pairs.response_time);

  const ts = parseFlexibleTimestamp(pairs.ts ?? pairs.time ?? pairs.timestamp) ?? fallbackTimestamp;
  return { timestamp: ts, method, routePattern, statusCode, durationMs };
}

function tryParseTextHttpLine(body: string, fallbackTimestamp: Date): ParsedHttpLine | null {
  const ginMatch = GIN_PIPE_RE.exec(body);
  if (ginMatch) {
    const statusCode = Number(ginMatch[1]);
    const durationMs = parseDurationToMs(ginMatch[2]);
    const method = ginMatch[3]!.toUpperCase();
    const routePattern = normalizeRoutePattern(ginMatch[4]!);
    if (routePattern && VALID_METHODS.has(method)) {
      return {
        timestamp: fallbackTimestamp,
        method,
        routePattern,
        statusCode,
        durationMs,
      };
    }
  }

  const logfmt = tryParseLogfmt(body, fallbackTimestamp);
  if (logfmt) return logfmt;

  const m = TEXT_HTTP_RE.exec(body);
  if (!m) return null;

  const method = m[1]!.toUpperCase();
  const routePattern = normalizeRoutePattern(m[2]!);
  if (!routePattern) return null;

  const statusCode = Number(m[3]);
  if (!Number.isInteger(statusCode) || statusCode < 100 || statusCode > 599) return null;

  const tail = body.slice(m.index + m[0].length);
  let durationMs: number | null = null;
  const rtMatch = NGINX_RT_RE.exec(tail) ?? NGINX_RT_RE.exec(body);
  if (rtMatch) {
    durationMs = parseDurationToMs(
      rtMatch[1],
      rtMatch[2]?.toLowerCase() === "ms" ? "ms" : "s",
    );
  } else {
    const durMatch = TEXT_DURATION_RE.exec(tail) ?? TEXT_DURATION_RE.exec(body);
    if (durMatch) {
      durationMs = parseDurationToMs(`${durMatch[1]}${durMatch[2]}`);
    } else {
      const trailMatch = NGINX_TRAILING_SEC_RE.exec(tail);
      if (trailMatch) {
        durationMs = parseDurationToMs(trailMatch[1], "s");
      }
    }
  }

  return {
    timestamp: fallbackTimestamp,
    method,
    routePattern,
    statusCode,
    durationMs,
  };
}

export function parseHttpLogLine(message: string, fallbackTimestamp: Date): ParsedHttpLine | null {
  const pre = preprocessLogLine(message);
  if (pre.isBuildLine) return null;
  const lineTs =
    pre.prefixTimestamp ?? extractTextTimestamp(pre.cleanBody, fallbackTimestamp) ?? fallbackTimestamp;

  const json = extractJsonFields(pre.cleanBody);
  if (json && json.method && json.routePattern && json.statusCode) {
    return {
      timestamp: json.timestamp ?? lineTs,
      method: json.method,
      routePattern: json.routePattern,
      statusCode: json.statusCode,
      durationMs: json.durationMs,
    };
  }

  return tryParseTextHttpLine(pre.cleanBody, lineTs);
}

const RUNTIME_ERROR_MARKER_RE =
  /\b(?:TypeError|ReferenceError|SyntaxError|RangeError|UnhandledPromiseRejection|ECONNREFUSED|ETIMEDOUT|FATAL|PANIC)\b|Traceback \(most recent call last\)/;

function resolveLineLevel(
  rawLevel: "info" | "warn" | "error",
  jsonLevel: "info" | "warn" | "error" | null,
  statusCode: number | null,
  body: string,
): "info" | "warn" | "error" {
  if (jsonLevel) {
    if (jsonLevel === "info" && statusCode !== null) {
      if (statusCode >= 500) return "error";
      if (statusCode >= 400) return "warn";
    }
    return jsonLevel;
  }

  let level = rawLevel;
  if (level === "info" && statusCode !== null) {
    if (statusCode >= 500) level = "error";
    else if (statusCode >= 400) level = "warn";
  }

  if (level === "info" && RUNTIME_ERROR_MARKER_RE.test(body)) {
    return "error";
  }
  return level;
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

function computeContentId(
  serviceId: string,
  timestampMs: number,
  message: string,
  occIdx: number,
): string {
  const hash = createHash("sha256")
    .update(`${serviceId}\0${timestampMs}\0${message}\0${occIdx}`)
    .digest("hex")
    .slice(0, 24);
  return `sf_${hash}`;
}

/**
 * Redacts secrets, assigns plan-derived per-row expiration (`expires_at`),
 * correlates two-line request/response logs across orderings and poll boundaries,
 * deduplicates repeated tail lines, extracts HTTP route access events for ClickHouse,
 * and builds 5-min VictoriaMetrics HTTP rollups from raw provider logs.
 */
const TRACEPARENT_RE = /\b00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}\b/i;
const TEXT_TRACE_ID_RE = /\b(?:trace[_-]?id|x-trace-id|dd\.trace_id)["']?\s*[:=]\s*["']?([0-9a-f]{16,32})\b/i;
const TEXT_SPAN_ID_RE = /\b(?:span[_-]?id|dd\.span_id)["']?\s*[:=]\s*["']?([0-9a-f]{16})\b/i;
const LOG_ATTR_SECRET_RE = /token|secret|password|cookie|authorization|api[_-]?key|credential|private/i;

function validHexId(raw: unknown, exactLen?: number): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw.trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(cleaned) || /^0+$/.test(cleaned)) return "";
  if (exactLen && cleaned.length !== exactLen) return "";
  return exactLen ? cleaned : cleaned.length >= 16 && cleaned.length <= 32 ? cleaned : "";
}

function validCommitSha(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw.trim().toLowerCase();
  return /^[0-9a-f]{7,64}$/.test(cleaned) ? cleaned.slice(0, 40) : "";
}

/**
 * Generates a deterministic 16-hex template fingerprint so identical errors
 * across dynamic IDs, timestamps, and numbers collapse cleanly into one cluster.
 */
export function computeLogFingerprint(message: string): string {
  const template = message
    .slice(0, 512)
    .toLowerCase()
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, "<uuid>")
    .replace(/\b[0-9a-f]{16,}\b/g, "<hex>")
    .replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g, "<email>")
    .replace(/https?:\/\/[^\s"'<>]+/g, "<url>")
    .replace(/\b\d+(?:\.\d+)?(?:ms|s|us|ns|b|kb|mb|gb)?\b/g, "<n>")
    .replace(/\s+/g, " ")
    .trim();
  return createHash("sha256").update(template || "empty").digest("hex").slice(0, 16);
}

/**
 * Extracts W3C traceparent, trace_id, span_id, and commit_sha from structured
 * JSON or plain-text log lines with optional OTLP/drain fallback fields.
 */
export function extractTraceContextFromLog(
  message: string,
  fallback?: { traceId?: string | null; spanId?: string | null; commitSha?: string | null },
): { traceId: string; spanId: string; commitSha: string } {
  let traceId = validHexId(fallback?.traceId, 32);
  let spanId = validHexId(fallback?.spanId, 16);
  let commitSha = validCommitSha(fallback?.commitSha);

  if ((!traceId || !spanId || !commitSha) && /^\s*\{/.test(message)) {
    try {
      const obj = JSON.parse(message) as Record<string, unknown>;
      if (!traceId) {
        traceId =
          validHexId(obj.traceId, 32) ||
          validHexId(obj.trace_id, 32) ||
          validHexId(obj["x-trace-id"], 32) ||
          validHexId(obj["dd.trace_id"]) ||
          "";
      }
      if (!spanId) {
        spanId = validHexId(obj.spanId, 16) || validHexId(obj.span_id, 16) || "";
      }
      if (!commitSha) {
        commitSha =
          validCommitSha(obj.commitSha) ||
          validCommitSha(obj.commit_sha) ||
          validCommitSha(obj["vcs.ref.head.revision"]) ||
          validCommitSha(obj["git.commit.sha"]) ||
          "";
      }
      if (typeof obj.traceparent === "string") {
        const tp = obj.traceparent.match(TRACEPARENT_RE);
        if (tp) {
          if (!traceId) traceId = tp[1]!.toLowerCase();
          if (!spanId) spanId = tp[2]!.toLowerCase();
        }
      }
    } catch {
      // Fall through to text regex extraction.
    }
  }

  if (!traceId || !spanId) {
    const tp = message.match(TRACEPARENT_RE);
    if (tp) {
      if (!traceId) traceId = tp[1]!.toLowerCase();
      if (!spanId) spanId = tp[2]!.toLowerCase();
    }
  }
  if (!traceId) {
    const tm = message.match(TEXT_TRACE_ID_RE);
    if (tm) traceId = validHexId(tm[1]);
  }
  if (!spanId) {
    const sm = message.match(TEXT_SPAN_ID_RE);
    if (sm) spanId = validHexId(sm[1], 16);
  }
  return { traceId, spanId, commitSha };
}

export function sanitizeLogAttributes(
  raw?: Record<string, unknown>,
  maxEntries = 16,
): Record<string, string> {
  if (!raw) return {};
  const out: Record<string, string> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (count >= maxEntries) break;
    const key = k.trim().slice(0, 48);
    if (!key || LOG_ATTR_SECRET_RE.test(key) || !/^[a-zA-Z0-9_.:-]+$/.test(key)) continue;
    if (v === null || v === undefined || typeof v === "object") continue;
    const str = redactSecrets(String(v)).slice(0, 160);
    if (!str) continue;
    out[key] = str;
    count++;
  }
  return out;
}

/**
 * Precomputes the exact dedupe keys that `normalizeLogBatch` will check for a raw log batch
 * so callers can issue a targeted Redis `SMISMEMBER` lookup instead of `SMEMBERS` over the full set.
 */
export function extractLogBatchDedupeKeys(
  logs: readonly RawProviderLogEntry[],
  serviceId: string,
): string[] {
  const keys: string[] = [];
  const unique = new Set<string>();
  const occCounts = new Map<string, number>();

  for (const raw of logs) {
    const rawMsg = raw.message?.trim();
    if (!rawMsg) continue;
    const pre = preprocessLogLine(rawMsg);
    if (!pre.cleanBody) continue;
    const redactedMessage = redactSecrets(pre.displayMessage);
    const parsedFallback = new Date(raw.timestamp);
    const fallbackTs = Number.isNaN(parsedFallback.getTime()) ? new Date() : parsedFallback;
    const json = extractJsonFields(redactedMessage);
    const eventTs =
      json?.timestamp ??
      pre.prefixTimestamp ??
      extractTextTimestamp(redactedMessage, fallbackTs) ??
      fallbackTs;
    const tsMs = eventTs.getTime();

    const occKey = `${tsMs}\0${redactedMessage}`;
    const occIdx = occCounts.get(occKey) ?? 0;
    occCounts.set(occKey, occIdx + 1);

    const hasRealProviderId = Boolean(raw.id && !POSITIONAL_ID_RE.test(raw.id));
    const dedupeKey = hasRealProviderId
      ? `id:${raw.id}`
      : computeContentId(serviceId, tsMs, redactedMessage, occIdx);

    if (!unique.has(dedupeKey)) {
      unique.add(dedupeKey);
      keys.push(dedupeKey);
    }
  }
  return keys;
}

export function normalizeLogBatch(args: {
  logs: readonly RawProviderLogEntry[];
  orgId: string;
  projectId: string | null;
  serviceId: string;
  serviceName: string;
  serviceKind: string;
  provider: ProviderId;
  retentionDays: number;
  pendingRequests?: Readonly<Record<string, PendingHttpRequest>>;
  seenKeys?: ReadonlySet<string>;
}): NormalizeLogBatchResult {
  const {
    logs,
    orgId,
    projectId,
    serviceId,
    serviceName,
    serviceKind,
    provider,
    retentionDays,
    pendingRequests,
    seenKeys,
  } = args;

  const nowMs = Date.now();
  const reqLookup = new Map<string, PendingHttpRequest>();
  if (pendingRequests) {
    for (const [id, entry] of Object.entries(pendingRequests)) {
      if (
        entry &&
        VALID_METHODS.has(entry.method) &&
        entry.routePattern &&
        Number.isFinite(entry.timestampMs) &&
        entry.timestampMs >= nowMs - PENDING_TTL_MS
      ) {
        reqLookup.set(id, entry);
      }
    }
  }

  interface PreparedEntry {
    raw: RawProviderLogEntry;
    pre: PreprocessedLine;
    redactedMessage: string;
    json: ExtractedJsonFields | null;
    eventTs: Date;
  }

  const prepared: PreparedEntry[] = [];

  // Pass 1: preprocess ALL lines and index correlation IDs BEFORE dedup skipping
  // so order-independent (asc/desc) and cross-poll request/response pairing always succeeds.
  for (const raw of logs) {
    const rawMsg = raw.message?.trim();
    if (!rawMsg) continue;
    const pre = preprocessLogLine(rawMsg);
    if (!pre.cleanBody) continue;
    const redactedMessage = redactSecrets(pre.displayMessage);
    const parsedFallback = new Date(raw.timestamp);
    const fallbackTs = Number.isNaN(parsedFallback.getTime()) ? new Date() : parsedFallback;
    const json = extractJsonFields(redactedMessage);
    const eventTs =
      json?.timestamp ??
      pre.prefixTimestamp ??
      extractTextTimestamp(redactedMessage, fallbackTs) ??
      fallbackTs;

    if (!pre.isBuildLine && json?.correlationId && json.method && json.routePattern) {
      reqLookup.set(json.correlationId, {
        method: json.method,
        routePattern: json.routePattern,
        timestampMs: eventTs.getTime(),
      });
    }

    prepared.push({ raw, pre, redactedMessage, json, eventTs });
  }

  const logEvents: NormalizedLogEvent[] = [];
  const routeEvents: NormalizedRouteEvent[] = [];
  const newSeenKeys: string[] = [];
  const batchSeen = new Set<string>();
  const matchedCorrIds = new Set<string>();
  const occCounts = new Map<string, number>();
  let duplicatesSkipped = 0;

  type BucketAcc = {
    tsMs: number;
    requests: number;
    c2: number;
    c4: number;
    c5: number;
    durations: number[];
  };
  const httpBuckets = new Map<number, BucketAcc>();

  // Pass 2: deduplicate, emit structured logs, correlate responses, and roll up 5m HTTP metrics.
  for (const entry of prepared) {
    const { raw, pre, redactedMessage, json, eventTs } = entry;
    const tsMs = eventTs.getTime();

    const occKey = `${tsMs}\0${redactedMessage}`;
    const occIdx = occCounts.get(occKey) ?? 0;
    occCounts.set(occKey, occIdx + 1);

    const hasRealProviderId = Boolean(raw.id && !POSITIONAL_ID_RE.test(raw.id));
    const dedupeKey = hasRealProviderId
      ? `id:${raw.id}`
      : computeContentId(serviceId, tsMs, redactedMessage, occIdx);

    if (seenKeys?.has(dedupeKey) || batchSeen.has(dedupeKey)) {
      duplicatesSkipped++;
      continue;
    }
    batchSeen.add(dedupeKey);
    newSeenKeys.push(dedupeKey);

    let http: ParsedHttpLine | null = null;
    if (!pre.isBuildLine) {
      if (json && json.method && json.routePattern && json.statusCode) {
        http = {
          timestamp: eventTs,
          method: json.method,
          routePattern: json.routePattern,
          statusCode: json.statusCode,
          durationMs: json.durationMs,
        };
        if (json.correlationId) matchedCorrIds.add(json.correlationId);
      } else if (json && json.correlationId && json.statusCode) {
        const paired = reqLookup.get(json.correlationId);
        if (paired) {
          http = {
            timestamp: eventTs,
            method: paired.method,
            routePattern: paired.routePattern,
            statusCode: json.statusCode,
            durationMs: json.durationMs,
          };
          matchedCorrIds.add(json.correlationId);
        }
      } else {
        http = tryParseTextHttpLine(redactedMessage, eventTs);
      }
    }

    const level = resolveLineLevel(
      raw.level,
      json?.level ?? null,
      http?.statusCode ?? json?.statusCode ?? null,
      redactedMessage,
    );
    const expiresAt = computeExpiryDate(eventTs, retentionDays);
    const eventId = hasRealProviderId ? raw.id : dedupeKey;
    const traceCtx = extractTraceContextFromLog(redactedMessage, {
      traceId: raw.traceId,
      spanId: raw.spanId,
      commitSha: raw.commitSha,
    });
    const fingerprint = computeLogFingerprint(redactedMessage);
    const attributes = sanitizeLogAttributes(raw.attributes);

    logEvents.push({
      id: eventId,
      org_id: orgId,
      project_id: projectId ?? "",
      service_id: serviceId,
      provider,
      service_name: serviceName,
      deployment_id: raw.deploymentId ?? "",
      level,
      route_pattern: http?.routePattern ?? "",
      method: http?.method ?? "",
      status_code: http?.statusCode ?? 0,
      duration_ms: http?.durationMs ?? null,
      message: redactedMessage.slice(0, 4096),
      trace_id: traceCtx.traceId,
      span_id: traceCtx.spanId,
      commit_sha: traceCtx.commitSha,
      fingerprint,
      attributes,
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

  const nextPendingEntries = Array.from(reqLookup.entries())
    .filter(([id, item]) => !matchedCorrIds.has(id) && item.timestampMs >= nowMs - PENDING_TTL_MS)
    .sort((a, b) => b[1].timestampMs - a[1].timestampMs)
    .slice(0, PENDING_MAX_ENTRIES);

  const nextPendingRequests: Record<string, PendingHttpRequest> = {};
  for (const [id, item] of nextPendingEntries) {
    nextPendingRequests[id] = item;
  }

  return {
    logEvents,
    routeEvents,
    httpMetrics,
    pendingRequests: nextPendingRequests,
    newSeenKeys,
    duplicatesSkipped,
  };
}
