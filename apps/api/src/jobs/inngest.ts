import { Inngest } from "inngest";
import { serve as serveInngest } from "inngest/hono";
import type { ApiServices } from "../context";
import {
  pollDueOrganizationsTelemetry,
  syncOrganizationAnalytics,
} from "./analytics-sync";
import { syncConnection } from "./processor";

export function createStepfieldInngest(
  api: ApiServices,
  eventKey?: string,
  signingKey?: string,
) {
  const client = new Inngest({
    id: "stepfield-control-plane",
    ...(eventKey ? { eventKey } : {}),
  });

  const syncConnectionFn = client.createFunction(
    {
      id: "sync-provider-connection",
      retries: 3,
      triggers: [{ event: "stepfield/connection.sync" }],
    },
    async ({ event, step }) => {
      const data = event.data as { organizationId: string; connectionId: string };
      return await step.run("sync-connection", () =>
        syncConnection(api, data.organizationId, data.connectionId),
      );
    },
  );

  const syncAnalyticsFn = client.createFunction(
    {
      id: "sync-org-analytics",
      retries: 2,
      triggers: [{ event: "stepfield/analytics.sync" }],
    },
    async ({ event, step }) => {
      const data = event.data as { organizationId: string; force?: boolean };
      return await step.run("sync-analytics", () =>
        syncOrganizationAnalytics(api, data.organizationId, { force: data.force }),
      );
    },
  );

  const pollAllOrgsTelemetryFn = client.createFunction(
    {
      id: "poll-all-orgs-telemetry",
      retries: 1,
      triggers: [{ cron: "*/2 * * * *" }],
    },
    async ({ step }) => {
      return await step.run("poll-due-orgs", () =>
        pollDueOrganizationsTelemetry(api),
      );
    },
  );

  const handler = serveInngest({
    client,
    functions: [syncConnectionFn, syncAnalyticsFn, pollAllOrgsTelemetryFn],
    ...(signingKey ? { signingKey } : {}),
  });

  return { client, handler };
}
