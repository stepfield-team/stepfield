import { createHash, randomUUID } from "node:crypto";
import { getConnector } from "@stepfield/connectors";
import type { ProviderId } from "@stepfield/contracts";
import { connectorWebhooks, providerConnections, services } from "@stepfield/db/schema";
import { and, eq } from "@stepfield/db/operators";
import { Hono } from "hono";
import type { ApiEnvVariables, ApiServices } from "../context";
import { makeStreamEvent } from "../events";
import { processDodoWebhookEvent } from "../lib/billing";
import {
  correlateCommitAcrossProjectServices,
  findProjectsForRepo,
  parseGithubWebhookRelease,
} from "../lib/release-groups";
import { loadDecryptedCredentials, syncConnection, upsertScopedDeployment } from "../jobs/processor";

export function createWebhooksRouter(api: ApiServices) {
  const router = new Hono<{ Variables: ApiEnvVariables }>();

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

    // Smart commit-centric flow: when GitHub sends push/deployment/workflow_run,
    // immediately record the release anchor and correlate ONLY the hosting services
    // attached to matching projects (avoiding blind full-connection polling).
    if (provider === "github") {
      let parsedBody: unknown = null;
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        parsedBody = null;
      }

      const ghRelease = parseGithubWebhookRelease(eventType, parsedBody);
      if (ghRelease) {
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
          return c.json({ ok: true, ignored: true, reason: "repo_not_attached_to_project" }, 202);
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

        return c.json(
          {
            ok: true,
            accepted: true,
            correlatedProjects: projectIds.length,
            commitSha: ghRelease.commitSha,
          },
          202,
        );
      }
    }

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
