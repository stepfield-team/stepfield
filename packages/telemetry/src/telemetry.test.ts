import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectTelemetrySpikes } from "./detector";
import { normalizeLogBatch, normalizeRoutePattern } from "./log-parser";
import { normalizeConnectorSamples } from "./normalizers";
import { computeExpiryDate } from "./schema";
import {
  createClickHouseStore,
  createVictoriaMetricsStore,
  queryMetricRanges,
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
    assert.equal(
      normalizeRoutePattern("/api/watch/one-piece-100"),
      "/api/watch/:slug",
    );
    assert.equal(
      normalizeRoutePattern("/api/watch/solo-leveling-season-2-19413"),
      "/api/watch/:slug",
    );
    assert.equal(normalizeRoutePattern("/v1/projects"), "/v1/projects");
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

  it("correlates two-line Fastify/Pino logs in ascending, descending, and cross-poll order", () => {
    const t1 = Date.now() - 4000;
    const t2 = t1 + 142;
    const reqLine = {
      id: "coolify-log-1",
      timestamp: new Date(t1).toISOString(),
      level: "info" as const,
      serviceName: "anilight-api",
      deploymentId: null,
      message: `{"level":30,"time":${t1},"reqId":"req-29","req":{"method":"GET","url":"/api/proxy?token=<REDACTED>,"host":"api.anilight.live"},"msg":"incoming request"}`,
    };
    const resLine = {
      id: "coolify-log-2",
      timestamp: new Date(t2).toISOString(),
      level: "info" as const,
      serviceName: "anilight-api",
      deploymentId: null,
      message: `{"level":30,"time":${t2},"reqId":"req-29","res":{"statusCode":200},"responseTime":142.3,"msg":"request completed"}`,
    };

    const asc = normalizeLogBatch({
      logs: [reqLine, resLine],
      orgId: "org_1",
      projectId: "proj_1",
      serviceId: "svc_1",
      serviceName: "anilight-api",
      serviceKind: "api",
      provider: "coolify",
      retentionDays: 7,
    });
    assert.equal(asc.routeEvents.length, 1);
    assert.equal(asc.routeEvents[0]?.method, "GET");
    assert.equal(asc.routeEvents[0]?.route_pattern, "/api/proxy");
    assert.equal(asc.routeEvents[0]?.status_code, 200);
    assert.equal(asc.routeEvents[0]?.duration_ms, 142.3);
    assert.equal(Object.keys(asc.pendingRequests).length, 0);

    const desc = normalizeLogBatch({
      logs: [resLine, reqLine],
      orgId: "org_1",
      projectId: "proj_1",
      serviceId: "svc_1",
      serviceName: "anilight-api",
      serviceKind: "api",
      provider: "coolify",
      retentionDays: 7,
    });
    assert.equal(desc.routeEvents.length, 1);
    assert.equal(desc.routeEvents[0]?.route_pattern, "/api/proxy");
    assert.equal(desc.routeEvents[0]?.duration_ms, 142.3);

    // Cross-poll carry-over: Poll 1 sees only incoming request; Poll 2 sees only response.
    const poll1 = normalizeLogBatch({
      logs: [reqLine],
      orgId: "org_1",
      projectId: "proj_1",
      serviceId: "svc_1",
      serviceName: "anilight-api",
      serviceKind: "api",
      provider: "coolify",
      retentionDays: 7,
    });
    assert.equal(poll1.routeEvents.length, 0);
    assert.ok(poll1.pendingRequests["req-29"]);

    const poll2 = normalizeLogBatch({
      logs: [resLine],
      orgId: "org_1",
      projectId: "proj_1",
      serviceId: "svc_1",
      serviceName: "anilight-api",
      serviceKind: "api",
      provider: "coolify",
      retentionDays: 7,
      pendingRequests: poll1.pendingRequests,
    });
    assert.equal(poll2.routeEvents.length, 1);
    assert.equal(poll2.routeEvents[0]?.route_pattern, "/api/proxy");
    assert.equal(Object.keys(poll2.pendingRequests).length, 0);

    // Pass 1 pairs even when incoming request line is already in seenKeys
    const overlapPoll = normalizeLogBatch({
      logs: [reqLine, resLine],
      orgId: "org_1",
      projectId: "proj_1",
      serviceId: "svc_1",
      serviceName: "anilight-api",
      serviceKind: "api",
      provider: "coolify",
      retentionDays: 7,
      seenKeys: new Set(poll1.newSeenKeys),
    });
    assert.equal(overlapPoll.duplicatesSkipped, 1);
    assert.equal(overlapPoll.logEvents.length, 1);
    assert.equal(overlapPoll.routeEvents.length, 1);
    assert.equal(overlapPoll.routeEvents[0]?.route_pattern, "/api/proxy");
  });

  it("parses Traefik, Caddy, Vercel, Cloud Run, Gin, Nginx, Morgan, Hono, and logfmt logs", () => {
    const base = new Date("2026-12-29T12:00:00.000Z");
    const samples = [
      // Traefik JSON (Duration in nanoseconds)
      '{"RequestMethod":"GET","RequestPath":"/v1/anime/42?sort=asc","DownstreamStatus":200,"Duration":24500000,"StartUTC":"2026-12-29T12:01:00.123456789Z"}',
      // Caddy JSON (duration in seconds float)
      '{"ts":1798545660.5,"request":{"method":"POST","uri":"/api/auth/login"},"status":401,"duration":0.082}',
      // Vercel Runtime NDJSON
      '{"timestampInMs":1798545660000,"requestMethod":"GET","requestPath":"/dashboard","responseStatusCode":200,"durationMs":34.2}',
      // Cloud Run / Envoy httpRequest
      '{"severity":"WARNING","httpRequest":{"requestMethod":"DELETE","requestUrl":"https://api.example.com/items/99","status":404,"latency":"0.125s"}}',
      // Go Gin pipe format with microseconds
      '[GIN] 2026/12/29 - 12:01:00 | 200 | 450µs | 10.0.0.1 | GET "/health"',
      // Nginx Combined with CLF timestamp and rt=
      '10.0.0.1 - - [29/Dec/2026:12:01:05 +0000] "GET /filter?genre=sci-fi HTTP/1.1" 502 512 "-" "curl/8.0" rt=1.425',
      // Hono logger()
      '--> GET /api/v1/projects 200 37ms',
      // Express / Morgan
      'GET /api/v1/users/550e8400-e29b-41d4-a716-446655440000 201 42.1 ms - 128',
      // Logfmt
      'level=info method=PATCH path=/api/settings status=200 duration=18.5ms',
      // Build log must be excluded from HTTP route events
      '[build] GET /api/cache 200 12ms',
      // Benign JSON err:null must stay info level
      '{"level":30,"msg":"ok","err":null}',
    ];

    const res = normalizeLogBatch({
      logs: samples.map((message, i) => ({
        id: `coolify-log-x-${i}`,
        timestamp: base.toISOString(),
        level: "info" as const,
        serviceName: "multi-svc",
        deploymentId: null,
        message,
      })),
      orgId: "org_1",
      projectId: "proj_1",
      serviceId: "svc_1",
      serviceName: "multi-svc",
      serviceKind: "api",
      provider: "coolify",
      retentionDays: 14,
    });

    assert.equal(res.routeEvents.length, 9);
    assert.equal(res.routeEvents[0]?.duration_ms, 24.5);
    assert.equal(res.routeEvents[0]?.route_pattern, "/v1/anime/:id");
    assert.equal(res.routeEvents[1]?.duration_ms, 82);
    assert.equal(res.routeEvents[2]?.duration_ms, 34.2);
    assert.equal(res.routeEvents[3]?.route_pattern, "/items/:id");
    assert.equal(res.routeEvents[3]?.duration_ms, 125);
    assert.equal(res.routeEvents[4]?.duration_ms, 0.5);
    assert.equal(res.routeEvents[5]?.route_pattern, "/filter");
    assert.equal(res.routeEvents[5]?.duration_ms, 1425);
    assert.equal(res.routeEvents[5]?.status_code, 502);
    assert.equal(res.routeEvents[6]?.duration_ms, 37);
    assert.equal(res.routeEvents[7]?.route_pattern, "/api/v1/users/:uuid");
    assert.equal(res.routeEvents[8]?.duration_ms, 18.5);
    assert.equal(res.logEvents.find((e) => e.message.includes('"err":null'))?.level, "info");
    assert.equal(res.logEvents.find((e) => e.status_code === 502)?.level, "error");
    assert.equal(res.logEvents.find((e) => e.status_code === 401)?.level, "warn");
  });

  it("extracts Docker ns timestamps, handles bracketed TOD rollover, and deduplicates identical-ms bursts", () => {
    const fallback = new Date("2026-12-29T00:02:00.000Z");
    const burst = [
      {
        id: "coolify-log-b-0",
        timestamp: fallback.toISOString(),
        level: "info" as const,
        serviceName: "worker",
        deploymentId: null,
        message: "2026-12-28T23:59:58.123456789Z job started",
      },
      {
        id: "coolify-log-b-1",
        timestamp: fallback.toISOString(),
        level: "info" as const,
        serviceName: "worker",
        deploymentId: null,
        message: "[23:59:50] [AnimeTosho] checking feed",
      },
      {
        id: "coolify-log-b-2",
        timestamp: fallback.toISOString(),
        level: "info" as const,
        serviceName: "worker",
        deploymentId: null,
        message: "[23:59:50] [AnimeTosho] checking feed",
      },
    ];

    const first = normalizeLogBatch({
      logs: burst,
      orgId: "org_1",
      projectId: "proj_1",
      serviceId: "svc_w",
      serviceName: "worker",
      serviceKind: "worker",
      provider: "coolify",
      retentionDays: 7,
    });
    assert.equal(first.logEvents.length, 3);
    assert.equal(first.logEvents[0]?.ts.toISOString(), "2026-12-28T23:59:58.123Z");
    assert.equal(first.logEvents[0]?.message, "job started");
    // Midnight rollover anchored to previous UTC day
    assert.equal(first.logEvents[1]?.ts.toISOString(), "2026-12-28T23:59:50.000Z");
    // Identical-ms burst entries receive distinct deterministic IDs
    assert.notEqual(first.logEvents[1]?.id, first.logEvents[2]?.id);

    const second = normalizeLogBatch({
      logs: burst,
      orgId: "org_1",
      projectId: "proj_1",
      serviceId: "svc_w",
      serviceName: "worker",
      serviceKind: "worker",
      provider: "coolify",
      retentionDays: 7,
      seenKeys: new Set(first.newSeenKeys),
    });
    assert.equal(second.logEvents.length, 0);
    assert.equal(second.duplicatesSkipped, 3);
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

  it("detects storage caps, DB memory, replication lag, job failures/backlog, TLS expiry, and honors custom thresholds", () => {
    const spikes = detectTelemetrySpikes({
      services: [
        {
          serviceId: "svc_db",
          serviceName: "prod-pg",
          provider: "supabase",
          projectId: "prj_1",
          kind: "database",
          dbMemoryPctSeries: [88, 93],
          dbStorageBytes: 9.1 * 1024 ** 3,
          dbStorageLimitBytes: 10 * 1024 ** 3,
          dbReplicationLagBytes: 120 * 1024 ** 2,
        },
        {
          serviceId: "svc_jobs",
          serviceName: "inngest-prod",
          provider: "inngest",
          projectId: "prj_1",
          kind: "queue",
          jobsCompleted: 70,
          jobsFailed: 30,
          jobsQueued: 240,
        },
        {
          serviceId: "svc_web",
          serviceName: "web-edge",
          provider: "vercel",
          projectId: "prj_1",
          kind: "frontend",
          syntheticTtfbMs: 1850,
          sslDaysRemaining: 2,
        },
      ],
    });

    assert.ok(spikes.some((s) => s.key === "db-mem:svc_db" && s.severity === "critical"));
    assert.ok(spikes.some((s) => s.key === "db-storage:svc_db" && s.severity === "critical"));
    assert.ok(spikes.some((s) => s.key === "db-repl:svc_db" && s.severity === "warning"));
    assert.ok(spikes.some((s) => s.key === "jobs-fail:svc_jobs" && s.severity === "critical"));
    assert.ok(spikes.some((s) => s.key === "jobs-queue:svc_jobs" && s.severity === "warning"));
    assert.ok(spikes.some((s) => s.key === "probe-ttfb:svc_web" && s.severity === "warning"));
    assert.ok(spikes.some((s) => s.key === "ssl-expiry:svc_web" && s.severity === "critical"));

    // Custom relaxed thresholds suppress warning when below the project's custom cap
    const customSpikes = detectTelemetrySpikes({
      services: [
        {
          serviceId: "svc_db",
          serviceName: "prod-pg",
          provider: "supabase",
          projectId: "prj_1",
          kind: "database",
          dbStorageBytes: 8.2 * 1024 ** 3,
          dbStorageLimitBytes: 10 * 1024 ** 3,
          thresholds: { dbStorageWarnPct: 90, dbStorageCritPct: 96 },
        },
      ],
    });
    assert.equal(customSpikes.length, 0);
  });

  it("normalizes signed dotted tokens and multi-word slugs without collapsing static endpoints", () => {
    assert.equal(
      normalizeRoutePattern(
        "/api/lb/e/O_xBNk7XR7DdESsp.ag42M-Zpg_nhCGaga3uKASYmcQmNOK0oAfDnAelgf3aV7IhtOR1M",
      ),
      "/api/lb/e/:token",
    );
    assert.equal(normalizeRoutePattern("/api/watch/casshern-sins-j626"), "/api/watch/:slug");
    assert.equal(normalizeRoutePattern("/api/watch/high-school-dxd"), "/api/watch/:slug");
    assert.equal(
      normalizeRoutePattern("/api/user/notifications/read-all"),
      "/api/user/notifications/read-all",
    );
    assert.equal(
      normalizeRoutePattern("/api/anime/12345/watch-order"),
      "/api/anime/:id/watch-order",
    );
  });

  it("ignores latency-only slow alerts on long-lived /api/inngest or /stream endpoints while keeping 5xx alerts", () => {
    const spikes = detectTelemetrySpikes({
      services: [
        {
          serviceId: "svc_ani",
          serviceName: "anilight-api",
          provider: "coolify",
          projectId: "prj_ani",
          kind: "api",
        },
      ],
      routes: [
        {
          serviceId: "svc_ani",
          provider: "coolify",
          method: "POST",
          routePattern: "/api/inngest",
          requestCount: 38,
          count2xx: 38,
          count4xx: 0,
          count5xx: 0,
          p50Ms: 2288,
          p95Ms: 10462,
          p99Ms: 13627,
          baselineP95Ms: 3040,
          p95DeltaPct: 244,
          isRegressed: true,
        },
        {
          serviceId: "svc_ani",
          provider: "coolify",
          method: "GET",
          routePattern: "/api/v1/logs/stream",
          requestCount: 12,
          count2xx: 12,
          count4xx: 0,
          count5xx: 0,
          p50Ms: 30000,
          p95Ms: 61990,
          p99Ms: 62000,
          baselineP95Ms: 10000,
          p95DeltaPct: 520,
          isRegressed: true,
        },
      ],
    });
    assert.equal(spikes.length, 0);
  });
});

describe("batched VictoriaMetrics ranges", () => {
  const scope = {
    orgId: "org",
    serviceIds: ["one", "two"],
    startMs: 1000,
    endMs: 9000,
    stepSeconds: 60,
  };
  const metrics = { cpu: "sf_compute_cpu_pct", mem: "sf_compute_memory_pct" } as const;

  it("keeps the scope and groups out-of-order series by metric", async () => {
    const selectors: string[] = [];
    const vm = createVictoriaMetricsStore({
      url: "http://localhost",
      fetchImpl: async (input) => {
        selectors.push(new URL(String(input)).searchParams.get("query")!);
        return Response.json({
          status: "success",
          data: {
            result: [
              { metric: { __name__: metrics.mem }, values: [[1, "9"]] },
              { metric: { __name__: metrics.cpu }, values: [[1, "4"]] },
            ],
          },
        });
      },
    });
    const rows = await queryMetricRanges(vm, scope, metrics);
    assert.deepEqual(selectors, [
      '{__name__=~"sf_compute_cpu_pct|sf_compute_memory_pct",org_id="org",service_id=~"one|two"}',
    ]);
    assert.deepEqual(rows.cpu[0]?.values, [[1000, 4]]);
    assert.deepEqual(rows.mem[0]?.values, [[1000, 9]]);
    assert.deepEqual(await queryMetricRanges(vm, { ...scope, serviceIds: [] }, metrics), {
      cpu: [],
      mem: [],
    });
    assert.equal(selectors.length, 1);
  });

  it("retries unsupported selectors individually without multiplying outage traffic", async () => {
    for (const status of [422, 429, 503]) {
      let requests = 0;
      const vm = createVictoriaMetricsStore({
        url: "http://localhost",
        fetchImpl: async () => {
          requests++;
          return new Response(null, { status });
        },
      });
      const result = await queryMetricRanges(vm, scope, metrics);
      assert.deepEqual(result, { cpu: [], mem: [] });
      assert.equal(requests, status === 422 ? 3 : 1);
    }
  });
});
