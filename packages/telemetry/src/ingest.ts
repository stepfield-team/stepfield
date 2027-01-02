import { metricName, type ProviderId, type TraceSpan } from "@stepfield/contracts";
import { redactObject, redactSecrets } from "@stepfield/crypto";
import type { NormalizedMetricPoint, RawProviderLogEntry } from "./schema";
import { normalizeRoutePattern, parseFlexibleTimestamp, sanitizeLogAttributes } from "./log-parser";
import type { IngestSignal } from "./wire";

export interface IngestScope {
  orgId: string;
  projectId: string;
  serviceId: string;
  serviceKind: string;
  serviceName: string;
  provider: ProviderId;
  retentionDays: number;
  metricDays: number;
}

type Obj = Record<string, unknown>;
function obj(v: unknown): Obj {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("Object expected");
  return v as Obj;
}
function list(v: unknown, limit = 5000): unknown[] {
  if (!Array.isArray(v) || v.length > limit) throw new Error("Invalid array");
  return v;
}
function num(v: unknown): number {
  if ((typeof v !== "number" && typeof v !== "string") || v === "" || !Number.isFinite(Number(v)))
    throw new Error("Invalid number");
  return Number(v);
}
function attributes(v: unknown, depth = 0): Obj {
  const out: Obj = Object.create(null);
  for (const x of list(v ?? [], 128)) {
    const a = obj(x);
    if (typeof a.key === "string") out[a.key] = otValue(a.value, depth + 1);
  }
  return out;
}
function otValue(v: unknown, depth = 0): unknown {
  if (depth > 8) throw new Error("Attributes too deep");
  const a = obj(v ?? {});
  if (a.kvlistValue) return attributes(obj(a.kvlistValue).values, depth + 1);
  if (a.arrayValue) return list(obj(a.arrayValue).values, 256).map((x) => otValue(x, depth + 1));
  return a.stringValue ?? a.intValue ?? a.doubleValue ?? a.boolValue ?? "";
}
function nanos(value: unknown): bigint {
  const s = String(value);
  if (!/^\d{1,20}$/.test(s)) throw new Error("Invalid nanosecond timestamp");
  return BigInt(s);
}
function hex(v: unknown, len: number) {
  const s =
    v instanceof Uint8Array ? Buffer.from(v).toString("hex") : String(v ?? "").toLowerCase();
  if (s.length !== len || !/^[0-9a-f]+$/.test(s) || /^0+$/.test(s)) throw new Error("Invalid ID");
  return s;
}
const reserved = new Set([
  "org_id",
  "project_id",
  "service_id",
  "provider",
  "service_kind",
  "method",
  "route_pattern",
  "http_route",
  "http_request_method",
  "constructor",
  "prototype",
]);
const MAX_EXTRA_METRIC_LABELS = 8;
const DISALLOWED_METRIC_LABEL_RE =
  /token|secret|password|cookie|authorization|key|user_id|trace_id|span_id|req_id|request_id|session|url|query|statement|email|header|path|http_target|pod|container|instance|hostname|^host$|node_id|client_ip|remote_addr|customer|tenant|account|deployment|commit|sha|job_id|run_id|task_id|uuid|guid|error_msg|message|stack|body|payload|file|line/i;

export function sanitizeDimensions(attrs: Obj) {
  const extra: Record<string, string> = Object.create(null);
  let count = 0;
  for (const [key, value] of Object.entries(attrs)) {
    const k = key.replace(/[.-]/g, "_");
    if (
      reserved.has(k) ||
      k.startsWith("__") ||
      !/^[a-zA-Z_]\w{0,62}$/.test(k) ||
      DISALLOWED_METRIC_LABEL_RE.test(k) ||
      typeof value === "object"
    )
      continue;
    if (count >= MAX_EXTRA_METRIC_LABELS) break;
    count++;
    extra[k] = redactSecrets(String(value)).slice(0, 128);
  }
  return extra;
}
function structured(value: unknown): string {
  if (typeof value === "string") {
    if (/^\s*[\[{]/.test(value)) {
      try {
        return JSON.stringify(redactObject(JSON.parse(value)));
      } catch {
        /* text log */
      }
    }
    return redactSecrets(value);
  }
  return JSON.stringify(redactObject(value));
}

function logRecord(body: unknown, attrs: Obj, traceId: unknown) {
  // Keep application fields at the top level so correlation and exact field filters still work.
  let value = body;
  if (typeof body === "string" && /^\s*\{/.test(body)) {
    try {
      value = JSON.parse(body);
    } catch {
      /* preserve non-JSON text */
    }
  }
  const method = attrs["http.request.method"] ?? attrs["http.method"];
  const path = attrs["http.route"] ?? attrs["url.path"] ?? attrs["http.target"];
  const statusCode = attrs["http.response.status_code"] ?? attrs["http.status_code"];
  if (!Object.keys(attrs).length && !traceId) return value;
  return {
    ...attrs,
    ...(method ? { method } : {}),
    ...(path ? { path } : {}),
    ...(statusCode ? { statusCode } : {}),
    ...(value && typeof value === "object" && !Array.isArray(value) ? value : { message: value }),
    ...(traceId ? { traceId: hex(traceId, 32) } : {}),
  };
}

function spanKindName(raw: unknown): string {
  if (typeof raw === "string" && raw) {
    return raw.replace(/^SPAN_KIND_/i, "").toUpperCase().slice(0, 16);
  }
  const n = Number(raw);
  return (
    { 1: "INTERNAL", 2: "SERVER", 3: "CLIENT", 4: "PRODUCER", 5: "CONSUMER" }[n] ?? "INTERNAL"
  );
}

function optionalHex(v: unknown, len: number): string | null {
  try {
    return v ? hex(v, len) : null;
  } catch {
    return null;
  }
}

export function parsePush(
  signal: IngestSignal,
  payload: unknown,
  scope: IngestScope,
  now = Date.now(),
) {
  const metrics: NormalizedMetricPoint[] = [];
  const logs: RawProviderLogEntry[] = [];
  const spans: TraceSpan[] = [];
  const inWindow = (ts: number, days: number) => {
    if (!Number.isFinite(ts) || ts > now + 300_000 || ts < now - days * 86_400_000)
      throw new Error("Outside retention window");
    return Math.floor(ts);
  };
  const metric = (name: string, value: number, at: number, attrs: Obj) => {
    const route = normalizeRoutePattern(String(attrs["http.route"] ?? attrs.route_pattern ?? ""));
    const method = String(attrs["http.request.method"] ?? attrs.method ?? "").toUpperCase();
    if (metrics.length >= 5000) throw new Error("Too many points");
    metrics.push({
      metric: metricName.parse(name),
      value: num(value),
      timestampMs: inWindow(at, scope.metricDays),
      labels: {
        org_id: scope.orgId,
        project_id: scope.projectId,
        service_id: scope.serviceId,
        provider: scope.provider,
        service_kind: scope.serviceKind,
        extra: sanitizeDimensions(attrs),
        ...(route ? { route_pattern: redactSecrets(route).slice(0, 256) } : {}),
        ...(/^[A-Z]{2,10}$/.test(method) ? { method } : {}),
      },
    });
  };
  const log = (
    value: unknown,
    timestamp: number,
    severity: string,
    id = "",
    meta?: {
      traceId?: string | null;
      spanId?: string | null;
      commitSha?: string | null;
      attributes?: Record<string, unknown>;
    },
  ) => {
    if (logs.length >= 2000) throw new Error("Too many logs");
    const message = structured(value);
    if (!message || message.length > 65536) throw new Error("Invalid log size");
    logs.push({
      id: id.slice(0, 128),
      timestamp: new Date(inWindow(timestamp, scope.retentionDays)).toISOString(),
      level: /err|fatal|critical/i.test(severity)
        ? "error"
        : /warn/i.test(severity)
          ? "warn"
          : "info",
      serviceName: scope.serviceName,
      deploymentId: null,
      message,
      traceId: meta?.traceId ?? null,
      spanId: meta?.spanId ?? null,
      commitSha: meta?.commitSha ?? null,
      attributes: meta?.attributes,
    });
  };

  if (signal === "prometheus") {
    for (const series of list(obj(payload).timeseries, 2000)) {
      const row = obj(series);
      const labels: Obj = Object.create(null);
      for (const l of list(row.labels, 64)) {
        const { name, value } = obj(l);
        if (typeof name !== "string" || labels[name] !== undefined) throw new Error("Bad label");
        labels[name] = value ?? "";
      }
      if (typeof labels.__name__ !== "string") throw new Error("No metric name");
      for (const s of list(row.samples)) {
        const sample = obj(s);
        if (Number.isNaN(sample.value)) continue; // Prometheus staleness markers
        metric(labels.__name__, num(sample.value ?? 0), num(sample.timestamp), labels);
      }
    }
  } else if (signal === "drain") {
    for (const raw of list(payload, 2000)) {
      if (typeof raw === "string") {
        log(raw, now, "info");
        continue;
      }
      const row = obj(raw);
      const time =
        parseFlexibleTimestamp(
          row.timestamp ?? row.time ?? row.EdgeStartTimestamp ?? row["@timestamp"],
        )?.getTime() ?? now;
      const severity = String(row.level ?? row.severity ?? "");
      const body = row.log ?? row.message;
      if (row.ClientRequestMethod && row.EdgeResponseStatus) {
        log(
          {
            method: row.ClientRequestMethod,
            path: row.ClientRequestPath ?? row.ClientRequestURI,
            statusCode: row.EdgeResponseStatus,
            durationMs: row.EdgeTimeToFirstByteMs,
          },
          time,
          severity,
        );
      } else if (
        row.req ||
        row.res ||
        row.reqId ||
        row.requestId ||
        row.request_id ||
        row.traceId ||
        row.proxy ||
        row.httpRequest ||
        row.method ||
        row.statusCode ||
        row.RequestMethod ||
        row.request
      ) {
        log(row, time, severity);
      } else {
        // Unwrap transport envelopes while retaining custom fields on application events.
        const envelope = Object.keys(row).every((k) =>
          [
            "log",
            "message",
            "level",
            "severity",
            "timestamp",
            "time",
            "@timestamp",
            "stream",
            "source",
            "container_name",
            "container_id",
          ].includes(k),
        );
        log(row.log !== undefined || envelope ? (body ?? row) : row, time, severity);
      }
    }
  } else {
    const suffix = { metrics: "Metrics", logs: "Logs", traces: "Spans" }[signal];
    for (const resource of list(obj(payload)["resource" + suffix])) {
      const info = obj(resource).resource;
      const shared = info ? attributes(obj(info).attributes) : {};
      const resourceCommit = String(
        shared["vcs.ref.head.revision"] ?? shared["git.commit.sha"] ?? "",
      );
      for (const part of list(obj(resource)["scope" + suffix] ?? [])) {
        const key = { metrics: "metrics", logs: "logRecords", traces: "spans" }[signal];
        for (const raw of list(obj(part)[key] ?? [])) {
          const x = obj(raw);
          if (signal === "metrics") {
            if (typeof x.name !== "string") throw new Error("Missing metric");
            const name = x.name.replace(/[^A-Za-z0-9_:]/g, "_");
            for (const v of list(obj(x.gauge ?? x.sum ?? x.histogram).dataPoints)) {
              const p = obj(v);
              if (Number(p.flags) & 1) continue;
              const at = Number(nanos(p.timeUnixNano) / 1000000n);
              const attrs = attributes(p.attributes);
              if (x.histogram) {
                metric(name + "_count", num(p.count ?? 0), at, attrs);
                if (p.sum !== undefined) metric(name + "_sum", num(p.sum), at, attrs);
                const bounds = list(p.explicitBounds ?? [], 128);
                const buckets = list(p.bucketCounts ?? [], 129);
                if (buckets.length && buckets.length !== bounds.length + 1)
                  throw new Error("Invalid histogram");
                let count = 0;
                buckets.forEach((bucket, i) => {
                  count += num(bucket);
                  metric(name + "_bucket", count, at, {
                    ...attrs,
                    le: i === bounds.length ? "+Inf" : num(bounds[i]),
                  });
                });
              } else metric(name, num(p.asDouble ?? p.asInt), at, attrs);
            }
          } else if (signal === "logs") {
            const severity = Number(x.severityNumber);
            const attrs = attributes(x.attributes);
            const body = otValue(x.body);
            const time = Number(x.timeUnixNano) || Number(x.observedTimeUnixNano);
            const traceId = optionalHex(x.traceId, 32);
            const spanId = optionalHex(x.spanId, 16);
            const commitSha = String(
              attrs["vcs.ref.head.revision"] ?? attrs["git.commit.sha"] ?? resourceCommit,
            );
            const message = logRecord(body, attrs, x.traceId);
            log(
              message,
              time ? time / 1e6 : now,
              severity >= 17 ? "error" : severity >= 13 ? "warn" : String(x.severityText ?? ""),
              "",
              {
                traceId,
                spanId,
                commitSha: /^[0-9a-f]{7,64}$/i.test(commitSha) ? commitSha : null,
                attributes: attrs,
              },
            );
          } else {
            const attrs = attributes(x.attributes);
            const startNs = nanos(x.startTimeUnixNano);
            const startMs = inWindow(Number(startNs / 1000000n), scope.retentionDays);
            const durationMs = Number(nanos(x.endTimeUnixNano) - startNs) / 1e6;
            if (durationMs < 0 || startMs + durationMs > now + 300000 || spans.length >= 2000)
              throw new Error("Invalid span");
            const name = redactSecrets(String(x.name ?? "span").split("?")[0]).slice(0, 200);
            const commit = String(
              attrs["vcs.ref.head.revision"] ?? attrs["git.commit.sha"] ?? resourceCommit,
            );
            const rawStatusCode = Number(
              attrs["http.response.status_code"] ?? attrs["http.status_code"] ?? 0,
            );
            const statusCode =
              Number.isFinite(rawStatusCode) && rawStatusCode >= 100 && rawStatusCode <= 599
                ? Math.round(rawStatusCode)
                : 0;
            const rawEvents = Array.isArray(x.events) ? x.events.slice(0, 8) : [];
            const events = rawEvents
              .map((ev) => {
                if (!ev || typeof ev !== "object") return null;
                const e = ev as Obj;
                const evAttrs = sanitizeLogAttributes(attributes(e.attributes), 8);
                const tsNs = e.timeUnixNano ? Number(nanos(e.timeUnixNano) / 1000000n) : undefined;
                return {
                  name: redactSecrets(String(e.name ?? "event")).slice(0, 80),
                  ...(tsNs && Number.isFinite(tsNs) ? { timestampMs: tsNs } : {}),
                  ...(Object.keys(evAttrs).length ? { attributes: evAttrs } : {}),
                };
              })
              .filter((e): e is NonNullable<typeof e> => e !== null);
            const safeSpanAttrs = sanitizeLogAttributes(attrs, 24);
            spans.push({
              traceId: hex(x.traceId, 32),
              spanId: hex(x.spanId, 16),
              parentId: x.parentSpanId && String(x.parentSpanId) ? hex(x.parentSpanId, 16) : "",
              name,
              serviceId: scope.serviceId,
              serviceName: scope.serviceName,
              spanKind: spanKindName(x.kind),
              statusCode,
              startMs,
              durationMs,
              route: redactSecrets(
                normalizeRoutePattern(String(attrs["http.route"] ?? attrs["url.path"] ?? "")) ?? "",
              ).slice(0, 256),
              error: Number(obj(x.status ?? {}).code) === 2 ? 1 : 0,
              commit: /^[0-9a-f]{7,64}$/i.test(commit) ? commit : "",
              ...(Object.keys(safeSpanAttrs).length ? { attributes: safeSpanAttrs } : {}),
              ...(events.length ? { events } : {}),
            });
          }
        }
      }
    }
  }
  return { metrics, logs, spans };
}
