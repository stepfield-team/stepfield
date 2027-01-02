import { createHash, randomUUID } from "node:crypto";
import { Hono } from "hono";
import type { ProviderId } from "@stepfield/contracts";
import { and, eq } from "@stepfield/db/operators";
import { monitors, projectServices, projects, services } from "@stepfield/db/schema";
import {
  decodeWire,
  MAX_BODY,
  normalizeLogBatch,
  parsePush,
  type IngestSignal,
} from "@stepfield/telemetry";
import type { ApiEnvVariables, ApiServices } from "../context";
import { getOrgPlanContext } from "../lib/billing";
import { enforceLogIngestionQuota } from "../lib/log-quota";
import { ingestDigest } from "../lib/monitoring";

async function boundedBody(request: Request) {
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (reader)
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  return Buffer.concat(chunks);
}

export function createIngestRouter(api: ApiServices) {
  const router = new Hono<{ Variables: ApiEnvVariables }>();
  router.post("*", async (c) => {
    const path = c.req.path.split("/ingest/")[1];
    const signal: IngestSignal | undefined =
      path === "prometheus"
        ? "prometheus"
        : path === "otlp/v1/metrics"
          ? "metrics"
          : path === "otlp/v1/logs"
            ? "logs"
            : path === "otlp/v1/traces"
              ? "traces"
              : /^logs\/(coolify|vercel|render|cloudflare|generic)$/.test(path)
                ? "drain"
                : undefined;
    if (!signal) return c.json({ error: "unknown_signal" }, 404);
    const bearer = c.req
      .header("authorization")
      ?.match(/^Bearer (sf_ingest_[a-zA-Z0-9_-]{43})$/i)?.[1];
    if (!bearer) return c.json({ error: "ingest_key_required" }, 401);
    const keyHash = ingestDigest(bearer);
    const scopeCacheKey = `telemetry:ingest:scope:${keyHash}`;
    type CachedScope = {
      key: string;
      orgId: string;
      projectId: string;
      serviceId: string;
      serviceName: string;
      serviceKind: string;
      provider: string;
    };
    let scope: CachedScope | null | undefined;
    const cachedRaw = await api.redis.get(scopeCacheKey).catch(() => null);
    if (cachedRaw === "NONE") {
      return c.json({ error: "invalid_ingest_key" }, 401);
    }
    if (cachedRaw) {
      try {
        scope = JSON.parse(cachedRaw) as CachedScope;
      } catch {
        scope = undefined;
      }
    }
    if (!scope) {
      const [dbScope] = await api.db
        .select({
          key: monitors.id,
          orgId: monitors.organizationId,
          projectId: projectServices.projectId,
          serviceId: services.id,
          serviceName: services.name,
          serviceKind: services.kind,
          provider: services.provider,
        })
        .from(monitors)
        .innerJoin(projectServices, eq(projectServices.id, monitors.linkId))
        .innerJoin(services, eq(services.id, projectServices.serviceId))
        .innerJoin(projects, eq(projects.id, projectServices.projectId))
        .where(
          and(
            eq(monitors.keyHash, keyHash),
            eq(monitors.kind, "key"),
            eq(services.organizationId, monitors.organizationId),
            eq(projects.organizationId, monitors.organizationId),
            eq(projectServices.organizationId, monitors.organizationId),
            eq(projects.status, "active"),
          ),
        )
        .limit(1);
      scope = dbScope ?? null;
      await api.redis
        .set(scopeCacheKey, scope ? JSON.stringify(scope) : "NONE", "EX", scope ? 60 : 10)
        .catch(() => undefined);
    }
    if (!scope) return c.json({ error: "invalid_ingest_key" }, 401);
    const rate = `telemetry:push:rate:${scope.key}:${Math.floor(Date.now() / 60000)}`;
    const count = await api.redis.multi().incr(rate).expire(rate, 120).exec();
    if (!count || count[0][0]) return c.json({ error: "try_again" }, 503);
    if (Number(count[0][1]) > 240) {
      c.header("Retry-After", "30");
      return c.json({ error: "rate_limited" }, 429);
    }
    const content = c.req.header("content-type")?.toLowerCase() ?? "";
    const encoding = c.req.header("content-encoding")?.toLowerCase() ?? "";
    const binary = content.split(";")[0].trim() === "application/x-protobuf";
    if (
      signal === "prometheus" &&
      (!binary || encoding !== "snappy" || content.includes("write.v2"))
    )
      return c.json({ error: "expected_remote_write_v1" }, 415);
    if (signal !== "drain" && !binary && !content.startsWith("application/json"))
      return c.json({ error: "expected_otlp_http" }, 415);
    const body = await boundedBody(c.req.raw);
    if (!body) return c.json({ error: "payload_too_large" }, 413);
    const { entitlements } = await getOrgPlanContext(api.db, scope.orgId);
    const tenant = {
      ...scope,
      provider: scope.provider as ProviderId,
      retentionDays: entitlements.logRetentionDays,
      metricDays: entitlements.metricRetentionDays,
    };
    let batch;
    try {
      const decoded = decodeWire(signal, body, binary, encoding);
      if (
        path === "logs/cloudflare" &&
        Array.isArray(decoded) &&
        decoded.length === 1 &&
        decoded[0]?.content === "test"
      )
        return c.body(null, 204);
      batch = parsePush(signal, decoded, tenant);
    } catch {
      return c.json({ error: "invalid_or_expired_telemetry" }, 400);
    }
    const { vm, clickhouse } = api.telemetry;
    if (
      (batch.metrics.length && !vm.isConfigured()) ||
      ((batch.spans.length || batch.logs.length) && !clickhouse.isConfigured())
    )
      return c.json({ error: "telemetry_store_unavailable" }, 503);
    const ok = () =>
      signal === "prometheus" || signal === "drain"
        ? c.body(null, 204)
        : binary
          ? new Response(new Uint8Array(), {
              headers: { "Content-Type": "application/x-protobuf" },
            })
          : c.json({});
    const hash = createHash("sha256")
      .update(path)
      .update(c.req.header("idempotency-key") ?? "")
      .update(body)
      .digest("hex");
    const dedup = `telemetry:push:batch:${scope.key}:${hash}`;
    // Only serialize stateful signals that read/write cross-batch pendingRequests carry state.
    // Stateless metrics/traces allow concurrent multi-replica pushes with per-batch dedup.
    const needsCarryLock = signal === "logs" || signal === "drain";
    const lock = `telemetry:push:lock:${scope.key}:${signal}`;
    const nonce = randomUUID();
    if (needsCarryLock && !(await api.redis.set(lock, nonce, "EX", 60, "NX"))) {
      c.header("Retry-After", "1");
      return c.json({ error: "retry_later" }, 429);
    }
    try {
      if (await api.redis.exists(dedup)) return ok();
      const pending = `telemetry:push:pending:${scope.key}:${signal}`;
      const carry = batch.logs.length ? await api.redis.get(pending) : null;
      const normalized = normalizeLogBatch({
        ...tenant,
        logs: batch.logs,
        pendingRequests: carry ? JSON.parse(carry) : {},
      });
      const now = Date.now();
      if (
        normalized.logEvents.some(
          (l) => l.ts.getTime() > now + 300000 || l.expires_at.getTime() <= now,
        )
      )
        return c.json({ error: "outside_retention" }, 400);
      const points = batch.metrics.concat(normalized.httpMetrics);
      if (points.length && !vm.isConfigured()) return c.json({ error: "metrics_unavailable" }, 503);
      // Checkpoint each store only after its write. A failed delivery remains retryable.
      const write = async (part: string, run: () => Promise<unknown>) => {
        const key = dedup + ":" + part;
        if (await api.redis.exists(key)) return;
        await run();
        await api.redis.set(key, "1", "EX", 600);
      };
      let logEventsToWrite = normalized.logEvents;
      if (logEventsToWrite.length > 0) {
        const quotaDecision = await enforceLogIngestionQuota(
          api.redis,
          scope.orgId,
          logEventsToWrite,
          entitlements,
        );
        if (quotaDecision.allowed.length === 0 && points.length === 0 && batch.spans.length === 0) {
          c.header("Retry-After", quotaDecision.limitHit === "hourly" ? "300" : "3600");
          return c.json(
            {
              error: "log_quota_exceeded",
              scope: quotaDecision.limitHit,
              monthlyLimit: quotaDecision.monthlyLimit,
            },
            429,
          );
        }
        logEventsToWrite = quotaDecision.allowed;
      }

      if (points.length) await write("metrics", () => vm.writeMetrics(points));
      if (batch.spans.length)
        await write("spans", () => clickhouse.insertSpans(tenant, batch.spans));
      if (logEventsToWrite.length)
        await write("logs", () => clickhouse.insertLogs(logEventsToWrite));
      if (normalized.routeEvents.length)
        await write("routes", () => clickhouse.insertRouteEvents(normalized.routeEvents));
      // Throttle last_seen DB writes to once per 60s per key so high-frequency OTLP/Prom pushes don't hammer Postgres.
      const shouldTouchSeen = await api.redis
        .set(`telemetry:ingest:seen:${scope.key}`, "1", "EX", 60, "NX")
        .then((r) => r === "OK")
        .catch(() => true);
      if (shouldTouchSeen) {
        await api.db
          .update(monitors)
          .set({ lastSeen: new Date(), state: "receiving" })
          .where(eq(monitors.id, scope.key));
      }
      const tx = api.redis.multi().set(dedup, "1", "EX", 600);
      if (batch.logs.length) tx.set(pending, JSON.stringify(normalized.pendingRequests), "EX", 180);
      await tx.exec();
      return ok();
    } catch {
      return c.json({ error: "delivery_incomplete" }, 503);
    } finally {
      if (needsCarryLock) {
        await api.redis.eval(
          "if redis.call('get',KEYS[1]) == ARGV[1] then return redis.call('del',KEYS[1]) end",
          1,
          lock,
          nonce,
        );
      }
    }
  });
  return router;
}
