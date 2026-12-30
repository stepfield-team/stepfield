import { createHash, randomUUID } from "node:crypto";
import { getConnector } from "@stepfield/connectors";
import type { ProviderId } from "@stepfield/contracts";
import { connectorWebhooks, providerConnections } from "@stepfield/db/schema";
import { and, eq } from "@stepfield/db/operators";
import { Hono } from "hono";
import type { ApiEnvVariables, ApiServices } from "../context";
import { processDodoWebhookEvent } from "../lib/billing";
import { loadDecryptedCredentials, syncConnection } from "../jobs/processor";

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
