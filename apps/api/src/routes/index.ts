import { createIngestRouter } from "./ingest";
import { createMonitoringRouter } from "./monitoring";
import { Hono } from "hono";
import type { ApiEnvVariables, ApiServices } from "../context";
import { createAiRouter } from "./ai";
import { createAnalyticsRouter } from "./analytics";
import { createAuditRouter } from "./audit";
import { createBillingRouter } from "./billing";
import { createBoardRouter } from "./board";
import { createConnectionsRouter } from "./connections";
import { createGovernanceRouter } from "./governance";
import { buildOpenApiSpec } from "./openapi";
import { createOperationsRouter } from "./operations";
import { createProjectsRouter } from "./projects";
import { createStreamRouter } from "./stream";
import { createWebhooksRouter } from "./webhooks";

export function createApiV1Router(api: ApiServices, apiOrigin: string) {
  const v1 = new Hono<{ Variables: ApiEnvVariables }>()
    .get("/openapi.json", (c) => c.json(buildOpenApiSpec(apiOrigin)))
    .get("/me", async (c) => {
      const session = await api.auth.api.getSession({ headers: c.req.raw.headers });
      if (!session) {
        return c.json({ error: { code: "unauthorized", message: "Authentication required." } }, 401);
      }
      return c.json({
        user: {
          id: session.user.id,
          name: session.user.name,
          email: session.user.email,
          image: session.user.image,
          role: session.user.role,
        },
        session: {
          id: session.session.id,
          activeOrganizationId: session.session.activeOrganizationId,
          expiresAt: session.session.expiresAt,
        },
      });
    })
    .route("/ingest", createIngestRouter(api))
    .route("/projects", createMonitoringRouter(api))
    .route("/billing", createBillingRouter(api))
    .route("/ai", createAiRouter(api))
    .route("/projects", createProjectsRouter(api))
    .route("/projects", createBoardRouter(api))
    .route("/analytics", createAnalyticsRouter(api))
    .route("/connections", createConnectionsRouter(api))
    .route("/", createOperationsRouter(api))
    .route("/", createGovernanceRouter(api))
    .route("/audit-events", createAuditRouter(api))
    .route("/webhooks", createWebhooksRouter(api))
    .route("/stream", createStreamRouter(api));

  return v1;
}

export type ApiV1Type = ReturnType<typeof createApiV1Router>;
