import { getConnector } from "@stepfield/connectors";
import type { ProviderId } from "@stepfield/contracts";
import { and, asc, eq } from "@stepfield/db/operators";
import { providerConnections, services, projectServices, projects } from "@stepfield/db/schema";
import { normalizeConnectorSamples, type ServiceLookupMeta } from "@stepfield/telemetry";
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
]);
export async function backfillProviderMetrics(
  api: ApiServices,
  maxDays: number,
  scope?: { organizationId?: string; projectId?: string | null },
): Promise<{ backfilledServices: number; pointsWritten: number }> {
  if (!maxDays || !api.telemetry.vm.isConfigured()) {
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
    if (!supportsRange.has(conn.provider)) continue;
    const provider = conn.provider as ProviderId;
    const connector = getConnector(provider);
    if (!connector.fetchAnalytics) continue;
    const orgId = conn.organizationId;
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
