import { randomBytes, randomUUID } from "node:crypto";
import { Hono } from "hono";
import { recordAuditEvent } from "@stepfield/auth/hooks";
import { customTelemetryQuery, explorerQuery, monitorInput, type ExplorerResult } from "@stepfield/contracts";
import { buildVaultAad, decryptSecret, encryptSecret } from "@stepfield/crypto";
import { and, desc, eq, gte, sql } from "@stepfield/db/operators";
import { deployments, monitors, projects, projectServices, services } from "@stepfield/db/schema";
import type { ApiEnvVariables, ApiServices } from "../context";
import { requireOrgAuth } from "../middleware/auth";
import { getOrgPlanContext } from "../lib/billing";
import { ingestDigest, metricExpression } from "../lib/monitoring";
import { validDestination } from "../jobs/alerts";

export function maskNotificationDestination(channel: string, raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "Configured";
  if (channel === "email") {
    const at = trimmed.indexOf("@");
    if (at <= 0) return "•••";
    const local = trimmed.slice(0, at);
    const domain = trimmed.slice(at + 1);
    const prefix = local.slice(0, Math.min(2, local.length));
    return `${prefix}***@${domain}`;
  }
  if (channel === "pagerduty") {
    return `PagerDuty ••••${trimmed.slice(-4)}`;
  }
  try {
    const u = new URL(trimmed);
    const last4 = trimmed.slice(-4);
    if (channel === "slack") return `hooks.slack.com/…/${last4}`;
    if (channel === "discord") return `discord.com/…/${last4}`;
    return `${u.hostname}/…/${last4}`;
  } catch {
    return `••••${trimmed.slice(-4)}`;
  }
}

export function createMonitoringRouter(api: ApiServices) {
  const router = new Hono<{ Variables: ApiEnvVariables }>();
  const read = requireOrgAuth(api, { project: ["read"], deployment: ["read"] });
  const manage = requireOrgAuth(api, { connection: ["create"] });
  function links(org: string, project: string, service: string) {
    return api.db
      .select({ id: projectServices.id })
      .from(projectServices)
      .innerJoin(projects, eq(projectServices.projectId, projects.id))
      .innerJoin(services, eq(projectServices.serviceId, services.id))
      .where(
        and(
          eq(projectServices.organizationId, org),
          eq(services.organizationId, org),
          eq(projects.organizationId, org),
          eq(projects.status, "active"),
          eq(projectServices.projectId, project),
          eq(projectServices.serviceId, service),
        ),
      )
      .limit(1);
  }
  router.get("/:projectId/monitoring", read, async (c) => {
    const actor = c.get("actor");
    const items = await api.db
      .select({
        id: monitors.id,
        name: monitors.name,
        kind: monitors.kind,
        state: monitors.state,
        lastSeen: monitors.lastSeen,
        serviceId: projectServices.serviceId,
        config: monitors.config,
        destination: monitors.destination,
      })
      .from(monitors)
      .innerJoin(projectServices, eq(monitors.linkId, projectServices.id))
      .where(
        and(
          eq(monitors.organizationId, actor.organizationId),
          eq(projectServices.organizationId, actor.organizationId),
          eq(projectServices.projectId, c.req.param("projectId")),
        ),
      )
      .orderBy(desc(monitors.createdAt));
    return c.json({
      canManage: actor.actorType === "user" && ["owner", "admin"].includes(actor.role),
      items: items.map(({ config, destination, ...row }) => {
        let destinationPreview: string | null = null;
        if (row.kind === "rule" && destination && api.kekRing) {
          try {
            const raw = decryptSecret(
              destination,
              buildVaultAad({
                organizationId: actor.organizationId,
                provider: "alert",
                externalAccountId: row.id,
              }),
              api.kekRing,
            );
            const ch = typeof config.channel === "string" ? config.channel : "webhook";
            destinationPreview = maskNotificationDestination(ch, raw);
          } catch {
            destinationPreview = "Encrypted";
          }
        }
        return {
          ...row,
          ...(row.kind === "rule"
            ? { rule: config, destinationPreview }
            : row.kind === "view"
              ? { query: config }
              : {}),
        };
      }),
    });
  });

  router.post("/:projectId/monitoring", manage, async (c) => {
    const actor = c.get("actor");
    if (actor.actorType !== "user" || !["owner", "admin"].includes(actor.role))
      return c.json({ error: "forbidden" }, 403);
    const org = actor.organizationId;
    const parsed = monitorInput.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return c.json({ message: "Check the name, service, filters and destination." }, 400);
    const input = parsed.data;
    const [link] = await links(org, c.req.param("projectId"), input.serviceId);
    if (!link) return c.json({ error: "unmapped_service" }, 404);
    const id = randomUUID();
    const token =
      input.kind === "key" ? "sf_ingest_" + randomBytes(32).toString("base64url") : undefined;
    let destination: ReturnType<typeof encryptSecret> | undefined;
    if (input.kind === "rule") {
      if (!api.kekRing || (input.rule.channel === "email" && !api.emailSender))
        return c.json({ message: "Delivery is not configured." }, 503);
      if (!validDestination(input.rule.channel, input.destination))
        return c.json({ message: "Check the notification destination." }, 400);
      destination = encryptSecret(
        input.destination,
        buildVaultAad({ organizationId: org, provider: "alert", externalAccountId: id }),
        api.kekRing,
        api.kekVersion,
      );
    }
    const added = await api.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${org}))`);
      const [usage] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(monitors)
        .where(and(eq(monitors.organizationId, org), eq(monitors.kind, input.kind)));
      if (usage.count >= 100) return false;
      await tx
        .insert(monitors)
        .values({
          id,
          organizationId: org,
          linkId: link.id,
          kind: input.kind,
          name: input.name,
          config:
            input.kind === "rule"
              ? input.rule
              : input.kind === "view"
                ? { ...input.query, serviceId: input.serviceId }
                : {},
          keyHash: token ? ingestDigest(token) : null,
          destination,
        });
      return true;
    });
    if (!added) return c.json({ message: "Remove an unused item before adding another." }, 409);
    await recordAuditEvent(api.db, {
      organizationId: org,
      actorUserId: actor.userId,
      actorType: "user",
      resourceType: "monitor",
      resourceId: id,
      action: `monitor.${input.kind}.created`,
    });
    c.header("Cache-Control", "no-store");
    return c.json({ id, token }, 201);
  });

  router.delete("/:projectId/monitoring/:id", manage, async (c) => {
    const actor = c.get("actor");
    if (actor.actorType !== "user" || !["owner", "admin"].includes(actor.role))
      return c.json({ error: "forbidden" }, 403);
    const [removed] = await api.db
      .delete(monitors)
      .where(
        and(
          eq(monitors.id, c.req.param("id")),
          eq(monitors.organizationId, actor.organizationId),
          sql`exists (select 1 from ${projectServices} where ${projectServices.id}=${monitors.linkId}
        and ${projectServices.projectId}=${c.req.param("projectId")} and ${projectServices.organizationId}=${actor.organizationId})`,
        ),
      )
      .returning({ id: monitors.id, kind: monitors.kind, keyHash: monitors.keyHash });
    if (!removed) return c.json({ error: "not_found" }, 404);
    if (removed.keyHash) {
      await api.redis.del(`telemetry:ingest:scope:${removed.keyHash}`).catch(() => undefined);
    }
    await recordAuditEvent(api.db, {
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      actorType: "user",
      resourceType: "monitor",
      resourceId: removed.id,
      action: `monitor.${removed.kind}.deleted`,
    });
    return c.json({ ok: true });
  });

  router.post("/:projectId/explore", read, async (c) => {
    const orgId = c.get("actor").organizationId;
    const projectId = c.req.param("projectId");
    const parsed = explorerQuery.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ message: "Check your filters and metric name." }, 400);
    const q = parsed.data;
    const { serviceId } = q;
    const [link] = await links(orgId, projectId, serviceId);
    if (!link) return c.json({ error: "unmapped_service" }, 404);
    const { entitlements } = await getOrgPlanContext(api.db, orgId);
    const hours = Math.min(
      q.hours,
      24 * (q.tab === "metrics" ? entitlements.metricRetentionDays : entitlements.logRetentionDays),
    );
    const now = Date.now(),
      since = new Date(now - hours * 3600000);
    const step = Math.max(60, Math.ceil((hours * 3600) / 120));
    const { vm, clickhouse } = api.telemetry;
    const result: ExplorerResult = {};
    try {
      if (q.tab === "metrics") {
        if (!vm.isConfigured()) throw new Error();
        result.expression = metricExpression(orgId, serviceId, q);
        const rows = await vm.queryRange(result.expression, since.getTime(), now, step, true);
        result.series = rows[0]?.values ?? [];
      } else if (q.tab === "logs") {
        if (!clickhouse.isConfigured()) throw new Error();
        result.histogram = [];
        const [logRows, clusters] = await Promise.all([
          clickhouse.queryLogs({
            orgId,
            serviceId,
            since,
            routePattern: q.route,
            search: q.search,
            field: q.field,
            value: q.value,
            minStatus: q.minStatus,
            minDuration: q.minDuration,
            histogram: result.histogram,
            bucketSeconds: step,
            limit: 200,
          }),
          clickhouse
            .queryErrorClusters({
              orgId,
              projectId,
              serviceId,
              since,
              limit: 8,
            })
            .catch(() => []),
        ]);
        result.logs = logRows;
        result.errorClusters = clusters;
      } else {
        if (!clickhouse.isConfigured()) throw new Error();
        if (q.traceId) {
          const waterfall = await clickhouse.queryTraceWaterfall({
            orgId,
            projectId,
            traceId: q.traceId,
            since,
          });
          result.spans = waterfall.spans;
          result.correlatedLogs = waterfall.logs.map((l) => ({
            id: l.id,
            timestamp: l.timestamp,
            level: l.level,
            message: l.message,
            serviceId: l.serviceId,
            serviceName: l.serviceName,
            spanId: l.spanId ?? null,
            statusCode: l.statusCode,
            durationMs: l.durationMs,
          }));
        } else {
          result.spans = await clickhouse.querySpans({
            orgId,
            projectId,
            serviceId,
            since,
            route: q.route,
            minDuration: q.minDuration,
          });
        }
        const rows = await api.db
          .select({
            serviceId: deployments.serviceId,
            commitSha: deployments.commitSha,
            startedAt: deployments.startedAt,
          })
          .from(deployments)
          .where(
            and(
              eq(deployments.organizationId, orgId),
              eq(deployments.projectId, projectId),
              eq(deployments.status, "ready"),
              gte(deployments.startedAt, new Date(since.getTime() - 86400000)),
            ),
          )
          .orderBy(desc(deployments.startedAt))
          .limit(250);
        result.releases = rows.map((r) => ({ ...r, startedAt: r.startedAt.toISOString() }));
      }
      return c.json(result);
    } catch {
      return c.json({ message: "The telemetry store could not complete this query." }, 503);
    }
  });

  router.post("/:projectId/telemetry/search", read, async (c) => {
    const orgId = c.get("actor").organizationId;
    const projectId = c.req.param("projectId");
    const parsed = customTelemetryQuery.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json(
        {
          message: "Invalid custom telemetry query.",
          details: parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`),
        },
        400,
      );
    }
    const { clickhouse } = api.telemetry;
    if (!clickhouse.isConfigured()) {
      return c.json({ message: "Telemetry store is unavailable." }, 503);
    }
    const { entitlements } = await getOrgPlanContext(api.db, orgId);
    const linked = await api.db
      .select({ serviceId: projectServices.serviceId })
      .from(projectServices)
      .where(and(eq(projectServices.organizationId, orgId), eq(projectServices.projectId, projectId)));
    const serviceIds = linked.map((r) => r.serviceId);
    if (parsed.data.serviceId && !serviceIds.includes(parsed.data.serviceId)) {
      return c.json({ error: "unmapped_service" }, 404);
    }
    try {
      const result = await clickhouse.customSearch({
        orgId,
        projectId,
        serviceIds,
        query: parsed.data,
        maxRetentionDays: entitlements.logRetentionDays,
      });
      return c.json(result);
    } catch (err) {
      return c.json(
        { message: err instanceof Error ? err.message : "Telemetry query failed." },
        400,
      );
    }
  });
  return router;
}
