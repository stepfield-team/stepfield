import { randomUUID } from "node:crypto";
import { getConnector, parseLogEndpointMetrics } from "@stepfield/connectors";
import type { ProviderId } from "@stepfield/contracts";
import {
  analyticsSnapshots,
  endpointMetricsBuckets,
  projectServices,
  providerConnections,
  services,
  spendSnapshots,
} from "@stepfield/db/schema";
import { and, eq } from "@stepfield/db/operators";
import type { ApiServices } from "../context";
import { makeStreamEvent } from "../events";
import { getFreshCredentials } from "../lib/credentials";
import { runOrganizationSyntheticProbes } from "./synthetic-probes";

const DEFAULT_COOLDOWN_SEC = 300;
const MANUAL_COOLDOWN_SEC = 30;
const LOG_APM_PROVIDERS = new Set<ProviderId>([
  "coolify",
  "vercel",
  "render",
  "railway",
  "fly",
]);

/**
 * Pulls live time-bucketed telemetry, spend snapshots, log-derived HTTP endpoint APM,
 * and read-only synthetic edge probes across all connected providers in an organization.
 */
export async function syncOrganizationAnalytics(
  api: ApiServices,
  organizationId: string,
  options?: { force?: boolean; days?: number },
): Promise<{
  ok: boolean;
  snapshotsUpserted: number;
  spendUpserted: number;
  endpointsUpserted: number;
  probesRecorded: number;
  skipped?: boolean;
}> {
  const cooldownKey = options?.force
    ? `analytics:sync:manual:${organizationId}`
    : `analytics:sync:auto:${organizationId}`;
  const ttl = options?.force ? MANUAL_COOLDOWN_SEC : DEFAULT_COOLDOWN_SEC;

  const acquired = await api.redis
    .set(cooldownKey, "1", "EX", ttl, "NX")
    .then((res) => res === "OK")
    .catch(() => true);

  if (!acquired) {
    return {
      ok: true,
      snapshotsUpserted: 0,
      spendUpserted: 0,
      endpointsUpserted: 0,
      probesRecorded: 0,
      skipped: true,
    };
  }

  const days = Math.max(1, Math.min(30, options?.days ?? 30));
  const until = new Date();
  const since = new Date(until.getTime() - days * 24 * 60 * 60 * 1000);

  const [conns, orgSvcs, mappedLinks] = await Promise.all([
    api.db
      .select()
      .from(providerConnections)
      .where(
        and(
          eq(providerConnections.organizationId, organizationId),
          eq(providerConnections.status, "active"),
        ),
      ),
    api.db
      .select()
      .from(services)
      .where(eq(services.organizationId, organizationId)),
    api.db
      .select({ serviceId: projectServices.serviceId, projectId: projectServices.projectId })
      .from(projectServices)
      .where(eq(projectServices.organizationId, organizationId)),
  ]);

  const primaryProjectByService = new Map<string, string>();
  for (const l of mappedLinks) {
    if (!primaryProjectByService.has(l.serviceId)) {
      primaryProjectByService.set(l.serviceId, l.projectId);
    }
  }

  let snapshotsUpserted = 0;
  let spendUpserted = 0;
  let endpointsUpserted = 0;

  for (const conn of conns) {
    const provider = conn.provider as ProviderId;
    const connector = getConnector(provider);
    const providerSvcs = orgSvcs.filter((s) => s.provider === provider);
    const svcByExt = new Map(providerSvcs.map((s) => [s.externalId, s]));
    const resourceIds = providerSvcs.map((s) => s.externalId);

    const shouldRunLogApm =
      LOG_APM_PROVIDERS.has(provider) &&
      providerSvcs.some(
        (s) =>
          Boolean(s.projectId || primaryProjectByService.has(s.id)) &&
          (s.kind === "api" || s.kind === "fullstack" || s.kind === "frontend" || s.kind === "worker"),
      );

    if (!connector.fetchAnalytics && !connector.fetchSpend && !shouldRunLogApm) {
      continue;
    }

    try {
      const creds = await getFreshCredentials(api, conn);

      if (connector.fetchAnalytics) {
        const samples = await connector.fetchAnalytics(creds, {
          resourceIds,
          since,
          until,
        });

        for (const sample of samples) {
          const matchedSvc = sample.serviceExternalId
            ? svcByExt.get(sample.serviceExternalId)
            : undefined;
          await api.db
            .insert(analyticsSnapshots)
            .values({
              id: randomUUID(),
              organizationId,
              projectId: matchedSvc?.projectId ?? null,
              serviceId: matchedSvc?.id ?? null,
              providerConnectionId: conn.id,
              provider,
              category: sample.category,
              bucketStart: sample.bucketStart,
              bucketEnd: sample.bucketEnd,
              metrics: sample.metrics,
            })
            .onConflictDoUpdate({
              target: [
                analyticsSnapshots.organizationId,
                analyticsSnapshots.provider,
                analyticsSnapshots.serviceId,
                analyticsSnapshots.category,
                analyticsSnapshots.bucketStart,
              ],
              set: {
                projectId: matchedSvc?.projectId ?? null,
                metrics: sample.metrics,
                recordedAt: new Date(),
              },
            });
          snapshotsUpserted++;
        }
      }

      if (connector.fetchSpend) {
        const spendSamples = await connector.fetchSpend(creds, { since, until });
        for (const sp of spendSamples) {
          const matchedSvc = sp.serviceExternalId
            ? svcByExt.get(sp.serviceExternalId)
            : undefined;
          await api.db.insert(spendSnapshots).values({
            id: randomUUID(),
            organizationId,
            projectId: matchedSvc?.projectId ?? null,
            providerConnectionId: conn.id,
            provider,
            periodStart: sp.periodStart,
            periodEnd: sp.periodEnd,
            currency: sp.currency,
            amountCents: sp.amountCents,
            breakdown: sp.breakdown,
          });
          spendUpserted++;
        }
      }

      // Log-derived HTTP endpoint APM for mapped compute services (works with zero APM tools!)
      if (shouldRunLogApm) {
        const mappedCompute = providerSvcs
          .filter(
            (s) =>
              Boolean(s.projectId || primaryProjectByService.has(s.id)) &&
              (s.kind === "api" ||
                s.kind === "fullstack" ||
                s.kind === "frontend" ||
                s.kind === "worker"),
          )
          .slice(0, 6);

        for (const svc of mappedCompute) {
          try {
            const logBatch = await connector.tailLogs(creds, {
              resourceId: svc.externalId,
              limit: 120,
            });
            if (logBatch.length === 0) continue;

            const parsed = parseLogEndpointMetrics(logBatch);
            if (parsed.endpointBuckets.length === 0 && parsed.httpBuckets.length === 0) {
              continue;
            }

            const cfg = (svc.config ?? {}) as Record<string, unknown>;
            const rootDir =
              typeof cfg.rootDirectory === "string" && cfg.rootDirectory !== "."
                ? cfg.rootDirectory
                : null;

            for (const ep of parsed.endpointBuckets) {
              await api.db
                .insert(endpointMetricsBuckets)
                .values({
                  id: randomUUID(),
                  organizationId,
                  projectId: svc.projectId,
                  serviceId: svc.id,
                  provider,
                  method: ep.method,
                  routePattern: ep.routePattern,
                  repoFilePath: rootDir,
                  bucketStart: ep.bucketStart,
                  requestCount: ep.requestCount,
                  count2xx: ep.count2xx,
                  count4xx: ep.count4xx,
                  count5xx: ep.count5xx,
                  p50Ms: ep.p50Ms,
                  p95Ms: ep.p95Ms,
                  p99Ms: ep.p99Ms,
                  source: "log_apm",
                })
                .onConflictDoUpdate({
                  target: [
                    endpointMetricsBuckets.serviceId,
                    endpointMetricsBuckets.method,
                    endpointMetricsBuckets.routePattern,
                    endpointMetricsBuckets.bucketStart,
                  ],
                  set: {
                    projectId: svc.projectId,
                    requestCount: ep.requestCount,
                    count2xx: ep.count2xx,
                    count4xx: ep.count4xx,
                    count5xx: ep.count5xx,
                    p50Ms: ep.p50Ms,
                    p95Ms: ep.p95Ms,
                    p99Ms: ep.p99Ms,
                    recordedAt: new Date(),
                  },
                });
              endpointsUpserted++;
            }

            for (const hb of parsed.httpBuckets) {
              const metrics: Record<string, number> = {
                requests: hb.requests,
                count2xx: hb.count2xx,
                count4xx: hb.count4xx,
                count5xx: hb.count5xx,
              };
              if (hb.p50Ms !== null) metrics.p50Ms = hb.p50Ms;
              if (hb.p95Ms !== null) metrics.p95Ms = hb.p95Ms;
              if (hb.p99Ms !== null) metrics.p99Ms = hb.p99Ms;

              await api.db
                .insert(analyticsSnapshots)
                .values({
                  id: randomUUID(),
                  organizationId,
                  projectId: svc.projectId,
                  serviceId: svc.id,
                  providerConnectionId: conn.id,
                  provider,
                  category: "http",
                  bucketStart: hb.bucketStart,
                  bucketEnd: hb.bucketEnd,
                  metrics,
                })
                .onConflictDoUpdate({
                  target: [
                    analyticsSnapshots.organizationId,
                    analyticsSnapshots.provider,
                    analyticsSnapshots.serviceId,
                    analyticsSnapshots.category,
                    analyticsSnapshots.bucketStart,
                  ],
                  set: {
                    projectId: svc.projectId,
                    metrics,
                    recordedAt: new Date(),
                  },
                });
              snapshotsUpserted++;
            }
          } catch {
            // Non-fatal: skip unreadable service log tail cleanly.
          }
        }
      }
    } catch {
      // Never fail org analytics sync because one external provider errored or lacked optional stats scopes.
    }
  }

  // Strictly read-only synthetic HEAD + TLS expiry probes across mapped public services
  let probesRecorded = 0;
  try {
    const probeRes = await runOrganizationSyntheticProbes(api, organizationId);
    probesRecorded = probeRes.probed;
  } catch {
    // Non-fatal
  }

  api.events.publish(
    makeStreamEvent(organizationId, "analytics.synced", {
      snapshotsUpserted,
      spendUpserted,
      endpointsUpserted,
      probesRecorded,
    }),
  );

  return {
    ok: true,
    snapshotsUpserted,
    spendUpserted,
    endpointsUpserted,
    probesRecorded,
  };
}
