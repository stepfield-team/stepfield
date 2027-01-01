import { getConnector, type SyncedService } from "@stepfield/connectors";
import type { ProjectBackfillStatus, ProviderId } from "@stepfield/contracts";
import { and, asc, eq } from "@stepfield/db/operators";
import { providerConnections, services, projectServices, projects } from "@stepfield/db/schema";
import {
  normalizeConnectorSamples,
  normalizeLogBatch,
  type ServiceLookupMeta,
} from "@stepfield/telemetry";
import type { ApiServices } from "../context";
import { getFreshCredentials } from "../lib/credentials";
import { getOrgPlanContext } from "../lib/billing";

// Only range-aware adapters. Live log tails and point-in-time snapshots cannot reconstruct history.
const supportsRange = new Set([
  "vercel",
  "railway",
  "render",
  "fly",
  "neon",
  "posthog",
  "google_analytics",
  "sentry",
  "better_stack",
  "cloudflare_dns",
  "upstash",
]);

const COOLIFY_LOG_KINDS = new Set([
  "proxy",
  "api",
  "fullstack",
  "frontend",
  "worker",
  "db_proxy",
  "database",
  "cache",
  "queue",
]);

export function projectBackfillStatusKey(projectId: string): string {
  return `telemetry:project-backfill:${projectId}`;
}

export async function setProjectBackfillStatus(
  api: ApiServices,
  projectId: string,
  status: ProjectBackfillStatus,
): Promise<void> {
  await api.redis
    .set(projectBackfillStatusKey(projectId), JSON.stringify(status), "EX", 86_400)
    .catch(() => undefined);
}

export async function getProjectBackfillStatus(
  api: ApiServices,
  projectId: string,
): Promise<ProjectBackfillStatus | null> {
  try {
    const raw = await api.redis.get(projectBackfillStatusKey(projectId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ProjectBackfillStatus;
    if (!parsed || typeof parsed.state !== "string" || typeof parsed.days !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function backfillProviderMetrics(
  api: ApiServices,
  maxDays: number,
  scope?: { organizationId?: string; projectId?: string | null },
): Promise<{ backfilledServices: number; pointsWritten: number }> {
  if (!maxDays || (!api.telemetry.vm.isConfigured() && !api.telemetry.clickhouse.isConfigured())) {
    return { backfilledServices: 0, pointsWritten: 0 };
  }
  const connections = await api.db
    .select()
    .from(providerConnections)
    .where(
      scope?.organizationId
        ? and(
            eq(providerConnections.status, "active"),
            eq(providerConnections.organizationId, scope.organizationId),
          )
        : eq(providerConnections.status, "active"),
    );
  let backfilledServices = 0;
  let pointsWritten = 0;
  for (const conn of connections) {
    const provider = conn.provider as ProviderId;
    const connector = getConnector(provider);
    const orgId = conn.organizationId;

    // Deep log backfill for Coolify services (up to 5,000 lines with `since`)
    if (provider === "coolify" && api.telemetry.clickhouse.isConfigured()) {
      const mapped = await api.db
        .select({
          id: services.id,
          externalId: services.externalId,
          name: services.name,
          kind: services.kind,
          metadata: services.metadata,
          projectId: projectServices.projectId,
        })
        .from(services)
        .innerJoin(projectServices, eq(services.id, projectServices.serviceId))
        .innerJoin(projects, eq(projectServices.projectId, projects.id))
        .where(
          and(
            eq(services.organizationId, orgId),
            eq(projectServices.organizationId, orgId),
            eq(services.providerConnectionId, conn.id),
            eq(projects.organizationId, orgId),
            eq(projects.status, "active"),
            ...(scope?.projectId ? [eq(projectServices.projectId, scope.projectId)] : []),
          ),
        )
        .orderBy(asc(projectServices.createdAt));

      const uniqueSvcs = new Map<string, typeof mapped[number]>();
      for (const s of mapped) {
        if (!uniqueSvcs.has(s.id) && COOLIFY_LOG_KINDS.has(s.kind)) {
          uniqueSvcs.set(s.id, s);
        }
      }
      if (uniqueSvcs.size > 0) {
        const { entitlements } = await getOrgPlanContext(api.db, orgId);
        const days = Math.min(30, maxDays, entitlements.logRetentionDays);
        const since = new Date(Date.now() - days * 86_400_000);
        try {
          const creds = await getFreshCredentials(api, conn);
          const queue = [...uniqueSvcs.values()];
          const workers = Array.from({ length: Math.min(2, queue.length) }, async () => {
            while (queue.length > 0) {
              const svc = queue.shift();
              if (!svc) break;
              const flagKey = `telemetry:log-backfill:${svc.id}`;
              const alreadyDone = await api.redis.get(flagKey).catch(() => null);
              if (alreadyDone === "complete") continue;
              try {
                const rawMeta = (svc.metadata ?? {}) as Record<string, unknown>;
                const logBatch = await connector.tailLogs(creds, {
                  resourceId: svc.externalId,
                  limit: 5000,
                  since,
                  serviceKind: svc.kind as SyncedService["kind"],
                  runtimeOnly: true,
                  metadata: { ...rawMeta, serviceName: svc.name },
                });
                if (logBatch.length > 0) {
                  const normalized = normalizeLogBatch({
                    logs: logBatch,
                    orgId,
                    projectId: svc.projectId,
                    serviceId: svc.id,
                    serviceName: svc.name,
                    serviceKind: svc.kind,
                    provider: "coolify",
                    retentionDays: entitlements.logRetentionDays,
                  });
                  const [logsWritten, routesWritten, metricsWritten] = await Promise.all([
                    normalized.logEvents.length > 0
                      ? api.telemetry.clickhouse.insertLogs(normalized.logEvents).catch(() => 0)
                      : Promise.resolve(0),
                    normalized.routeEvents.length > 0
                      ? api.telemetry.clickhouse
                          .insertRouteEvents(normalized.routeEvents)
                          .catch(() => 0)
                      : Promise.resolve(0),
                    api.telemetry.vm.isConfigured() && normalized.httpMetrics.length > 0
                      ? api.telemetry.vm.writeMetrics(normalized.httpMetrics).catch(() => 0)
                      : Promise.resolve(0),
                  ]);
                  if (logsWritten > 0 || routesWritten > 0 || metricsWritten > 0) {
                    backfilledServices++;
                    pointsWritten += metricsWritten;
                  }
                }
                await api.redis.set(flagKey, "complete", "EX", 7 * 86_400).catch(() => undefined);
              } catch {
                // Non-fatal per service
              }
            }
          });
          await Promise.all(workers);
        } catch {
          console.warn("Historical Coolify logs unavailable");
        }
      }
      continue;
    }

    if (!api.telemetry.vm.isConfigured()) continue;
    if (!supportsRange.has(conn.provider)) continue;
    if (!connector.fetchAnalytics) continue;
    const mapped = await api.db
      .select({
        id: services.id,
        externalId: services.externalId,
        kind: services.kind,
        projectId: projectServices.projectId,
      })
      .from(services)
      .innerJoin(projectServices, eq(services.id, projectServices.serviceId))
      .innerJoin(projects, eq(projectServices.projectId, projects.id))
      .where(
        and(
          eq(services.organizationId, orgId),
          eq(projectServices.organizationId, orgId),
          eq(services.providerConnectionId, conn.id),
          eq(projects.organizationId, orgId),
          eq(projects.status, "active"),
          ...(scope?.projectId ? [eq(projectServices.projectId, scope.projectId)] : []),
        ),
      )
      .orderBy(asc(projectServices.createdAt));
    if (!mapped.length) continue;
    const { entitlements } = await getOrgPlanContext(api.db, orgId);
    const days = Math.min(30, maxDays, entitlements.metricRetentionDays);
    // Checkpoint per service. New mappings must still get history after the connection's first run.
    const map = new Map<string, ServiceLookupMeta>();
    for (const s of mapped) if (!map.has(s.externalId)) map.set(s.externalId, s);
    const entries = [...map.entries()];
    const batchSize = provider === "sentry" ? 1 : 4;
    for (let i = 0; i < entries.length; i += batchSize) {
      const work = new Map<string, string>();
      const resourceIds: string[] = [];
      for (const [externalId, service] of entries.slice(i, i + batchSize)) {
        const key = `telemetry:backfill:${conn.id}:${service.id}:${days}`;
        if (await api.redis.set(key, "busy", "EX", 600, "NX")) {
          work.set(service.id, key);
          resourceIds.push(externalId);
        }
      }
      if (!work.size) continue;
      try {
        const until = new Date(),
          since = new Date(until.getTime() - days * 86400000);
        const samples = await connector.fetchAnalytics(await getFreshCredentials(api, conn), {
          since,
          until,
          resourceIds,
        });
        const { metrics } = normalizeConnectorSamples({
          orgId,
          provider,
          samples,
          serviceByExternalId: map,
          retentionDays: entitlements.logRetentionDays,
        });
        const historical = metrics.filter(
          (p) =>
            work.has(p.labels.service_id) &&
            p.timestampMs >= since.getTime() &&
            p.timestampMs <= until.getTime(),
        );
        if (historical.length) {
          await api.telemetry.vm.writeMetrics(historical);
          pointsWritten += historical.length;
        }
        const received = new Set(historical.map((p) => p.labels.service_id));
        backfilledServices += received.size;
        for (const [id, key] of work) {
          const complete = received.has(id);
          await api.redis.set(
            key,
            complete ? "complete" : "empty",
            "EX",
            complete ? 90 * 86400 : 86400,
          );
        }
      } catch {
        console.warn("Historical metrics unavailable", provider);
      }
    }
  }
  return { backfilledServices, pointsWritten };
}
