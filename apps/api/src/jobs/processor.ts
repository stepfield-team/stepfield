import { randomUUID } from "node:crypto";
import { recordAuditEvent } from "@stepfield/auth/hooks";
import { getConnector } from "@stepfield/connectors";
import type { ProviderId, SyncConnectionResult } from "@stepfield/contracts";
import {
  approvalRequests,
  deployments,
  incidents,
  projects,
  providerConnections,
  services,
} from "@stepfield/db/schema";
import { and, desc, eq } from "@stepfield/db/operators";
import type { ApiServices } from "../context";
import { makeStreamEvent } from "../events";
import { getFreshCredentials, loadDecryptedCredentials } from "../lib/credentials";

export { loadDecryptedCredentials };

export async function syncConnection(
  api: ApiServices,
  organizationId: string,
  connectionId: string,
): Promise<SyncConnectionResult> {
  const [conn] = await api.db
    .select()
    .from(providerConnections)
    .where(
      and(
        eq(providerConnections.id, connectionId),
        eq(providerConnections.organizationId, organizationId),
      ),
    )
    .limit(1);

  if (!conn) {
    throw new Error("Connection not found.");
  }

  const provider = conn.provider as ProviderId;
  const connector = getConnector(provider);
  if (!connector) {
    return {
      connectionId,
      provider,
      servicesSynced: 0,
      deploymentsSynced: 0,
      status: "partial",
      message: `Live sync adapter for "${provider}" is planned in a later connector batch.`,
    };
  }

  try {
    const creds = await getFreshCredentials(api, conn);
    const [syncedServices, orgProjects] = await Promise.all([
      connector.listResources(creds),
      api.db
        .select({ id: projects.id, repoFullName: projects.repoFullName })
        .from(projects)
        .where(eq(projects.organizationId, organizationId)),
    ]);
    const projectByRepo = new Map<string, string>();
    for (const p of orgProjects) {
      if (p.repoFullName) {
        projectByRepo.set(p.repoFullName.trim().toLowerCase(), p.id);
      }
    }

    const serviceIdByExt = new Map<string, string>();
    const projectIdByExt = new Map<string, string | null>();

    for (const svc of syncedServices) {
      const [existing] = await api.db
        .select({ id: services.id, projectId: services.projectId })
        .from(services)
        .where(
          and(
            eq(services.organizationId, organizationId),
            eq(services.provider, provider),
            eq(services.externalId, svc.externalId),
          ),
        )
        .limit(1);

      const repoHint =
        typeof svc.metadata.repo === "string"
          ? svc.metadata.repo.trim().toLowerCase()
          : svc.kind === "repo"
            ? svc.externalId.trim().toLowerCase()
            : null;
      const inferredProjectId =
        existing?.projectId ?? (repoHint ? (projectByRepo.get(repoHint) ?? null) : null);

      const id = existing?.id ?? randomUUID();
      if (existing) {
        await api.db
          .update(services)
          .set({
            projectId: inferredProjectId,
            providerConnectionId: connectionId,
            name: svc.name,
            kind: svc.kind,
            url: svc.url,
            region: svc.region,
            status: svc.status,
            metadata: svc.metadata,
            lastSeenAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(services.id, existing.id));
      } else {
        await api.db.insert(services).values({
          id,
          organizationId,
          projectId: inferredProjectId,
          providerConnectionId: connectionId,
          provider,
          externalId: svc.externalId,
          name: svc.name,
          kind: svc.kind,
          url: svc.url,
          region: svc.region,
          status: svc.status,
          metadata: svc.metadata,
          lastSeenAt: new Date(),
        });
      }
      serviceIdByExt.set(svc.externalId, id);
      projectIdByExt.set(svc.externalId, inferredProjectId);
    }

    const syncedDeployments = await connector.listDeployments(creds, {
      limit: 25,
    });

    for (const dep of syncedDeployments) {
      const serviceId = dep.serviceExternalId
        ? (serviceIdByExt.get(dep.serviceExternalId) ?? null)
        : null;
      const projectId = dep.serviceExternalId
        ? (projectIdByExt.get(dep.serviceExternalId) ?? null)
        : null;

      const [existingDep] = await api.db
        .select({ id: deployments.id })
        .from(deployments)
        .where(
          and(
            eq(deployments.organizationId, organizationId),
            eq(deployments.provider, provider),
            eq(deployments.externalDeploymentId, dep.externalDeploymentId),
          ),
        )
        .limit(1);

      if (existingDep) {
        await api.db
          .update(deployments)
          .set({
            projectId,
            serviceId,
            status: dep.status,
            url: dep.url,
            finishedAt: dep.finishedAt,
            metadata: dep.metadata,
          })
          .where(eq(deployments.id, existingDep.id));
      } else {
        const depId = randomUUID();
        await api.db.insert(deployments).values({
          id: depId,
          organizationId,
          projectId,
          serviceId,
          provider,
          externalDeploymentId: dep.externalDeploymentId,
          commitSha: dep.commitSha,
          commitMessage: dep.commitMessage,
          branch: dep.branch,
          environment: dep.environment,
          status: dep.status,
          url: dep.url,
          preview: dep.preview,
          startedAt: dep.startedAt,
          finishedAt: dep.finishedAt,
          metadata: dep.metadata,
        });

        // Automatic sentinel correlation: open an incident for failed prod deploys
        if (dep.status === "error" && dep.environment === "production") {
          await api.db.insert(incidents).values({
            id: randomUUID(),
            organizationId,
            projectId,
            serviceId,
            deploymentId: depId,
            severity: "critical",
            status: "open",
            title: `Failed ${provider} production deployment`,
            summary: dep.commitMessage
              ? `Deployment ${dep.externalDeploymentId} failed after commit "${dep.commitMessage}".`
              : `Deployment ${dep.externalDeploymentId} entered error state.`,
            rootCauseCommitSha: dep.commitSha,
            source: "sentinel",
            metadata: { provider, externalDeploymentId: dep.externalDeploymentId },
          });
        }
      }
    }

    await api.db
      .update(providerConnections)
      .set({ status: "active", lastSyncedAt: new Date(), updatedAt: new Date() })
      .where(eq(providerConnections.id, connectionId));

    api.events.publish(
      makeStreamEvent(organizationId, "connection.synced", {
        connectionId,
        provider,
        servicesSynced: syncedServices.length,
        deploymentsSynced: syncedDeployments.length,
      }),
    );

    return {
      connectionId,
      provider,
      servicesSynced: syncedServices.length,
      deploymentsSynced: syncedDeployments.length,
      status: "ok",
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await api.db
      .update(providerConnections)
      .set({ status: "error", updatedAt: new Date() })
      .where(eq(providerConnections.id, connectionId));
    return {
      connectionId,
      provider,
      servicesSynced: 0,
      deploymentsSynced: 0,
      status: "error",
      message,
    };
  }
}

export async function executeApprovedAction(
  api: ApiServices,
  approvalId: string,
  approverUserId: string,
): Promise<{ ok: boolean; summary: string }> {
  const [req] = await api.db
    .select()
    .from(approvalRequests)
    .where(eq(approvalRequests.id, approvalId))
    .limit(1);

  if (!req || req.status !== "approved") {
    return { ok: false, summary: "Approval request is not in approved state." };
  }

  const provider = String(req.payload.provider ?? "vercel") as ProviderId;
  const connector = getConnector(provider);
  if (!connector) {
    return {
      ok: false,
      summary: `No live execution adapter configured for provider "${provider}".`,
    };
  }

  const [conn] = await api.db
    .select()
    .from(providerConnections)
    .where(
      and(
        eq(providerConnections.organizationId, req.organizationId),
        eq(providerConnections.provider, provider),
        eq(providerConnections.status, "active"),
      ),
    )
    .orderBy(desc(providerConnections.updatedAt))
    .limit(1);

  if (!conn) {
    return {
      ok: false,
      summary: `No active ${provider} connection found to execute action.`,
    };
  }

  const creds = await getFreshCredentials(api, conn);
  const result = await connector.execute(creds, req.action, req.payload);

  if (result.ok) {
    await api.db
      .update(approvalRequests)
      .set({ status: "executed" })
      .where(eq(approvalRequests.id, req.id));
  }

  await recordAuditEvent(api.db, {
    organizationId: req.organizationId,
    actorUserId: approverUserId,
    actorType: "user",
    action: result.ok ? "approval.executed" : "approval.execution_failed",
    resourceType: "approval_request",
    resourceId: req.id,
    metadata: {
      provider,
      requestedAction: req.action,
      ok: result.ok,
      summary: result.summary,
    },
  });

  api.events.publish(
    makeStreamEvent(req.organizationId, "approval.decided", {
      approvalId: req.id,
      status: result.ok ? "executed" : "approved",
      executionOk: result.ok,
      summary: result.summary,
    }),
  );

  return { ok: result.ok, summary: result.summary };
}
