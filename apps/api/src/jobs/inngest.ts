import { sweepStaleAiReservations } from "@stepfield/ai/credits";
import { evaluateAlerts } from "./alerts";
import {
  backfillProviderMetrics,
  setProjectBackfillStatus,
} from "./backfill";
import { makeStreamEvent } from "../events";
import { syncOrgProjectConnections } from "./processor";
import { Inngest } from "inngest";
import { serve as serveInngest } from "inngest/hono";
import type { ApiServices } from "../context";
import {
  pollDueOrganizationsTelemetry,
  syncOrganizationAnalytics,
} from "./analytics-sync";
import { correlateCommitAcrossProjectServices } from "../lib/release-groups";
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
  const correlateReleaseFn = client.createFunction(
    {
      id: "correlate-github-release",
      retries: 3,
      triggers: [{ event: "stepfield/release.correlate" }],
    },
    async ({ event, step }) => {
      const data = event.data as {
        organizationId: string;
        projectIds: string[];
        commitSha: string;
      };
      const first = await step.run("correlate-initial", () =>
        correlateCommitAcrossProjectServices(api, data.organizationId, {
          projectIds: data.projectIds,
          commitSha: data.commitSha,
        }),
      );
      if (first.stillInFlight || first.matchedDeployments === 0) {
        await step.sleep("wait-for-provider-builds", "25s");
        const second = await step.run("correlate-followup", () =>
          correlateCommitAcrossProjectServices(api, data.organizationId, {
            projectIds: data.projectIds,
            commitSha: data.commitSha,
          }),
        );
        return { first, second };
      }
      return { first };
    },
  );
  const backfillProjectFn = client.createFunction(
    {
      id: "backfill-new-project",
      retries: 2,
      triggers: [{ event: "stepfield/project.backfill" }],
    },
    async ({ event, step }) => {
      const data = event.data as {
        organizationId: string;
        projectId: string;
        days: number;
      };
      const startedAt = new Date().toISOString();
      await setProjectBackfillStatus(api, data.projectId, {
        state: "running",
        days: data.days,
        startedAt,
      });
      try {
        await step.run("sync-project-connections", () =>
          syncOrgProjectConnections(api, data.organizationId),
        );
        const result = await step.run("backfill-project-telemetry", () =>
          backfillProviderMetrics(api, data.days, {
            organizationId: data.organizationId,
            projectId: data.projectId,
          }),
        );
        await setProjectBackfillStatus(api, data.projectId, {
          state: "complete",
          days: data.days,
          startedAt,
          finishedAt: new Date().toISOString(),
          servicesBackfilled: result.backfilledServices,
          pointsWritten: result.pointsWritten,
        });
        api.events.publish(
          makeStreamEvent(data.organizationId, "analytics.synced", {
            projectId: data.projectId,
            backfill: "complete",
          }),
        );
        return result;
      } catch (err) {
        await setProjectBackfillStatus(api, data.projectId, {
          state: "failed",
          days: data.days,
          startedAt,
          finishedAt: new Date().toISOString(),
        });
        throw err;
      }
    },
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
      correlateReleaseFn,
      backfillProjectFn,
    ],
    ...(opts.signingKey ? { signingKey: opts.signingKey } : {}),
    ...(opts.serveOrigin ? { serveOrigin: opts.serveOrigin } : {}),
    servePath: "/api/inngest",
  });

  return { client, handler };
}
