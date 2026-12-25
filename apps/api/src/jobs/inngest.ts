import { Inngest } from "inngest";
import { serve as serveInngest } from "inngest/hono";
import type { ApiServices } from "../context";
import { syncOrganizationAnalytics } from "./analytics-sync";
import { executeApprovedAction, syncConnection } from "./processor";
import { runStackDeploy } from "./stack-deployer";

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

  const executeApprovalFn = client.createFunction(
    {
      id: "execute-approved-action",
      retries: 2,
      triggers: [{ event: "stepfield/approval.execute" }],
    },
    async ({ event, step }) => {
      const data = event.data as { approvalId: string; approverUserId: string };
      return await step.run("execute-action", () =>
        executeApprovedAction(api, data.approvalId, data.approverUserId),
      );
    },
  );

  const executeStackDeployFn = client.createFunction(
    {
      id: "execute-stack-deploy",
      retries: 1,
      triggers: [{ event: "stepfield/stack.deploy" }],
    },
    async ({ event, step }) => {
      const data = event.data as {
        organizationId: string;
        projectId: string;
        triggeredByUserId: string | null;
        triggerSource: "console_human" | "mcp_approved";
        serviceIds?: string[];
      };
      return await step.run("run-stack-deploy", () => runStackDeploy(api, data));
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

  const handler = serveInngest({
    client,
    functions: [syncConnectionFn, executeApprovalFn, executeStackDeployFn, syncAnalyticsFn],
    ...(signingKey ? { signingKey } : {}),
  });

  return { client, handler };
}
