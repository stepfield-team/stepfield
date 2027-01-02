import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import snappy from "snappyjs";
import { parsePush, sanitizeDimensions, type IngestScope } from "./ingest";
import { wire, decodeWire, MAX_BODY } from "./wire";
import {
  computeLogFingerprint,
  extractLogBatchDedupeKeys,
  extractTraceContextFromLog,
  normalizeLogBatch,
} from "./log-parser";
import { buildCustomSearchSql, createClickHouseStore } from "./stores/clickhouse";
import { serializeVictoriaMetricsJsonLines } from "./stores/victoriametrics";

const now = Date.now();
const nano = String(now) + "000000";
const scope: IngestScope = {
  orgId: "org",
  projectId: "project",
  serviceId: "service",
  serviceKind: "api",
  serviceName: "checkout",
  provider: "coolify",
  retentionDays: 7,
  metricDays: 7,
};
function encode(type: string, body: unknown) {
  const t = wire.lookupType(type);
  return t.encode(t.fromObject(body as object)).finish();
}
test("Remote Write v1 decodes raw Snappy protobuf and pins tenant labels", () => {
  const body = snappy.compress(
    encode("WriteRequest", {
      timeseries: [
        {
          labels: [
            { name: "__name__", value: "latency" },
            { name: "org_id", value: "other" },
            { name: "service_id", value: "wrong" },
            { name: "region", value: "west" },
            { name: "api_key", value: "private" },
          ],
          samples: [
            { value: 0, timestamp: now },
            { value: 3.25, timestamp: now + 1 },
          ],
        },
      ],
    }),
  );
  const batch = parsePush("prometheus", decodeWire("prometheus", body, true, "snappy"), scope, now);
  const result = JSON.parse(serializeVictoriaMetricsJsonLines(batch.metrics));
  assert.deepEqual(result.values, [0, 3.25]);
  assert.equal(result.metric.org_id, "org");
  assert.equal(result.metric.service_id, "service");
  assert.equal(result.metric.region, "west");
  assert(!("api_key" in result.metric));
  assert.throws(() => decodeWire("prometheus", body, true, "gzip"));
});
test("OTLP/HTTP protobuf and gzip JSON gauges, sums and cumulative histogram buckets agree", () => {
  const payload = {
    resourceMetrics: [
      {
        scopeMetrics: [
          {
            metrics: [
              { name: "queue.size", gauge: { dataPoints: [{ timeUnixNano: nano, asInt: "0" }] } },
              { name: "count", sum: { dataPoints: [{ timeUnixNano: nano, asDouble: 4 }] } },
              {
                name: "response",
                histogram: {
                  dataPoints: [
                    {
                      timeUnixNano: nano,
                      count: "5",
                      sum: 12,
                      explicitBounds: [1, 2],
                      bucketCounts: ["1", "1", "3"],
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
    ],
  };
  for (const data of [
    decodeWire("metrics", encode("Metrics", payload), true, ""),
    decodeWire("metrics", gzipSync(JSON.stringify(payload)), false, "gzip"),
  ]) {
    const { metrics } = parsePush("metrics", data, scope, now);
    assert.deepEqual(
      metrics.map((m) => m.value),
      [0, 4, 5, 12, 1, 2, 5],
    );
    assert.equal(metrics[0].metric, "queue_size");
    assert.equal(metrics.at(-1)?.labels.extra?.le, "+Inf");
  }
});
test("OTLP protobuf span IDs become lowercase hex with duration and route", () => {
  const body = encode("Traces", {
    resourceSpans: [
      {
        scopeSpans: [
          {
            spans: [
              {
                traceId: Buffer.alloc(16, 0xaa),
                spanId: Buffer.alloc(8, 0x55),
                name: "GET /orders?token=bad",
                status: { code: 2 },
                startTimeUnixNano: nano,
                endTimeUnixNano: String(now + 10) + "000000",
                attributes: [{ key: "http.route", value: { stringValue: "/orders" } }],
              },
            ],
          },
        ],
      },
    ],
  });
  const { spans } = parsePush("traces", decodeWire("traces", body, true, ""), scope, now);
  assert.equal(spans[0].traceId, "a".repeat(32));
  assert.equal(spans[0].route, "/orders");
  assert.equal(spans[0].error, 1);
  assert.equal(spans[0].durationMs, 10);
  assert(!JSON.stringify(spans).includes("bad"));
});
test("OTLP logs and Cloudflare HTTP Logpush produce redacted route events", () => {
  const payload = {
    resourceLogs: [
      {
        scopeLogs: [
          {
            logRecords: [
              {
                timeUnixNano: nano,
                severityNumber: 17,
                body: {
                  stringValue:
                    '{"method":"GET","url":"/a?token=private","statusCode":500,"password":"private"}',
                },
              },
            ],
          },
        ],
      },
    ],
  };
  const { logs } = parsePush(
    "logs",
    decodeWire("logs", encode("Logs", payload), true, ""),
    scope,
    now,
  );
  const cf = JSON.stringify({
    ClientRequestMethod: "GET",
    ClientRequestURI: "/checkout",
    EdgeResponseStatus: 200,
    EdgeStartTimestamp: nano,
  });
  const drain = parsePush(
    "drain",
    decodeWire("drain", gzipSync(cf + "\n" + cf), false, "gzip"),
    scope,
    now,
  );
  assert(!logs[0].message.includes("private"));
  const result = normalizeLogBatch({ ...scope, logs: [...logs, ...drain.logs] });
  assert.deepEqual(result.routeEvents.map((r) => r.status_code).sort(), [200, 200, 500]);
});
test("OTLP HTTP attributes and structured log bodies keep route and request correlation together", () => {
  const record = {
    timeUnixNano: nano,
    traceId: Buffer.alloc(16, 1),
    body: { stringValue: '{"reqId":"abc","durationMs":246}' },
    attributes: [
      { key: "http.request.method", value: { stringValue: "POST" } },
      { key: "http.route", value: { stringValue: "/checkout" } },
      { key: "http.response.status_code", value: { intValue: "503" } },
      { key: "authorization", value: { stringValue: "private" } },
    ],
  };
  const body = encode("Logs", { resourceLogs: [{ scopeLogs: [{ logRecords: [record] }] }] });
  const { logs } = parsePush("logs", decodeWire("logs", body, true, ""), scope, now);
  const entry = JSON.parse(logs[0].message);
  assert.equal(entry.reqId, "abc");
  assert.equal(entry.traceId, "01".repeat(16));
  assert(!logs[0].message.includes("private"));
  assert.equal(normalizeLogBatch({ ...scope, logs }).routeEvents[0].status_code, 503);
});
test("drains retain custom fields and pair split JSON records with message fields", () => {
  const { logs } = parsePush(
    "drain",
    [
      { message: "start", reqId: "a", req: { method: "GET", url: "/health" } },
      { message: "end", reqId: "a", res: { statusCode: 503 }, responseTime: 30 },
      { message: "notice", shard: "west" },
      { log: '{"method":"POST","path":"/events","statusCode":202}', stream: "stdout" },
    ],
    scope,
    now,
  );
  assert.equal(JSON.parse(logs[2].message).shard, "west");
  assert.deepEqual(
    normalizeLogBatch({ ...scope, logs })
      .routeEvents.map((r) => r.status_code)
      .sort(),
    [202, 503],
  );
});
test("Invalid, inflated, expired and unsupported batches fail explicitly", () => {
  assert.throws(() => decodeWire("metrics", gzipSync(Buffer.alloc(MAX_BODY + 1)), false, "gzip"));
  assert.throws(() =>
    decodeWire("prometheus", snappy.compress(new Uint8Array(MAX_BODY + 1)), true, "snappy"),
  );
  assert.throws(() => parsePush("metrics", {}, scope));
  assert.throws(() =>
    parsePush(
      "prometheus",
      {
        timeseries: [
          { labels: [{ name: "__name__", value: "m" }], samples: [{ timestamp: 1, value: 5 }] },
        ],
      },
      scope,
    ),
  );
  assert.throws(() =>
    parsePush(
      "metrics",
      { resourceMetrics: [{ scopeMetrics: [{ metrics: [{ name: "invalid", summary: {} }] }] }] },
      scope,
    ),
  );
});

test("computeLogFingerprint collapses dynamic IDs, emails, and numbers", () => {
  const a = computeLogFingerprint(
    "Timeout connecting user alice@example.com req 550e8400-e29b-41d4-a716-446655440000 after 512ms",
  );
  const b = computeLogFingerprint(
    "Timeout connecting user bob@corp.io req 123e4567-e89b-12d3-a456-426614174000 after 998ms",
  );
  assert.equal(a.length, 16);
  assert.equal(a, b);
});

test("extractTraceContextFromLog reads W3C traceparent, JSON fields, and plain text", () => {
  const tid = "1".repeat(32);
  const sid = "2".repeat(16);
  const tp = extractTraceContextFromLog(`GET /api traceparent=00-${tid}-${sid}-01`);
  assert.equal(tp.traceId, tid);
  assert.equal(tp.spanId, sid);

  const fromJson = extractTraceContextFromLog(
    JSON.stringify({ trace_id: "a".repeat(32), span_id: "b".repeat(16), commitSha: "deadbeef1234" }),
  );
  assert.equal(fromJson.traceId, "a".repeat(32));
  assert.equal(fromJson.spanId, "b".repeat(16));
  assert.equal(fromJson.commitSha, "deadbeef1234");
});

test("OTLP traces preserve spanKind, statusCode, redacted attributes, and events", () => {
  const body = encode("Traces", {
    resourceSpans: [
      {
        resource: {
          attributes: [{ key: "vcs.ref.head.revision", value: { stringValue: "abcdef1234567" } }],
        },
        scopeSpans: [
          {
            spans: [
              {
                traceId: Buffer.alloc(16, 0x11),
                spanId: Buffer.alloc(8, 0x22),
                kind: 2,
                name: "POST /checkout",
                startTimeUnixNano: nano,
                endTimeUnixNano: String(now + 42) + "000000",
                status: { code: 2 },
                attributes: [
                  { key: "http.route", value: { stringValue: "/checkout" } },
                  { key: "http.response.status_code", value: { intValue: "502" } },
                  { key: "api_key", value: { stringValue: "secret-should-drop" } },
                ],
                events: [
                  {
                    name: "exception",
                    timeUnixNano: nano,
                    attributes: [{ key: "exception.type", value: { stringValue: "TimeoutError" } }],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  });
  const { spans } = parsePush("traces", decodeWire("traces", body, true, ""), scope, now);
  assert.equal(spans[0].spanKind, "SERVER");
  assert.equal(spans[0].statusCode, 502);
  assert.equal(spans[0].commit, "abcdef1234567");
  assert.equal(spans[0].serviceName, "checkout");
  assert.equal(spans[0].attributes?.api_key, undefined);
  assert.equal(spans[0].events?.[0]?.name, "exception");
});

test("buildCustomSearchSql parameterizes tenant-scoped queries and blocks injection", () => {
  const built = buildCustomSearchSql("stepfield_telemetry", {
    orgId: "org_123",
    projectId: "proj_1",
    since: new Date(now - 3600_000),
    until: new Date(now),
    query: {
      dataset: "logs",
      hours: 6,
      search: "timeout'; DROP TABLE sf_logs; --",
      filters: [
        { field: "status_code", op: "gte", value: 500 },
        { field: "attr.db.system", op: "eq", value: "postgresql" },
      ],
      groupBy: ["route_pattern", "hour"],
      metrics: ["count", "p95", "uniq_traces"],
      orderBy: "p95",
      orderDir: "desc",
      limit: 50,
    },
  });
  assert.equal(built.mode, "grouped");
  assert.ok(built.sql.includes("org_id = {orgId:String}"));
  assert.ok(built.sql.includes("expires_at > now()"));
  assert.ok(!built.sql.includes("DROP TABLE"));
  assert.ok(built.sql.includes("attributes["));
  assert.ok(built.sql.includes("ORDER BY p95 DESC"));
  assert.equal(built.params.orgId, "org_123");

  assert.throws(() =>
    buildCustomSearchSql("stepfield_telemetry", {
      orgId: "org_123",
      since: new Date(now - 3600_000),
      until: new Date(now),
      query: {
        dataset: "logs",
        hours: 6,
        filters: [{ field: "message; DROP TABLE sf_logs", op: "eq", value: "x" }],
        groupBy: [],
        metrics: [],
        orderDir: "desc",
        limit: 10,
      },
    }),
  );
  assert.throws(() =>
    buildCustomSearchSql("stepfield_telemetry", {
      orgId: "org_123",
      since: new Date(now - 3600_000),
      until: new Date(now),
      query: {
        dataset: "routes",
        hours: 6,
        filters: [{ field: "attr.foo", op: "eq", value: "bar" }],
        groupBy: [],
        metrics: [],
        orderDir: "desc",
        limit: 10,
      },
    }),
  );
});

test("sanitizeDimensions drops high-cardinality labels and bounds extra label count", () => {
  const cleaned = sanitizeDimensions({
    region: "iad",
    env: "prod",
    pod_name: "api-7f9b",
    container_id: "c123",
    instance: "10.0.0.4:3000",
    commit_sha: "abcdef1",
    deployment_id: "dpl_9",
    uuid: "550e8400-e29b-41d4-a716-446655440000",
    client_ip: "203.0.113.10",
    k1: "a",
    k2: "b",
    k3: "c",
    k4: "d",
    k5: "e",
    k6: "f",
    k7: "g",
    k8: "h",
    k9: "i",
  });
  assert.equal(cleaned.region, "iad");
  assert.equal(cleaned.env, "prod");
  assert.equal(cleaned.pod_name, undefined);
  assert.equal(cleaned.container_id, undefined);
  assert.equal(cleaned.instance, undefined);
  assert.equal(cleaned.commit_sha, undefined);
  assert.equal(cleaned.deployment_id, undefined);
  assert.equal(cleaned.uuid, undefined);
  assert.equal(cleaned.client_ip, undefined);
  assert.ok(Object.keys(cleaned).length <= 8);
});

test("extractLogBatchDedupeKeys matches normalizeLogBatch newSeenKeys 1:1", () => {
  const rawLogs = [
    {
      id: "coolify-log-0",
      timestamp: new Date(now - 2000).toISOString(),
      level: "info" as const,
      serviceName: "checkout",
      deploymentId: null,
      message: "GET /health 200 12ms",
    },
    {
      id: "coolify-log-1",
      timestamp: new Date(now - 2000).toISOString(),
      level: "info" as const,
      serviceName: "checkout",
      deploymentId: null,
      message: "GET /health 200 12ms",
    },
    {
      id: "provider-unique-42",
      timestamp: new Date(now - 1000).toISOString(),
      level: "error" as const,
      serviceName: "checkout",
      deploymentId: null,
      message: "Connection reset",
    },
  ];
  const precomputed = extractLogBatchDedupeKeys(rawLogs, scope.serviceId);
  const normalized = normalizeLogBatch({ ...scope, logs: rawLogs });
  assert.deepEqual(precomputed, normalized.newSeenKeys);
});

test("ClickHouse store enables async_insert on writes and server-side guardrails on reads", async () => {
  const urls: string[] = [];
  const store = createClickHouseStore({
    url: "http://127.0.0.1:8123",
    database: "stepfield_telemetry",
    fetchImpl: async (input) => {
      urls.push(String(input));
      return new Response("", { status: 200 });
    },
  });
  await store.insertLogs([
    {
      id: "sf_1",
      org_id: "org",
      project_id: "proj",
      service_id: "svc",
      provider: "coolify",
      service_name: "api",
      deployment_id: "",
      level: "info",
      route_pattern: "/health",
      method: "GET",
      status_code: 200,
      duration_ms: 10,
      message: "ok",
      ts: new Date(now),
      expires_at: new Date(now + 86_400_000),
    },
  ]);
  await store.queryLogs({ orgId: "org", since: new Date(now - 3600_000), search: "timeout" });

  const writeParams = new URL(urls[0]!).searchParams;
  assert.equal(writeParams.get("async_insert"), "1");
  assert.equal(writeParams.get("wait_for_async_insert"), "0");

  const readParams = new URL(urls[1]!).searchParams;
  assert.equal(readParams.get("max_execution_time"), "6");
  assert.equal(readParams.get("max_memory_usage"), "2147483648");
  assert.equal(readParams.get("cancel_http_readonly_queries_on_client_close"), "1");
});