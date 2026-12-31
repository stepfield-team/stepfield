import { sweepStaleAiReservations } from "@stepfield/ai/credits";
import { evaluateAlerts } from "./alerts";
import { backfillProviderMetrics } from "./backfill";
import { Inngest } from "inngest";
import { serve as serveInngest } from "inngest/hono";
import type { ApiServices } from "../context";
import {
  pollDueOrganizationsTelemetry,
  syncOrganizationAnalytics,
} from "./analytics-sync";
import { syncConnection } from "./processor";

export interface StepfieldInngestOptions {
  eventKey?: string;
  signingKey?: string;
  baseUrl?: string;
  isDev?: boolean;
  serveOrigin?: string;
}

export function createStepfieldInngest(
  api: ApiServices,
  opts: StepfieldInngestOptions = {},
) {
  const client = new Inngest({
    id: "stepfield-control-plane",
    ...(opts.eventKey ? { eventKey: opts.eventKey } : {}),
    ...(opts.baseUrl ? { baseUrl: opts.baseUrl } : {}),
    ...(opts.isDev !== undefined ? { isDev: opts.isDev } : {}),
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
      const data = event.data as {
        organizationId: string;
        force?: boolean;
        projectId?: string | null;
        days?: number;
      };
      return await step.run("sync-analytics", () =>
        syncOrganizationAnalytics(api, data.organizationId, {
          force: data.force,
          projectId: data.projectId ?? null,
          days: data.days,
        }),
      );
    },
  );

  const pollAllOrgsTelemetryFn = client.createFunction(
    {
      id: "poll-all-orgs-telemetry",
      retries: 1,
      triggers: [{ cron: "* * * * *" }],
    },
    async ({ step }) => {
      const first = await step.run("poll-due-orgs-0", () =>
        pollDueOrganizationsTelemetry(api),
      );
      await step.sleep("wait-30s", "30s");
      const second = await step.run("poll-due-orgs-30", () =>
        pollDueOrganizationsTelemetry(api),
      );
      return { first, second };
    },
  );

  const alertsFn = client.createFunction(
    { id: "evaluate-telemetry-rules", retries: 1, triggers: [{ cron: "* * * * *" }] },
    async () => {
      await evaluateAlerts(api);
      return { ok: true };
    },
  );
  const historyFn = client.createFunction(
    { id: "backfill-provider-metrics", retries: 1, triggers: [{ cron: "*/10 * * * *" }] },
    async () => {
      await backfillProviderMetrics(api, api.backfillDays ?? 30);
      return { ok: true };
    },
  );
  const sweepAiReservationsFn = client.createFunction(
    { id: "sweep-stale-ai-reservations", retries: 1, triggers: [{ cron: "*/5 * * * *" }] },
    async () => sweepStaleAiReservations(api.db, 5),
  );
  const handler = serveInngest({
    client,
    functions: [
      syncConnectionFn,
      syncAnalyticsFn,
      pollAllOrgsTelemetryFn,
      alertsFn,
      historyFn,
      sweepAiReservationsFn,
    ],
    ...(opts.signingKey ? { signingKey: opts.signingKey } : {}),
    ...(opts.serveOrigin ? { serveOrigin: opts.serveOrigin } : {}),
    servePath: "/api/inngest",
  });

  return { client, handler };
}
