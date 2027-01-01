/// <reference path="./snappyjs.d.ts" />
import { gunzipSync } from "node:zlib";
import protobuf from "protobufjs";
import snappy from "snappyjs";

// Wire projections of the Prometheus 1.x WriteRequest and OTLP collector messages.
// Fields such as stack traces, instrumentation resources and span events are not persisted.
export const wire = protobuf.parse(`
syntax = "proto3";
message Label { string name = 1; string value = 2; }
message Sample { double value = 1; int64 timestamp = 2; }
message Series { repeated Label labels = 1; repeated Sample samples = 2; }
message WriteRequest { repeated Series timeseries = 1; }
message Value {
  string stringValue = 1; bool boolValue = 2; int64 intValue = 3; double doubleValue = 4;
  List arrayValue = 5; MapValue kvlistValue = 6; bytes bytesValue = 7;
}
message List { repeated Value values = 1; }
message MapValue { repeated Attribute values = 1; }
message Attribute { string key = 1; Value value = 2; }
message Point {
  fixed64 timeUnixNano = 3; double asDouble = 4; sfixed64 asInt = 6;
  repeated Attribute attributes = 7; uint32 flags = 8;
}
message Numbers { repeated Point dataPoints = 1; }
message Bucket {
  fixed64 timeUnixNano = 3; fixed64 count = 4; double sum = 5;
  repeated fixed64 bucketCounts = 6; repeated double explicitBounds = 7;
  repeated Attribute attributes = 9; uint32 flags = 10;
}
message Histogram { repeated Bucket dataPoints = 1; }
message Metric { string name = 1; Numbers gauge = 5; Numbers sum = 7; Histogram histogram = 9; }
message ScopeMetrics { repeated Metric metrics = 2; }
message ResourceMetrics { repeated ScopeMetrics scopeMetrics = 2; }
message Metrics { repeated ResourceMetrics resourceMetrics = 1; }
message Log {
  fixed64 timeUnixNano = 1; int32 severityNumber = 2; string severityText = 3;
  Value body = 5; repeated Attribute attributes = 6;
  bytes traceId = 9; bytes spanId = 10; fixed64 observedTimeUnixNano = 11;
}
message ScopeLogs { repeated Log logRecords = 2; }
message ResourceLogs { Resource resource = 1; repeated ScopeLogs scopeLogs = 2; }
message Logs { repeated ResourceLogs resourceLogs = 1; }
message Status { int32 code = 3; }
message SpanEvent {
  fixed64 timeUnixNano = 1; string name = 2; repeated Attribute attributes = 3;
}
message Span {
  bytes traceId = 1; bytes spanId = 2; bytes parentSpanId = 4; string name = 5;
  int32 kind = 6; fixed64 startTimeUnixNano = 7; fixed64 endTimeUnixNano = 8;
  repeated Attribute attributes = 9; repeated SpanEvent events = 11; Status status = 15;
}
message ScopeSpans { repeated Span spans = 2; }
message Resource { repeated Attribute attributes = 1; }
message ResourceSpans { Resource resource = 1; repeated ScopeSpans scopeSpans = 2; }
message Traces { repeated ResourceSpans resourceSpans = 1; }
`).root;

export type IngestSignal = "metrics" | "logs" | "traces" | "prometheus" | "drain";
export const MAX_BODY = 2 * 1024 * 1024;
export function decodeWire(
  signal: IngestSignal,
  bytes: Uint8Array,
  binary: boolean,
  encoding: string,
): unknown {
  if (bytes.byteLength > MAX_BODY) throw new Error("Encoded body too large");
  if (signal === "prometheus") {
    if (!binary || encoding !== "snappy") throw new Error("Expected Snappy protobuf");
    bytes = snappy.uncompress(bytes, MAX_BODY);
  } else if (encoding === "gzip") {
    bytes = gunzipSync(bytes, { maxOutputLength: MAX_BODY });
  } else if (encoding && encoding !== "identity") throw new Error("Invalid encoding");

  if (signal !== "drain" && binary) {
    const type = wire.lookupType(
      { prometheus: "WriteRequest", metrics: "Metrics", logs: "Logs", traces: "Traces" }[signal],
    );
    return type.toObject(type.decode(bytes), { longs: String, arrays: true });
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim();
  if (signal !== "drain") return JSON.parse(text);
  if (!text) return [];
  if (text.startsWith("[")) return JSON.parse(text);
  if (text.startsWith("{")) {
    try {
      return [JSON.parse(text)];
    } catch {
      /* NDJSON, possibly mixed with access lines */
    }
  }
  return text
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return line;
      }
    });
}
