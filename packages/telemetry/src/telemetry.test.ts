import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectTelemetrySpikes } from "./detector";
import { normalizeLogBatch, normalizeRoutePattern } from "./log-parser";
import { normalizeConnectorSamples } from "./normalizers";
import { computeExpiryDate } from "./schema";
import {
  createClickHouseStore,
  createVictoriaMetricsStore,
  serializeVictoriaMetricsJsonLines,
} from "./stores/index";

describe("@stepfield/telemetry log parser & plan-based TTL", () => {
  it("normalizes dynamic paths and skips static assets", () => {
    assert.equal(normalizeRoutePattern("/filter?genre=action&sort=popular"), "/filter");
    assert.equal(normalizeRoutePattern("/api/v1/items/98231"), "/api/v1/items/:id");
    assert.equal(
      normalizeRoutePattern("/api/v1/orgs/550e8400-e29b-41d4-a716-446655440000"),
      "/api/v1/orgs/:uuid",
    );
    assert.equal(
      normalizeRoutePattern("/api/v1/projects/<REDACTED>"),
      "/api/v1/projects/:slug",
    );
    assert.equal(
      normalizeRoutePattern("/api/v1/projects/[REDACTED]/board"),
      "/api/v1/projects/:slug/board",
    );
    assert.equal(normalizeRoutePattern("/_next/static/chunk.js"), null);
  });

  it("redacts secrets and sets per-row expires_at according to plan logRetentionDays", () => {
    const baseTs = new Date("2026-12-29T12:00:00.000Z");

    const starter = normalizeLogBatch({
      logs: [
        {
          id: "log-1",
          timestamp: baseTs.toISOString(),
          level: "error",
          serviceName: "anilight-api",
          deploymentId: "dep-1",
          message:
            '{"method":"GET","path":"/filter?q=naruto","status":500,"durationMs":2450,"token":"ghp_1234567890abcdefghijklmnopqrstuvwxyz1234"}',
        },
      ],
      orgId: "org_1",
      projectId: "proj_1",
      serviceId: "svc_1",
      serviceName: "anilight-api",
      serviceKind: "api",
      provider: "coolify",
      retentionDays: 7,
    });

    assert.equal(starter.logEvents.length, 1);
    assert.equal(starter.routeEvents.length, 1);
    assert.equal(starter.routeEvents[0]?.route_pattern, "/filter");
    assert.equal(starter.routeEvents[0]?.duration_ms, 2450);
    assert.ok(!starter.logEvents[0]!.message.includes("ghp_1234567890"));
    assert.equal(
      starter.logEvents[0]!.expires_at.getTime() - baseTs.getTime(),
      7 * 86_400_000,
    );

    const teamExpiry = computeExpiryDate(baseTs, 365);
    assert.equal(teamExpiry.getTime() - baseTs.getTime(), 365 * 86_400_000);
    assert.ok(starter.httpMetrics.some((m) => m.metric === "sf_http_5xx" && m.value === 1));
    assert.ok(starter.httpMetrics.some((m) => m.metric === "sf_http_latency_p95_ms" && m.value === 2450));
  });
});

describe("@stepfield/telemetry normalizers & stores", () => {
  it("normalizes container, Postgres, and cache samples into canonical units", () => {
    const start = new Date("2026-12-29T12:00:00.000Z");
    const end = new Date("2026-12-29T12:05:00.000Z");
    const svcMap = new Map([
      ["app_1", { id: "svc_app", projectId: "prj_1", kind: "api" }],
      ["pg_1", { id: "svc_pg", projectId: "prj_1", kind: "database" }],
    ]);

    const { metrics } = normalizeConnectorSamples({
      orgId: "org_1",
      provider: "coolify",
      serviceByExternalId: svcMap,
      retentionDays: 30,
      samples: [
        {
          serviceExternalId: "app_1",
          category: "compute",
          bucketStart: start,
          bucketEnd: end,
          metrics: { cpuPct: 88.4, memoryMb: 512, memoryLimitMb: 1024, diskPct: 42 },
        },
        {
          serviceExternalId: "pg_1",
          category: "database",
          bucketStart: start,
          bucketEnd: end,
          metrics: { activeConnections: 44, maxConnections: 50, cacheHitRatioPct: 91.2, deadlocks: 2 },
        },
      ],
    });

    assert.equal(metrics.find((m) => m.metric === "sf_compute_cpu_pct")?.value, 88.4);
    assert.equal(metrics.find((m) => m.metric === "sf_compute_memory_pct")?.value, 50);
    assert.equal(metrics.find((m) => m.metric === "sf_db_connections_active")?.value, 44);
    assert.equal(metrics.find((m) => m.metric === "sf_db_deadlocks")?.value, 2);

    const lines = serializeVictoriaMetricsJsonLines(metrics);
    assert.ok(lines.includes('"__name__":"sf_compute_cpu_pct"'));
    assert.ok(lines.includes('"org_id":"org_1"'));
  });

  it("enforces org_id scoping on VictoriaMetrics and ClickHouse HTTP requests", async () => {
    const seenUrls: string[] = [];
    const vm = createVictoriaMetricsStore({
      url: "http://127.0.0.1:8428",
      fetchImpl: async (url) => {
        seenUrls.push(String(url));
        return new Response(JSON.stringify({ status: "success", data: { result: [] } }), {
          status: 200,
        });
      },
    });

    const selector = vm.buildScopedSelector("sf_compute_cpu_pct", "org_42", ["svc_1"]);
    assert.match(selector, /org_id="org_42"/);
    assert.match(selector, /service_id=~"svc_1"/);
    await vm.queryInstant(selector);
    assert.ok(seenUrls[0]?.includes("/api/v1/query"));

    let chSql = "";
    const ch = createClickHouseStore({
      url: "http://127.0.0.1:8123",
      database: "stepfield_telemetry",
      fetchImpl: async (_url, init) => {
        chSql = String(init?.body ?? "");
        return new Response("", { status: 200 });
      },
    });
    await ch.queryLogs({
      orgId: "org_42",
      routePattern: "/filter",
      since: new Date("2026-12-22T00:00:00.000Z"),
    });
    assert.match(chSql, /org_id = \{orgId:String\}/);
    assert.match(chSql, /expires_at > now\(\)/);
  });
});

describe("@stepfield/telemetry spike detector", () => {
  it("detects CPU spike, Postgres connection/deadlock storm, and slow /filter route regression", () => {
    const spikes = detectTelemetrySpikes({
      services: [
        {
          serviceId: "svc_api",
          serviceName: "anilight-api",
          provider: "coolify",
          projectId: "prj_ani",
          kind: "api",
          cpuPctSeries: [14, 15, 16, 15, 17, 15, 89],
          memoryPctSeries: [40, 42, 43, 44, 45, 93],
        },
        {
          serviceId: "svc_pg",
          serviceName: "anilight-postgres",
          provider: "coolify",
          projectId: "prj_ani",
          kind: "database",
          dbConnectionsActive: 94,
          dbConnectionsMax: 100,
          dbDeadlocks: 3,
          dbCacheHitPct: 71.5,
        },
      ],
      routes: [
        {
          serviceId: "svc_api",
          provider: "coolify",
          method: "GET",
          routePattern: "/filter",
          requestCount: 42,
          count2xx: 40,
          count4xx: 0,
          count5xx: 2,
          p50Ms: 680,
          p95Ms: 2840,
          p99Ms: 3900,
          baselineP95Ms: 140,
          p95DeltaPct: 1929,
          isRegressed: true,
        },
      ],
    });

    assert.ok(spikes.some((s) => s.key === "cpu:svc_api" && s.severity === "critical"));
    assert.ok(spikes.some((s) => s.key === "db-conn:svc_pg" && s.severity === "critical"));
    assert.ok(spikes.some((s) => s.key === "db-deadlocks:svc_pg" && s.severity === "critical"));
    assert.ok(spikes.some((s) => s.key === "db-cache:svc_pg" && s.severity === "critical"));
    assert.ok(
      spikes.some(
        (s) =>
          s.key === "route-slow:svc_api:GET:/filter" &&
          s.routePattern === "/filter" &&
          s.severity === "critical",
      ),
    );
  });

  it("stays quiet when services and routes are healthy", () => {
    const spikes = detectTelemetrySpikes({
      services: [
        {
          serviceId: "svc_ok",
          serviceName: "healthy-api",
          provider: "railway",
          projectId: "prj_1",
          kind: "api",
          cpuPctSeries: [18, 20, 19, 21, 18, 22, 21],
          memoryPctSeries: [44, 45, 44, 46, 45, 45],
          diskPctLatest: 35,
          dbConnectionsActive: 12,
          dbConnectionsMax: 100,
          dbCacheHitPct: 99.2,
          dbDeadlocks: 0,
        },
      ],
      routes: [
        {
          serviceId: "svc_ok",
          provider: "railway",
          method: "GET",
          routePattern: "/health",
          requestCount: 120,
          count2xx: 120,
          count4xx: 0,
          count5xx: 0,
          p50Ms: 12,
          p95Ms: 28,
          p99Ms: 42,
          baselineP95Ms: 24,
          p95DeltaPct: 17,
          isRegressed: false,
        },
      ],
    });
    assert.equal(spikes.length, 0);
  });
});
