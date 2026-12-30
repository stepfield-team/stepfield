import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import snappy from "snappyjs";
import { parsePush, type IngestScope } from "./ingest";
import { wire, decodeWire, MAX_BODY } from "./wire";
import { normalizeLogBatch } from "./log-parser";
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