import { randomUUID } from "node:crypto";
import { getConnector } from "@stepfield/connectors";
import type { ProviderId } from "@stepfield/contracts";
import {
  analyticsSnapshots,
  providerConnections,
  services,
  spendSnapshots,
} from "@stepfield/db/schema";
import { and, eq } from "@stepfield/db/operators";
import type { ApiServices } from "../context";
import { makeStreamEvent } from "../events";
import { getFreshCredentials } from "../lib/credentials";

const DEFAULT_COOLDOWN_SEC = 300;
const MANUAL_COOLDOWN_SEC = 30;

/**
 * Pulls live time-bucketed telemetry and spend snapshots from connected providers
 * that implement `fetchAnalytics()` or `fetchSpend()`, attributing each sample
 * to its linked project & service when attached on a project's Infra Board.
 */
export async function syncOrganizationAnalytics(
  api: ApiServices,
  organizationId: string,
  options?: { force?: boolean; days?: number },
): Promise<{ ok: boolean; snapshotsUpserted: number; spendUpserted: number; skipped?: boolean }> {
  const cooldownKey = options?.force
    ? `analytics:sync:manual:${organizationId}`
    : `analytics:sync:auto:${organizationId}`;
  const ttl = options?.force ? MANUAL_COOLDOWN_SEC : DEFAULT_COOLDOWN_SEC;

  const acquired = await api.redis
    .set(cooldownKey, "1", "EX", ttl, "NX")
    .then((res) => res === "OK")
    .catch(() => true);

  if (!acquired) {
    return { ok: true, snapshotsUpserted: 0, spendUpserted: 0, skipped: true };
  }

  const days = Math.max(1, Math.min(30, options?.days ?? 30));
  const until = new Date();
  const since = new Date(until.getTime() - days * 24 * 60 * 60 * 1000);

  const [conns, orgSvcs] = await Promise.all([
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
  ]);

  let snapshotsUpserted = 0;
  let spendUpserted = 0;

  for (const conn of conns) {
    const provider = conn.provider as ProviderId;
    const connector = getConnector(provider);
    if (!connector.fetchAnalytics && !connector.fetchSpend) continue;

    const providerSvcs = orgSvcs.filter((s) => s.provider === provider);
    const svcByExt = new Map(providerSvcs.map((s) => [s.externalId, s]));
    const resourceIds = providerSvcs
      .filter((s) => s.provisionState !== "draft")
      .map((s) => s.externalId);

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
    } catch {
      // Never fail org analytics sync because one external provider errored or lacked optional stats scopes.
    }
  }

  api.events.publish(
    makeStreamEvent(organizationId, "analytics.synced", {
      snapshotsUpserted,
      spendUpserted,
    }),
  );

  return { ok: true, snapshotsUpserted, spendUpserted };
}
