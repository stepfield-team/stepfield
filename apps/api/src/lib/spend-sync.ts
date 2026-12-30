import { randomUUID } from "node:crypto";
import { recordAuditEvent } from "@stepfield/auth/hooks";
import { getConnector, type ConnectorCredentials } from "@stepfield/connectors";
import type { ProviderId } from "@stepfield/contracts";
import { providerConnections, spendSnapshots } from "@stepfield/db/schema";
import { and, desc, eq, gte, isNull } from "@stepfield/db/operators";
import type { ServiceLookupMeta } from "@stepfield/telemetry";
import type { ApiServices } from "../context";

/**
 * Fetches live account plan type, base monthly fee, usage, and overage charges from a
 * connected provider and upserts (replaces) the current billing month's spend snapshot
 * per `(organizationId, providerConnectionId, projectId)` — preventing duplicate sums
 * and automatically logging `spend.plan_changed` when a user upgrades or downgrades.
 */
export async function syncConnectionSpend(
  api: ApiServices,
  organizationId: string,
  conn: typeof providerConnections.$inferSelect,
  creds: ConnectorCredentials,
  svcLookup?: ReadonlyMap<string, ServiceLookupMeta>,
): Promise<number> {
  const provider = conn.provider as ProviderId;
  const connector = getConnector(provider);
  if (!connector?.fetchSpend) return 0;

  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));

  let samples;
  try {
    samples = await connector.fetchSpend(creds, { since: monthStart, until: now });
  } catch {
    return 0;
  }
  if (!samples || samples.length === 0) return 0;

  let upserted = 0;
  for (const sp of samples) {
    const matchedSvc = sp.serviceExternalId ? svcLookup?.get(sp.serviceExternalId) : undefined;
    const targetProjectId = matchedSvc?.projectId ?? null;

    const existingRows = await api.db
      .select()
      .from(spendSnapshots)
      .where(
        and(
          eq(spendSnapshots.organizationId, organizationId),
          eq(spendSnapshots.providerConnectionId, conn.id),
          targetProjectId
            ? eq(spendSnapshots.projectId, targetProjectId)
            : isNull(spendSnapshots.projectId),
          gte(spendSnapshots.periodEnd, monthStart),
        ),
      )
      .orderBy(desc(spendSnapshots.recordedAt));

    const prev = existingRows[0];
    const prevPlan =
      prev && typeof (prev.breakdown as Record<string, unknown>)?.planName === "string"
        ? String((prev.breakdown as Record<string, unknown>).planName)
        : null;
    const nextPlan =
      typeof sp.breakdown?.planName === "string" ? String(sp.breakdown.planName) : null;

    if (prev) {
      await api.db
        .update(spendSnapshots)
        .set({
          periodStart: sp.periodStart,
          periodEnd: sp.periodEnd,
          currency: sp.currency,
          amountCents: sp.amountCents,
          breakdown: {
            ...sp.breakdown,
            displayName: conn.displayName,
          },
          recordedAt: now,
        })
        .where(eq(spendSnapshots.id, prev.id));

      // Remove any legacy duplicate snapshots from earlier runs in this billing month
      for (const dup of existingRows.slice(1)) {
        await api.db.delete(spendSnapshots).where(eq(spendSnapshots.id, dup.id));
      }

      if (prevPlan && nextPlan && prevPlan !== nextPlan) {
        await recordAuditEvent(api.db, {
          organizationId,
          actorUserId: null,
          actorType: "system",
          actorId: "spend-sync",
          action: "spend.plan_changed",
          resourceType: "provider_connection",
          resourceId: conn.id,
          requestId: null,
          metadata: {
            provider,
            displayName: conn.displayName,
            previousPlan: prevPlan,
            nextPlan,
            amountCents: sp.amountCents,
          },
        }).catch(() => undefined);
      }
    } else {
      await api.db.insert(spendSnapshots).values({
        id: randomUUID(),
        organizationId,
        projectId: targetProjectId,
        providerConnectionId: conn.id,
        provider,
        periodStart: sp.periodStart,
        periodEnd: sp.periodEnd,
        currency: sp.currency,
        amountCents: sp.amountCents,
        breakdown: {
          ...sp.breakdown,
          displayName: conn.displayName,
        },
        recordedAt: now,
      });
    }
    upserted++;
  }

  return upserted;
}
