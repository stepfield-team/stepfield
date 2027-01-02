import { createHash, randomUUID } from "node:crypto";
import { getConnector } from "@stepfield/connectors";
import type { ProviderId } from "@stepfield/contracts";
import { connectorWebhooks, projectServices, projects, providerConnections, services } from "@stepfield/db/schema";
import { and, eq, inArray } from "@stepfield/db/operators";
import { Hono } from "hono";
import type { ApiEnvVariables, ApiServices } from "../context";
import { makeStreamEvent } from "../events";
import { processDodoWebhookEvent } from "../lib/billing";
import {
  correlateCommitAcrossProjectServices,
  findProjectsForRepo,
  parseGithubWebhookRelease,
  parseVercelWebhookDeployment,
} from "../lib/release-groups";
import { loadDecryptedCredentials, syncConnection, upsertScopedDeployment } from "../jobs/processor";

type ProviderConnectionRow = typeof providerConnections.$inferSelect;

async function processGithubReleaseForConnection(
  api: ApiServices,
  conn: ProviderConnectionRow,
  args: {
    eventType: string;
    deliveryId: string;
    payloadHash: string;
    parsedBody: unknown;
  },
): Promise<{
  duplicate?: boolean;
  ignored?: boolean;
  reason?: string;
  correlatedProjects?: number;
  commitSha?: string;
}> {
  const { eventType, deliveryId, payloadHash, parsedBody } = args;
  const scopedDeliveryId = deliveryId;

  const [existing] = await api.db
    .select({ id: connectorWebhooks.id })
    .from(connectorWebhooks)
    .where(
      and(
        eq(connectorWebhooks.provider, "github"),
        eq(connectorWebhooks.deliveryId, scopedDeliveryId),
      ),
    )
    .limit(1);

  if (existing) return { duplicate: true };

  const ghRelease = parseGithubWebhookRelease(eventType, parsedBody);
  const rowId = randomUUID();
  await api.db.insert(connectorWebhooks).values({
    id: rowId,
    organizationId: conn.organizationId,
    providerConnectionId: conn.id,
    provider: "github",
    deliveryId: scopedDeliveryId,
    eventType,
    payloadHash,
    status: "received",
  });

  if (!ghRelease) {
    await api.db
      .update(connectorWebhooks)
      .set({ status: "ignored", processedAt: new Date() })
      .where(eq(connectorWebhooks.id, rowId));
    return { ignored: true, reason: "event_not_applicable" };
  }

  const matchedProjects = await findProjectsForRepo(
    api,
    conn.organizationId,
    ghRelease.repoFullName,
  );

  if (matchedProjects.length === 0) {
    await api.db
      .update(connectorWebhooks)
      .set({ status: "ignored", processedAt: new Date() })
      .where(eq(connectorWebhooks.id, rowId));
    return { ignored: true, reason: "repo_not_attached_to_project" };
  }

  const [repoSvc] = await api.db
    .select({ id: services.id })
    .from(services)
    .where(
      and(
        eq(services.organizationId, conn.organizationId),
        eq(services.provider, "github"),
        eq(services.externalId, ghRelease.repoFullName),
      ),
    )
    .limit(1);

  for (const proj of matchedProjects) {
    await upsertScopedDeployment(api, {
      organizationId: conn.organizationId,
      projectId: proj.id,
      serviceId: repoSvc?.id ?? null,
      provider: "github",
      origin: "github_repo",
      dep: {
        externalDeploymentId: ghRelease.externalDeploymentId,
        commitSha: ghRelease.commitSha,
        commitMessage: ghRelease.commitMessage,
        branch: ghRelease.branch,
        environment: ghRelease.environment,
        status: ghRelease.status,
        url: ghRelease.url,
        preview: ghRelease.environment !== "production",
        startedAt: ghRelease.startedAt,
        finishedAt:
          ghRelease.status === "ready" ||
          ghRelease.status === "error" ||
          ghRelease.status === "canceled"
            ? new Date()
            : null,
        metadata: {
          repo: ghRelease.repoFullName,
          webhookEvent: eventType,
          deliveryId,
        },
      },
    });
  }

  api.events.publish(
    makeStreamEvent(conn.organizationId, "deployment.updated", {
      commitSha: ghRelease.commitSha,
      repo: ghRelease.repoFullName,
      eventType,
      status: ghRelease.status,
    }),
  );

  const projectIds = matchedProjects.map((p) => p.id);
  void correlateCommitAcrossProjectServices(api, conn.organizationId, {
    projectIds,
    commitSha: ghRelease.commitSha,
  })
    .then(async (res) => {
      await api.db
        .update(connectorWebhooks)
        .set({ status: "processed", processedAt: new Date() })
        .where(eq(connectorWebhooks.id, rowId));
      // Schedule a gentle follow-up check if any hosting service hasn't finished yet
      if (res.stillInFlight || res.matchedDeployments === 0) {
        setTimeout(() => {
          void correlateCommitAcrossProjectServices(api, conn.organizationId, {
            projectIds,
            commitSha: ghRelease.commitSha,
          }).catch(() => undefined);
        }, 20_000);
      }
    })
    .catch(async () => {
      await api.db
        .update(connectorWebhooks)
        .set({ status: "failed", processedAt: new Date() })
        .where(eq(connectorWebhooks.id, rowId));
    });

  return {
    correlatedProjects: projectIds.length,
    commitSha: ghRelease.commitSha,
  };
}

async function processVercelDeploymentForConnection(
  api: ApiServices,
  conn: ProviderConnectionRow,
  args: {
    deliveryId: string;
    payloadHash: string;
    parsed: NonNullable<ReturnType<typeof parseVercelWebhookDeployment>>;
  },
): Promise<{ duplicate?: boolean; matchedServices: number }> {
  const { deliveryId, payloadHash, parsed } = args;

  const [existing] = await api.db
    .select({ id: connectorWebhooks.id })
    .from(connectorWebhooks)
    .where(
      and(
        eq(connectorWebhooks.provider, "vercel"),
        eq(connectorWebhooks.deliveryId, deliveryId),
      ),
    )
    .limit(1);

  if (existing) return { duplicate: true, matchedServices: 0 };

  const rowId = randomUUID();
  await api.db.insert(connectorWebhooks).values({
    id: rowId,
    organizationId: conn.organizationId,
    providerConnectionId: conn.id,
    provider: "vercel",
    deliveryId,
    eventType: parsed.eventType,
    payloadHash,
    status: "received",
  });

  const svcRows = parsed.projectId
    ? await api.db
        .select()
        .from(services)
        .where(
          and(
            eq(services.organizationId, conn.organizationId),
            eq(services.provider, "vercel"),
            eq(services.externalId, parsed.projectId),
          ),
        )
    : [];

  let matchedServices = 0;
  for (const svc of svcRows) {
    let targetProjectId = svc.projectId;
    if (!targetProjectId) {
      const [link] = await api.db
        .select({ projectId: projectServices.projectId })
        .from(projectServices)
        .where(
          and(
            eq(projectServices.organizationId, conn.organizationId),
            eq(projectServices.serviceId, svc.id),
          ),
        )
        .limit(1);
      targetProjectId = link?.projectId ?? null;
    }
    if (!targetProjectId) continue;
    matchedServices++;
    await upsertScopedDeployment(api, {
      organizationId: conn.organizationId,
      projectId: targetProjectId,
      serviceId: svc.id,
      provider: "vercel",
      origin: "provider_sync",
      dep: {
        externalDeploymentId: parsed.externalDeploymentId,
        serviceExternalId: parsed.projectId ?? svc.externalId,
        commitSha: parsed.commitSha,
        commitMessage: parsed.commitMessage,
        branch: parsed.branch,
        environment: parsed.environment,
        status: parsed.status,
        url: parsed.url,
        preview: parsed.environment !== "production",
        startedAt: parsed.startedAt,
        finishedAt: parsed.finishedAt,
        metadata: {
          projectName: parsed.projectName ?? svc.name,
          webhookEvent: parsed.eventType,
          deliveryId,
        },
      },
    });
  }

  if (matchedServices === 0) {
    void syncConnection(api, conn.organizationId, conn.id).then(async (res) => {
      await api.db
        .update(connectorWebhooks)
        .set({
          status: res.status === "error" ? "failed" : "processed",
          processedAt: new Date(),
        })
        .where(eq(connectorWebhooks.id, rowId));
    });
  } else {
    await api.db
      .update(connectorWebhooks)
      .set({ status: "processed", processedAt: new Date() })
      .where(eq(connectorWebhooks.id, rowId));
  }

  return { matchedServices };
}

export function createWebhooksRouter(api: ApiServices) {
  const router = new Hono<{ Variables: ApiEnvVariables }>();

  // Per-IP fixed-window rate limit protecting all public webhook endpoints against floods.
  router.use("*", async (c, next) => {
    if (api.redis) {
      const forwarded = c.req.header("cf-connecting-ip") ?? c.req.header("x-forwarded-for") ?? "";
      const ip = forwarded.split(",")[0]?.trim() || "unknown";
      const bucket = Math.floor(Date.now() / 60_000);
      const rateKey = `webhooks:ip:rate:${ip}:${bucket}`;
      try {
        const res = await api.redis.multi().incr(rateKey).expire(rateKey, 120).exec();
        const count = Number(res?.[0]?.[1] ?? 0);
        if (count > 120) {
          c.header("Retry-After", "60");
          return c.json({ error: "rate_limited" }, 429);
        }
      } catch {
        // Fail open on transient Redis error so legitimate webhooks are not dropped
      }
    }
    await next();
  });

  // Dodo Payments Standard Webhooks endpoint (must be registered BEFORE /:provider/:connectionId)
  router.post("/dodo", async (c) => {
    if (!api.dodoBilling.isWebhookConfigured()) {
      return c.json({ error: "webhook_not_configured" }, 503);
    }

    const webhookId = c.req.header("webhook-id")?.trim() ?? "";
    const webhookSignature = c.req.header("webhook-signature")?.trim() ?? "";
    const webhookTimestamp = c.req.header("webhook-timestamp")?.trim() ?? "";

    if (!webhookId || !webhookSignature || !webhookTimestamp) {
      return c.json({ error: "missing_webhook_headers" }, 400);
    }

    const rawBody = await c.req.text();
    try {
      const result = await processDodoWebhookEvent(api, rawBody, {
        "webhook-id": webhookId,
        "webhook-signature": webhookSignature,
        "webhook-timestamp": webhookTimestamp,
      });
      return c.json(result, 200);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/signature|timestamp|invalid|verify|unwrap|webhook/i.test(message)) {
        return c.json({ error: "invalid_signature" }, 401);
      }
      return c.json({ error: "webhook_processing_failed" }, 500);
    }
  });

  // App-level GitHub App webhook endpoint (GitHub Apps send to one URL across all installations)
  router.post("/github", async (c) => {
    const connector = getConnector("github");
    const rawBody = await c.req.text();
    const signature = c.req.header("x-hub-signature-256") ?? c.req.header("x-signature");
    const eventType = c.req.header("x-github-event") ?? "webhook";
    const payloadHash = createHash("sha256").update(rawBody).digest("hex");
    const baseDeliveryId = c.req.header("x-github-delivery") ?? payloadHash;

    const appSecret = api.oauthEnv.githubAppWebhookSecret;
    const verifiedByAppSecret = Boolean(
      appSecret && connector.verifyWebhook(rawBody, signature, appSecret),
    );

    if (verifiedByAppSecret && eventType === "ping") {
      return c.json({ ok: true, ping: true }, 200);
    }

    let parsedBody: unknown = null;
    try {
      parsedBody = JSON.parse(rawBody);
    } catch {
      if (verifiedByAppSecret) {
        return c.json({ error: "invalid_json" }, 400);
      }
      return c.json({ error: appSecret ? "invalid_signature" : "webhook_not_configured" }, appSecret ? 401 : 400);
    }

    const bodyObj = (parsedBody && typeof parsedBody === "object"
      ? parsedBody
      : {}) as Record<string, unknown>;
    const installationObj =
      bodyObj.installation && typeof bodyObj.installation === "object"
        ? (bodyObj.installation as Record<string, unknown>)
        : null;
    const installationId =
      installationObj?.id != null ? String(installationObj.id) : null;
    const repoObj =
      bodyObj.repository && typeof bodyObj.repository === "object"
        ? (bodyObj.repository as Record<string, unknown>)
        : null;
    const repoFullName = typeof repoObj?.full_name === "string" ? repoObj.full_name : null;

    // Narrow directly via indexed columns instead of scanning and decrypting every org connection.
    let candidateConns: ProviderConnectionRow[] = [];
    if (installationId) {
      candidateConns = await api.db
        .select()
        .from(providerConnections)
        .where(
          and(
            eq(providerConnections.provider, "github"),
            eq(providerConnections.status, "active"),
            eq(providerConnections.externalAccountId, `gh:install:${installationId}`),
          ),
        );
    }

    if (candidateConns.length === 0 && repoFullName) {
      const [svcOrgs, projOrgs] = await Promise.all([
        api.db
          .select({ organizationId: services.organizationId })
          .from(services)
          .where(and(eq(services.provider, "github"), eq(services.externalId, repoFullName))),
        api.db
          .select({ organizationId: projects.organizationId })
          .from(projects)
          .where(eq(projects.repoFullName, repoFullName)),
      ]);
      const orgIds = Array.from(
        new Set([...svcOrgs, ...projOrgs].map((r) => r.organizationId)),
      );
      if (orgIds.length > 0) {
        candidateConns = await api.db
          .select()
          .from(providerConnections)
          .where(
            and(
              eq(providerConnections.provider, "github"),
              eq(providerConnections.status, "active"),
              inArray(providerConnections.organizationId, orgIds),
            ),
          );
      }
    }

    let anySecretConfigured = Boolean(appSecret);
    let matchedConns: ProviderConnectionRow[] = [];

    if (verifiedByAppSecret) {
      matchedConns = candidateConns;
    } else {
      for (const conn of candidateConns.slice(0, 20)) {
        try {
          const creds = loadDecryptedCredentials(api, conn);
          if (creds.webhookSecret) {
            anySecretConfigured = true;
            if (connector.verifyWebhook(rawBody, signature, creds.webhookSecret)) {
              matchedConns.push(conn);
            }
          }
        } catch {
          // Skip connections whose credentials fail to decrypt
        }
      }
      if (!anySecretConfigured) {
        return c.json({ error: "webhook_not_configured" }, 400);
      }
      if (matchedConns.length === 0) {
        return c.json({ error: "invalid_signature" }, 401);
      }
      if (eventType === "ping") {
        return c.json({ ok: true, ping: true }, 200);
      }
    }

    if (matchedConns.length === 0) {
      return c.json({ ok: true, ignored: true, reason: "no_matching_connection" }, 202);
    }

    const results = [];
    for (const conn of matchedConns) {
      const deliveryId =
        matchedConns.length > 1 ? `${baseDeliveryId}:${conn.id}` : baseDeliveryId;
      const res = await processGithubReleaseForConnection(api, conn, {
        eventType,
        deliveryId,
        payloadHash,
        parsedBody,
      });
      results.push({ connectionId: conn.id, ...res });
    }

    return c.json({ ok: true, accepted: true, matched: results.length, results }, 202);
  });

  // App-level Vercel Integration webhook endpoint (Vercel sends all deployment events to one URL)
  router.post("/vercel", async (c) => {
    const connector = getConnector("vercel");
    const rawBody = await c.req.text();
    const signature = c.req.header("x-vercel-signature") ?? c.req.header("x-signature");
    const payloadHash = createHash("sha256").update(rawBody).digest("hex");

    const clientSecret = api.oauthEnv.vercelOauthClientSecret;
    const verifiedByClientSecret = Boolean(
      clientSecret && connector.verifyWebhook(rawBody, signature, clientSecret),
    );

    let parsedBody: unknown = null;
    try {
      parsedBody = JSON.parse(rawBody);
    } catch {
      if (verifiedByClientSecret) {
        return c.json({ error: "invalid_json" }, 400);
      }
      return c.json(
        { error: clientSecret ? "invalid_signature" : "webhook_not_configured" },
        clientSecret ? 401 : 400,
      );
    }

    const parsed = parseVercelWebhookDeployment(parsedBody);
    if (verifiedByClientSecret && !parsed) {
      return c.json({ ok: true, ignored: true, reason: "event_not_applicable" }, 200);
    }

    // Narrow directly via indexed teamId / Vercel projectId instead of decrypting every org connection.
    let candidateConns: ProviderConnectionRow[] = [];
    if (parsed?.teamId) {
      candidateConns = await api.db
        .select()
        .from(providerConnections)
        .where(
          and(
            eq(providerConnections.provider, "vercel"),
            eq(providerConnections.status, "active"),
            eq(providerConnections.externalAccountId, parsed.teamId),
          ),
        );
    }

    if (candidateConns.length === 0 && parsed?.projectId) {
      const svcMatches = await api.db
        .select({ organizationId: services.organizationId })
        .from(services)
        .where(
          and(
            eq(services.provider, "vercel"),
            eq(services.externalId, parsed.projectId),
          ),
        );
      const orgIds = Array.from(new Set(svcMatches.map((s) => s.organizationId)));
      if (orgIds.length > 0) {
        candidateConns = await api.db
          .select()
          .from(providerConnections)
          .where(
            and(
              eq(providerConnections.provider, "vercel"),
              eq(providerConnections.status, "active"),
              inArray(providerConnections.organizationId, orgIds),
            ),
          );
      }
    }

    let anySecretConfigured = Boolean(clientSecret);
    let matchedConns: ProviderConnectionRow[] = [];

    if (verifiedByClientSecret) {
      matchedConns = candidateConns;
    } else {
      for (const conn of candidateConns.slice(0, 20)) {
        try {
          const creds = loadDecryptedCredentials(api, conn);
          if (creds.webhookSecret) {
            anySecretConfigured = true;
            if (connector.verifyWebhook(rawBody, signature, creds.webhookSecret)) {
              matchedConns.push(conn);
            }
          }
        } catch {
          // Skip connections whose credentials fail to decrypt
        }
      }
      if (!anySecretConfigured) {
        return c.json({ error: "webhook_not_configured" }, 400);
      }
      if (matchedConns.length === 0) {
        return c.json({ error: "invalid_signature" }, 401);
      }
    }

    if (!parsed) {
      return c.json({ ok: true, ignored: true, reason: "event_not_applicable" }, 200);
    }

    if (matchedConns.length === 0) {
      return c.json({ ok: true, ignored: true, reason: "no_matching_connection" }, 200);
    }

    const rootObj = parsedBody as Record<string, unknown>;
    const baseDeliveryId =
      c.req.header("x-vercel-id") ??
      (typeof rootObj.id === "string" && rootObj.id ? rootObj.id : payloadHash);

    const results = [];
    for (const conn of matchedConns) {
      const deliveryId =
        matchedConns.length > 1 ? `${baseDeliveryId}:${conn.id}` : baseDeliveryId;
      const res = await processVercelDeploymentForConnection(api, conn, {
        deliveryId,
        payloadHash,
        parsed,
      });
      results.push({ connectionId: conn.id, ...res });
    }

    return c.json({ ok: true, accepted: true, matched: results.length, results }, 202);
  });

  router.post("/:provider/:connectionId", async (c) => {
    const provider = c.req.param("provider") as ProviderId;
    const connectionId = c.req.param("connectionId");
    const connector = getConnector(provider);
    if (!connector) {
      return c.json({ error: "unsupported_provider" }, 404);
    }

    const [conn] = await api.db
      .select()
      .from(providerConnections)
      .where(
        and(
          eq(providerConnections.id, connectionId),
          eq(providerConnections.provider, provider),
        ),
      )
      .limit(1);

    if (!conn) {
      return c.json({ error: "not_found" }, 404);
    }

    const rawBody = await c.req.text();
    const creds = loadDecryptedCredentials(api, conn);
    if (!creds.webhookSecret) {
      return c.json({ error: "webhook_not_configured" }, 400);
    }

    const signature =
      c.req.header("x-hub-signature-256") ??
      c.req.header("x-vercel-signature") ??
      c.req.header("x-signature");

    if (!connector.verifyWebhook(rawBody, signature, creds.webhookSecret)) {
      return c.json({ error: "invalid_signature" }, 401);
    }

    const payloadHash = createHash("sha256").update(rawBody).digest("hex");
    const deliveryId =
      c.req.header("x-github-delivery") ??
      c.req.header("x-vercel-id") ??
      payloadHash;
    const eventType =
      c.req.header("x-github-event") ??
      c.req.header("x-vercel-event") ??
      "webhook";

    // Smart commit-centric flow: when GitHub sends push/deployment/workflow_run,
    // immediately record the release anchor and correlate ONLY the hosting services
    // attached to matching projects (avoiding blind full-connection polling).
    if (provider === "github") {
      if (eventType === "ping") {
        return c.json({ ok: true, ping: true }, 200);
      }
      let parsedBody: unknown = null;
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        parsedBody = null;
      }

      const ghRes = await processGithubReleaseForConnection(api, conn, {
        eventType,
        deliveryId,
        payloadHash,
        parsedBody,
      });
      if (ghRes.duplicate) {
        return c.json({ ok: true, duplicate: true });
      }
      if (ghRes.ignored && ghRes.reason === "repo_not_attached_to_project") {
        return c.json({ ok: true, ignored: true, reason: ghRes.reason }, 202);
      }
      if (!ghRes.ignored) {
        return c.json(
          {
            ok: true,
            accepted: true,
            correlatedProjects: ghRes.correlatedProjects,
            commitSha: ghRes.commitSha,
          },
          202,
        );
      }
      return c.json({ ok: true, accepted: true }, 202);
    }

    if (provider === "vercel") {
      let parsedBody: unknown = null;
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        parsedBody = null;
      }
      const parsed = parseVercelWebhookDeployment(parsedBody);
      if (parsed) {
        const res = await processVercelDeploymentForConnection(api, conn, {
          deliveryId,
          payloadHash,
          parsed,
        });
        if (res.duplicate) return c.json({ ok: true, duplicate: true });
        return c.json({ ok: true, accepted: true, matchedServices: res.matchedServices }, 202);
      }
    }

    const [existing] = await api.db
      .select({ id: connectorWebhooks.id })
      .from(connectorWebhooks)
      .where(
        and(
          eq(connectorWebhooks.provider, provider),
          eq(connectorWebhooks.deliveryId, deliveryId),
        ),
      )
      .limit(1);

    if (existing) {
      return c.json({ ok: true, duplicate: true });
    }

    const rowId = randomUUID();
    await api.db.insert(connectorWebhooks).values({
      id: rowId,
      organizationId: conn.organizationId,
      providerConnectionId: conn.id,
      provider,
      deliveryId,
      eventType,
      payloadHash,
      status: "received",
    });

    void syncConnection(api, conn.organizationId, conn.id).then(async (res) => {
      await api.db
        .update(connectorWebhooks)
        .set({
          status: res.status === "error" ? "failed" : "processed",
          processedAt: new Date(),
        })
        .where(eq(connectorWebhooks.id, rowId));
    });

    return c.json({ ok: true, accepted: true }, 202);
  });

  return router;
}
