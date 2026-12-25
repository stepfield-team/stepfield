import {
  AnalyticsRangeSchema,
  type AnalyticsRange,
  type AnalyticsSummary,
  type ProviderId,
} from "@stepfield/contracts";
import {
  analyticsSnapshots,
  approvalRequests,
  deployments,
  incidents,
  projects,
  providerConnections,
  services,
  spendSnapshots,
} from "@stepfield/db/schema";
import { and, desc, eq, gte, isNotNull, ne, or } from "@stepfield/db/operators";
import { Hono } from "hono";
import type { ApiEnvVariables, ApiServices } from "../context";
import { syncOrganizationAnalytics } from "../jobs/analytics-sync";
import { requireOrgAuth } from "../middleware/auth";

const TRAFFIC_PROVIDERS: readonly ProviderId[] = ["posthog", "google_analytics"];
const ERROR_PROVIDERS: readonly ProviderId[] = ["sentry"];
const UPTIME_PROVIDERS: readonly ProviderId[] = ["better_stack"];
const EMAIL_PROVIDERS: readonly ProviderId[] = ["resend"];
const SPEND_PROVIDERS: readonly ProviderId[] = [
  "neon",
  "upstash",
  "vercel",
  "render",
  "railway",
  "supabase",
];

function rangeStart(range: AnalyticsRange): Date {
  const now = Date.now();
  const hours = range === "24h" ? 24 : range === "7d" ? 7 * 24 : 30 * 24;
  return new Date(now - hours * 60 * 60 * 1000);
}

function buildBuckets(range: AnalyticsRange): Array<{ key: string; label: string; start: Date }> {
  const now = new Date();
  const buckets: Array<{ key: string; label: string; start: Date }> = [];

  if (range === "24h") {
    const endHour = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours()),
    );
    for (let i = 23; i >= 0; i--) {
      const dt = new Date(endHour.getTime() - i * 3_600_000);
      const key = dt.toISOString().slice(0, 13);
      const label = `${String(dt.getUTCHours()).padStart(2, "0")}:00`;
      buckets.push({ key, label, start: dt });
    }
    return buckets;
  }

  const days = range === "7d" ? 7 : 30;
  const endDay = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  for (let i = days - 1; i >= 0; i--) {
    const dt = new Date(endDay.getTime() - i * 86_400_000);
    const key = dt.toISOString().slice(0, 10);
    const label = dt.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
    buckets.push({ key, label, start: dt });
  }
  return buckets;
}

function bucketKeyForDate(dt: Date, range: AnalyticsRange): string {
  return range === "24h" ? dt.toISOString().slice(0, 13) : dt.toISOString().slice(0, 10);
}

export async function computeAnalyticsSummary(
  api: ApiServices,
  organizationId: string,
  range: AnalyticsRange,
  projectId: string | null,
): Promise<AnalyticsSummary> {
  const since = rangeStart(range);
  const buckets = buildBuckets(range);

  const depScopedClause = and(
    eq(deployments.organizationId, organizationId),
    ne(deployments.origin, "legacy_unscoped"),
    or(isNotNull(deployments.projectId), eq(deployments.origin, "stepfield")),
    gte(deployments.startedAt, since),
    ...(projectId ? [eq(deployments.projectId, projectId)] : []),
  );

  const [
    activeProjects,
    activeConns,
    svcRows,
    depRows,
    openIncRows,
    pendingAppRows,
    snapRows,
    spendRows,
  ] = await Promise.all([
    api.db
      .select()
      .from(projects)
      .where(and(eq(projects.organizationId, organizationId), eq(projects.status, "active")))
      .orderBy(desc(projects.updatedAt)),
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
      .where(
        projectId
          ? and(eq(services.organizationId, organizationId), eq(services.projectId, projectId))
          : and(eq(services.organizationId, organizationId), isNotNull(services.projectId)),
      ),
    api.db
      .select()
      .from(deployments)
      .where(depScopedClause)
      .orderBy(desc(deployments.startedAt))
      .limit(1000),
    api.db
      .select()
      .from(incidents)
      .where(
        projectId
          ? and(
              eq(incidents.organizationId, organizationId),
              eq(incidents.projectId, projectId),
              ne(incidents.status, "resolved"),
            )
          : and(eq(incidents.organizationId, organizationId), ne(incidents.status, "resolved")),
      ),
    api.db
      .select({ id: approvalRequests.id })
      .from(approvalRequests)
      .where(
        projectId
          ? and(
              eq(approvalRequests.organizationId, organizationId),
              eq(approvalRequests.projectId, projectId),
              eq(approvalRequests.status, "pending"),
            )
          : and(
              eq(approvalRequests.organizationId, organizationId),
              eq(approvalRequests.status, "pending"),
            ),
      ),
    api.db
      .select()
      .from(analyticsSnapshots)
      .where(
        projectId
          ? and(
              eq(analyticsSnapshots.organizationId, organizationId),
              eq(analyticsSnapshots.projectId, projectId),
              gte(analyticsSnapshots.bucketStart, since),
            )
          : and(
              eq(analyticsSnapshots.organizationId, organizationId),
              gte(analyticsSnapshots.bucketStart, since),
            ),
      )
      .orderBy(desc(analyticsSnapshots.bucketStart))
      .limit(2000),
    api.db
      .select()
      .from(spendSnapshots)
      .where(
        projectId
          ? and(
              eq(spendSnapshots.organizationId, organizationId),
              eq(spendSnapshots.projectId, projectId),
              gte(spendSnapshots.periodEnd, since),
            )
          : and(
              eq(spendSnapshots.organizationId, organizationId),
              gte(spendSnapshots.periodEnd, since),
            ),
      )
      .orderBy(desc(spendSnapshots.recordedAt))
      .limit(400),
  ]);

  // Determine connected providers in the active scope
  const scopedProviders = new Set<ProviderId>(
    projectId
      ? svcRows.map((s) => s.provider as ProviderId)
      : activeConns.map((c) => c.provider as ProviderId),
  );

  const connectedTraffic = TRAFFIC_PROVIDERS.filter((p) => scopedProviders.has(p));
  const connectedErrors = ERROR_PROVIDERS.filter((p) => scopedProviders.has(p));
  const connectedUptime = UPTIME_PROVIDERS.filter((p) => scopedProviders.has(p));
  const connectedEmail = EMAIL_PROVIDERS.filter((p) => scopedProviders.has(p));
  const connectedSpend = SPEND_PROVIDERS.filter((p) => scopedProviders.has(p));

  // Deployment KPIs & buckets
  const depBuckets = new Map(
    buckets.map((b) => [
      b.key,
      { bucket: b.key, label: b.label, ready: 0, error: 0, building: 0, stepfield: 0, github: 0 },
    ]),
  );

  let readyCount = 0;
  let terminalCount = 0;
  let stepfieldCount = 0;
  let githubCount = 0;
  let durationSumMs = 0;
  let durationSamples = 0;

  for (const dep of depRows) {
    if (dep.origin === "stepfield") stepfieldCount++;
    else githubCount++;

    if (dep.status === "ready") {
      readyCount++;
      terminalCount++;
    } else if (dep.status === "error") {
      terminalCount++;
    }

    if (typeof dep.durationMs === "number" && dep.durationMs >= 0) {
      durationSumMs += dep.durationMs;
      durationSamples++;
    }

    const key = bucketKeyForDate(dep.startedAt, range);
    const pt = depBuckets.get(key);
    if (pt) {
      if (dep.status === "ready") pt.ready++;
      else if (dep.status === "error") pt.error++;
      else if (dep.status === "building" || dep.status === "queued") pt.building++;
      if (dep.origin === "stepfield") pt.stepfield++;
      else pt.github++;
    }
  }

  // External telemetry series & KPIs
  const trafficBuckets = new Map(
    buckets.map((b) => [
      b.key,
      { bucket: b.key, label: b.label, pageviews: 0, visitors: 0, sessions: 0 },
    ]),
  );
  const errorBuckets = new Map(
    buckets.map((b) => [
      b.key,
      { bucket: b.key, label: b.label, errors: 0, uptimeSum: 0, uptimeCount: 0 },
    ]),
  );
  const emailBuckets = new Map(
    buckets.map((b) => [
      b.key,
      { bucket: b.key, label: b.label, delivered: 0, bounced: 0 },
    ]),
  );

  let totalPageviews = 0;
  let totalVisitors = 0;
  let hasTrafficData = false;
  let totalErrors = 0;
  let totalUnresolvedIssues = 0;
  let hasErrorData = false;
  let uptimeSum = 0;
  let uptimeSamples = 0;
  let totalDelivered = 0;
  let totalBounced = 0;
  let hasEmailData = false;

  for (const snap of snapRows) {
    const m = snap.metrics ?? {};
    const key = bucketKeyForDate(snap.bucketStart, range);

    if (snap.category === "traffic") {
      hasTrafficData = true;
      const pv = Number(m.pageviews ?? 0);
      const vis = Number(m.visitors ?? 0);
      const ses = Number(m.sessions ?? vis);
      totalPageviews += pv;
      totalVisitors += vis;
      const pt = trafficBuckets.get(key);
      if (pt) {
        pt.pageviews += pv;
        pt.visitors += vis;
        pt.sessions += ses;
      }
    } else if (snap.category === "errors") {
      hasErrorData = true;
      const errs = Number(m.errorCount ?? 0);
      totalErrors += errs;
      totalUnresolvedIssues += Number(m.unresolvedIssues ?? 0);
      const pt = errorBuckets.get(key);
      if (pt) pt.errors += errs;
    } else if (snap.category === "uptime") {
      const pct = Number(m.uptimePct ?? 0);
      if (pct > 0) {
        uptimeSum += pct;
        uptimeSamples++;
        const pt = errorBuckets.get(key);
        if (pt) {
          pt.uptimeSum += pct;
          pt.uptimeCount++;
        }
      }
    } else if (snap.category === "email") {
      hasEmailData = true;
      const del = Number(m.delivered ?? 0);
      const bnc = Number(m.bounced ?? 0);
      totalDelivered += del;
      totalBounced += bnc;
      const pt = emailBuckets.get(key);
      if (pt) {
        pt.delivered += del;
        pt.bounced += bnc;
      }
    }
  }

  // Deduplicate latest spend snapshot per (provider, projectId)
  const latestSpendByKey = new Map<string, typeof spendRows[number]>();
  for (const sp of spendRows) {
    const k = `${sp.provider}:${sp.projectId ?? "org"}`;
    if (!latestSpendByKey.has(k)) latestSpendByKey.set(k, sp);
  }
  const spendByProviderMap = new Map<ProviderId, { amountCents: number; currency: string }>();
  let totalSpendCents = 0;
  let hasSpendData = false;
  for (const sp of latestSpendByKey.values()) {
    hasSpendData = true;
    totalSpendCents += sp.amountCents;
    const prov = sp.provider as ProviderId;
    const cur = spendByProviderMap.get(prov) ?? { amountCents: 0, currency: sp.currency };
    cur.amountCents += sp.amountCents;
    spendByProviderMap.set(prov, cur);
  }

  // Services health (excluding non-running draft nodes from total online denominator clarity)
  const nonDraftSvcs = svcRows.filter((s) => s.provisionState !== "draft");
  const onlineServices = nonDraftSvcs.filter((s) => s.status === "healthy").length;

  // Per-project breakdown for the All-Projects Dashboard
  const projectBreakdown: AnalyticsSummary["projectBreakdown"] = [];
  if (!projectId) {
    for (const proj of activeProjects) {
      const pSvcs = svcRows.filter((s) => s.projectId === proj.id);
      const pNonDraft = pSvcs.filter((s) => s.provisionState !== "draft");
      const pDeps = depRows.filter((d) => d.projectId === proj.id);
      const pIncs = openIncRows.filter((i) => i.projectId === proj.id);
      const pSnaps = snapRows.filter((s) => s.projectId === proj.id);
      const pSpend = Array.from(latestSpendByKey.values()).filter((s) => s.projectId === proj.id);

      const pReady = pDeps.filter((d) => d.status === "ready").length;
      const pTerm = pDeps.filter((d) => d.status === "ready" || d.status === "error").length;
      const pTraffic = pSnaps.filter((s) => s.category === "traffic");
      const pErrors = pSnaps.filter((s) => s.category === "errors");
      const pUptime = pSnaps.filter((s) => s.category === "uptime");

      projectBreakdown.push({
        projectId: proj.id,
        name: proj.name,
        slug: proj.slug,
        environment: proj.environment,
        repoFullName: proj.repoFullName,
        providers: Array.from(new Set(pSvcs.map((s) => s.provider as ProviderId))),
        totalServices: pNonDraft.length,
        onlineServices: pNonDraft.filter((s) => s.status === "healthy").length,
        deploymentsCount: pDeps.length,
        stepfieldDeploysCount: pDeps.filter((d) => d.origin === "stepfield").length,
        deploySuccessRate: pTerm > 0 ? Math.round((pReady / pTerm) * 100) : null,
        latestDeploymentStatus: pDeps[0]?.status ?? null,
        latestDeploymentAt: pDeps[0]?.startedAt.toISOString() ?? null,
        openIncidents: pIncs.length,
        pageviews:
          pTraffic.length > 0
            ? pTraffic.reduce((s, r) => s + Number((r.metrics ?? {}).pageviews ?? 0), 0)
            : null,
        errorEvents:
          pErrors.length > 0
            ? pErrors.reduce((s, r) => s + Number((r.metrics ?? {}).errorCount ?? 0), 0)
            : null,
        uptimePct:
          pUptime.length > 0
            ? Number(
                (
                  pUptime.reduce((s, r) => s + Number((r.metrics ?? {}).uptimePct ?? 0), 0) /
                  pUptime.length
                ).toFixed(2),
              )
            : null,
        spendCents:
          pSpend.length > 0 ? pSpend.reduce((s, r) => s + r.amountCents, 0) : null,
      });
    }
  }

  return {
    scope: projectId ? "project" : "organization",
    organizationId,
    projectId,
    range,
    generatedAt: new Date().toISOString(),
    kpis: {
      totalProjects: activeProjects.length,
      totalDeployments: depRows.length,
      stepfieldDeployments: stepfieldCount,
      githubDeployments: githubCount,
      deploySuccessRate: terminalCount > 0 ? Math.round((readyCount / terminalCount) * 100) : null,
      avgBuildSeconds:
        durationSamples > 0 ? Math.round(durationSumMs / durationSamples / 1000) : null,
      onlineServices,
      totalServices: nonDraftSvcs.length,
      openIncidents: openIncRows.length,
      pendingApprovals: pendingAppRows.length,
      pageviews: hasTrafficData ? totalPageviews : null,
      uniqueVisitors: hasTrafficData ? totalVisitors : null,
      errorEvents: hasErrorData ? totalErrors : null,
      unresolvedIssues: hasErrorData ? totalUnresolvedIssues : null,
      uptimePct:
        uptimeSamples > 0 ? Number((uptimeSum / uptimeSamples).toFixed(2)) : null,
      emailsDelivered: hasEmailData ? totalDelivered : null,
      emailBounceRate:
        hasEmailData && totalDelivered + totalBounced > 0
          ? Number(((totalBounced / (totalDelivered + totalBounced)) * 100).toFixed(2))
          : null,
      totalSpendCents: hasSpendData ? totalSpendCents : null,
    },
    connectedSignals: {
      deployments: true,
      traffic: connectedTraffic,
      errors: connectedErrors,
      uptime: connectedUptime,
      email: connectedEmail,
      spend: connectedSpend,
    },
    series: {
      deployments: Array.from(depBuckets.values()),
      traffic: Array.from(trafficBuckets.values()),
      errors: Array.from(errorBuckets.values()).map((pt) => ({
        bucket: pt.bucket,
        label: pt.label,
        errors: pt.errors,
        uptimePct:
          pt.uptimeCount > 0 ? Number((pt.uptimeSum / pt.uptimeCount).toFixed(2)) : null,
      })),
      email: Array.from(emailBuckets.values()),
      spendByProvider: Array.from(spendByProviderMap.entries()).map(([provider, v]) => ({
        provider,
        amountCents: v.amountCents,
        currency: v.currency,
      })),
    },
    projectBreakdown,
  };
}

export function createAnalyticsRouter(api: ApiServices) {
  const router = new Hono<{ Variables: ApiEnvVariables }>();

  router.get("/summary", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const parsedRange = AnalyticsRangeSchema.safeParse(c.req.query("range") ?? "7d");
    const range: AnalyticsRange = parsedRange.success ? parsedRange.data : "7d";
    const projectId = c.req.query("projectId")?.trim() || null;

    // Kick off non-blocking background analytics sync (guarded by 5-min Redis cooldown)
    void syncOrganizationAnalytics(api, actor.organizationId, { force: false });

    const summary = await computeAnalyticsSummary(
      api,
      actor.organizationId,
      range,
      projectId,
    );
    return c.json(summary);
  });

  router.post("/refresh", requireOrgAuth(api, { project: ["read"] }), async (c) => {
    const actor = c.get("actor");
    const parsedRange = AnalyticsRangeSchema.safeParse(c.req.query("range") ?? "7d");
    const range: AnalyticsRange = parsedRange.success ? parsedRange.data : "7d";
    const projectId = c.req.query("projectId")?.trim() || null;

    const syncResult = await syncOrganizationAnalytics(api, actor.organizationId, {
      force: true,
    });
    const summary = await computeAnalyticsSummary(
      api,
      actor.organizationId,
      range,
      projectId,
    );
    return c.json({ sync: syncResult, summary });
  });

  return router;
}
