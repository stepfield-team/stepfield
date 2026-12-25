import { randomUUID } from "node:crypto";
import { recordAuditEvent } from "@stepfield/auth/hooks";
import {
  getConnector,
  getProviderCatalogEntry,
  type SyncedDeployment,
} from "@stepfield/connectors";
import type { ProviderId, SyncConnectionResult } from "@stepfield/contracts";
import {
  analyticsSnapshots,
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

const JOB_RUN_PROVIDERS = new Set<ProviderId>(["inngest", "trigger_dev"]);

function normalizeRepo(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw
    .trim()
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase();
  return trimmed.includes("/") ? trimmed : null;
}

function computeDurationMs(startedAt: Date, finishedAt: Date | null): number | null {
  if (!finishedAt) return null;
  const diff = finishedAt.getTime() - startedAt.getTime();
  return Number.isFinite(diff) && diff >= 0 ? Math.round(diff) : null;
}

async function upsertScopedDeployment(
  api: ApiServices,
  args: {
    organizationId: string;
    projectId: string;
    serviceId: string | null;
    provider: ProviderId;
    origin: "stepfield" | "github_repo";
    dep: SyncedDeployment;
  },
) {
  const { organizationId, projectId, serviceId, provider, origin, dep } = args;
  const durationMs = computeDurationMs(dep.startedAt, dep.finishedAt);

  const [existingDep] = await api.db
    .select({ id: deployments.id, origin: deployments.origin })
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
    // Preserve origin='stepfield' if this deployment was originally initiated from Stepfield.
    const nextOrigin = existingDep.origin === "stepfield" ? "stepfield" : origin;
    await api.db
      .update(deployments)
      .set({
        projectId,
        serviceId,
        origin: nextOrigin,
        status: dep.status,
        url: dep.url,
        finishedAt: dep.finishedAt,
        durationMs,
        metadata: dep.metadata,
      })
      .where(eq(deployments.id, existingDep.id));
    return;
  }

  const depId = randomUUID();
  await api.db.insert(deployments).values({
    id: depId,
    organizationId,
    projectId,
    serviceId,
    provider,
    externalDeploymentId: dep.externalDeploymentId,
    origin,
    commitSha: dep.commitSha,
    commitMessage: dep.commitMessage,
    branch: dep.branch,
    environment: dep.environment,
    status: dep.status,
    url: dep.url,
    preview: dep.preview,
    durationMs,
    startedAt: dep.startedAt,
    finishedAt: dep.finishedAt,
    metadata: dep.metadata,
  });

  // Open an incident automatically when a tracked production deployment errors.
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
        ? `Deployment ${dep.externalDeploymentId} failed after "${dep.commitMessage}".`
        : `Deployment ${dep.externalDeploymentId} entered error state.`,
      rootCauseCommitSha: dep.commitSha,
      source: "deploy",
      metadata: { provider, externalDeploymentId: dep.externalDeploymentId },
    });
  }
}

/**
 * Syncs a connected provider strictly respecting Stepfield's deployment scope:
 *  - GitHub: only tracks repos explicitly attached to active Stepfield projects
 *    and their real GitHub Deployments API events (never random repos or raw commits).
 *  - Hosting providers: discovers resources (auto-linking those matching a project's repo),
 *    and ONLY ingests deployments for services linked to a Stepfield project.
 *  - Job runners (Inngest / Trigger.dev): records run health metrics in analytics_snapshots
 *    instead of polluting the deployments table.
 */
const RAW_ID_DISPLAY_NAME_RE =
  /(?:team:[a-z0-9_-]+|\bteam_[a-z0-9]{6,}\b|\bTeam\s+\d+\b|\(OAuth\)|\(scoped(?:\s+key|\s+token)?\))/i;

function formatCleanDisplayName(provider: ProviderId, accountLabel: string): string {
  const providerName = getProviderCatalogEntry(provider)?.name ?? provider;
  const trimmed = accountLabel.trim();
  if (!trimmed) return providerName;
  if (trimmed.toLowerCase().startsWith(providerName.toLowerCase())) return trimmed;
  return `${providerName} (${trimmed})`;
}

const labelRefreshAttemptedAt = new Map<string, number>();

export async function refreshLegacyDisplayNameIfNeeded(
  api: ApiServices,
  conn: typeof providerConnections.$inferSelect,
  creds?: Awaited<ReturnType<typeof getFreshCredentials>>,
): Promise<string | null> {
  if (!RAW_ID_DISPLAY_NAME_RE.test(conn.displayName)) return null;
  const lastTry = labelRefreshAttemptedAt.get(conn.id) ?? 0;
  if (!creds && Date.now() - lastTry < 5 * 60_000) return null;
  labelRefreshAttemptedAt.set(conn.id, Date.now());
  const connector = getConnector(conn.provider as ProviderId);
  if (!connector) return null;
  try {
    const resolvedCreds = creds ?? (await getFreshCredentials(api, conn));
    const verify = await connector.verify(resolvedCreds);
    if (!verify.ok || !verify.accountLabel) return null;
    const nextName = formatCleanDisplayName(conn.provider as ProviderId, verify.accountLabel);
    if (nextName !== conn.displayName && !RAW_ID_DISPLAY_NAME_RE.test(nextName)) {
      await api.db
        .update(providerConnections)
        .set({ displayName: nextName, updatedAt: new Date() })
        .where(eq(providerConnections.id, conn.id));
      return nextName;
    }
  } catch {
    // Non-fatal: keep existing label if verify fails.
  }
  return null;
}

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
      message: `Live sync adapter for "${provider}" is not available.`,
    };
  }

  try {
    const creds = await getFreshCredentials(api, conn);
    await refreshLegacyDisplayNameIfNeeded(api, conn, creds);
    const orgProjects = await api.db
      .select({
        id: projects.id,
        repoFullName: projects.repoFullName,
        defaultBranch: projects.defaultBranch,
        repositories: projects.repositories,
      })
      .from(projects)
      .where(
        and(eq(projects.organizationId, organizationId), eq(projects.status, "active")),
      );

    const projectByRepo = new Map<string, { id: string; repoFullName: string }>();
    for (const p of orgProjects) {
      const repoEntries =
        Array.isArray(p.repositories) && p.repositories.length > 0
          ? p.repositories
          : p.repoFullName
            ? [{ repoFullName: p.repoFullName, defaultBranch: p.defaultBranch ?? "main" }]
            : [];
      for (const entry of repoEntries) {
        const normalized = normalizeRepo(entry.repoFullName);
        if (normalized) {
          projectByRepo.set(normalized, {
            id: p.id,
            repoFullName: entry.repoFullName.trim(),
          });
        }
      }
    }

    let servicesSynced = 0;
    let deploymentsSynced = 0;

    if (provider === "github") {
      // Strictly track ONLY GitHub repositories added to active Stepfield projects.
      for (const [repoKey, proj] of projectByRepo.entries()) {
        const [existing] = await api.db
          .select({ id: services.id })
          .from(services)
          .where(
            and(
              eq(services.organizationId, organizationId),
              eq(services.provider, "github"),
              eq(services.externalId, proj.repoFullName),
            ),
          )
          .limit(1);

        const svcId = existing?.id ?? randomUUID();
        if (existing) {
          await api.db
            .update(services)
            .set({
              projectId: proj.id,
              providerConnectionId: connectionId,
              status: "healthy",
              provisionState: "live",
              lastSeenAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(services.id, existing.id));
        } else {
          await api.db.insert(services).values({
            id: svcId,
            organizationId,
            projectId: proj.id,
            providerConnectionId: connectionId,
            provider: "github",
            externalId: proj.repoFullName,
            name: proj.repoFullName,
            kind: "repo",
            url: `https://github.com/${proj.repoFullName}`,
            region: null,
            status: "healthy",
            provisionState: "live",
            positionX: 80,
            positionY: 220,
            metadata: { repo: repoKey, repoFullName: proj.repoFullName },
            lastSeenAt: new Date(),
          });
        }
        servicesSynced++;

        const repoDeps = await connector.listDeployments(creds, {
          resourceId: proj.repoFullName,
          limit: 20,
        });
        for (const dep of repoDeps) {
          await upsertScopedDeployment(api, {
            organizationId,
            projectId: proj.id,
            serviceId: svcId,
            provider: "github",
            origin: "github_repo",
            dep,
          });
          deploymentsSynced++;
        }
      }
    } else {
      const syncedServices = await connector.listResources(creds);
      const linkedServices: Array<{
        id: string;
        externalId: string;
        projectId: string;
      }> = [];

      for (const svc of syncedServices) {
        const [existing] = await api.db
          .select({
            id: services.id,
            projectId: services.projectId,
            provisionState: services.provisionState,
          })
          .from(services)
          .where(
            and(
              eq(services.organizationId, organizationId),
              eq(services.provider, provider),
              eq(services.externalId, svc.externalId),
            ),
          )
          .limit(1);

        const repoHint = normalizeRepo(svc.metadata.repo ?? svc.metadata.repoFullName);
        const inferredProjectId =
          existing?.projectId ?? (repoHint ? (projectByRepo.get(repoHint)?.id ?? null) : null);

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
              provisionState:
                existing.provisionState === "draft" ? "live" : existing.provisionState,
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
            provisionState: "linked",
            metadata: svc.metadata,
            lastSeenAt: new Date(),
          });
        }
        servicesSynced++;

        if (inferredProjectId) {
          linkedServices.push({
            id,
            externalId: svc.externalId,
            projectId: inferredProjectId,
          });
        }
      }

      if (JOB_RUN_PROVIDERS.has(provider)) {
        // Record job run stats as analytics snapshots rather than polluting deployments.
        if (linkedServices.length > 0) {
          const runs = await connector.listDeployments(creds, { limit: 25 });
          const succeeded = runs.filter((r) => r.status === "ready").length;
          const failed = runs.filter((r) => r.status === "error").length;
          const now = new Date();
          const bucketStart = new Date(
            Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
          );
          const bucketEnd = new Date(bucketStart.getTime() + 24 * 60 * 60 * 1000);
          for (const svc of linkedServices) {
            await api.db
              .insert(analyticsSnapshots)
              .values({
                id: randomUUID(),
                organizationId,
                projectId: svc.projectId,
                serviceId: svc.id,
                providerConnectionId: connectionId,
                provider,
                category: "jobs",
                bucketStart,
                bucketEnd,
                metrics: {
                  runsTotal: runs.length,
                  runsSucceeded: succeeded,
                  runsFailed: failed,
                },
              })
              .onConflictDoUpdate({
                target: [
                  analyticsSnapshots.organizationId,
                  analyticsSnapshots.provider,
                  analyticsSnapshots.serviceId,
                  analyticsSnapshots.category,
                  analyticsSnapshots.bucketStart,
                ],
                set: {
                  metrics: {
                    runsTotal: runs.length,
                    runsSucceeded: succeeded,
                    runsFailed: failed,
                  },
                  recordedAt: new Date(),
                },
              });
          }
        }
      } else if (linkedServices.length > 0) {
        // Only sync deployments for services linked to an active Stepfield project.
        const projectIdByExt = new Map(linkedServices.map((s) => [s.externalId, s]));
        for (const svc of linkedServices) {
          const svcDeps = await connector.listDeployments(creds, {
            resourceId: svc.externalId,
            limit: 15,
          });
          for (const dep of svcDeps) {
            const matched =
              (dep.serviceExternalId ? projectIdByExt.get(dep.serviceExternalId) : undefined) ??
              svc;
            await upsertScopedDeployment(api, {
              organizationId,
              projectId: matched.projectId,
              serviceId: matched.id,
              provider,
              origin: "github_repo",
              dep,
            });
            deploymentsSynced++;
          }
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
        servicesSynced,
        deploymentsSynced,
      }),
    );

    return {
      connectionId,
      provider,
      servicesSynced,
      deploymentsSynced,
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

export async function syncOrgProjectConnections(
  api: ApiServices,
  organizationId: string,
): Promise<void> {
  const conns = await api.db
    .select({ id: providerConnections.id })
    .from(providerConnections)
    .where(
      and(
        eq(providerConnections.organizationId, organizationId),
        eq(providerConnections.status, "active"),
      ),
    );
  for (const conn of conns) {
    await syncConnection(api, organizationId, conn.id).catch(() => null);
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

  // Handle Stepfield stack/service deploy proposals approved from Remote MCP
  if (req.action === "stack:deploy" || req.action === "service:deploy") {
    const { runStackDeploy } = await import("./stack-deployer");
    const projectId =
      req.projectId ?? (typeof req.payload.projectId === "string" ? req.payload.projectId : "");
    if (!projectId) {
      return { ok: false, summary: "Approval payload is missing projectId." };
    }
    const serviceIds =
      req.action === "service:deploy" && typeof req.payload.serviceId === "string"
        ? [req.payload.serviceId]
        : undefined;
    const runResult = await runStackDeploy(api, {
      organizationId: req.organizationId,
      projectId,
      triggeredByUserId: approverUserId,
      triggerSource: "mcp_approved",
      serviceIds,
    });

    if (runResult.ok) {
      await api.db
        .update(approvalRequests)
        .set({ status: "executed" })
        .where(eq(approvalRequests.id, req.id));
    }

    await recordAuditEvent(api.db, {
      organizationId: req.organizationId,
      actorUserId: approverUserId,
      actorType: "user",
      action: runResult.ok ? "approval.executed" : "approval.execution_failed",
      resourceType: "approval_request",
      resourceId: req.id,
      metadata: {
        requestedAction: req.action,
        runId: runResult.runId,
        ok: runResult.ok,
        summary: runResult.summary,
      },
    });

    return { ok: runResult.ok, summary: runResult.summary };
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

    if (req.action === "deployment:rollback" && req.projectId) {
      await api.db.insert(deployments).values({
        id: randomUUID(),
        organizationId: req.organizationId,
        projectId: req.projectId,
        provider,
        externalDeploymentId: result.externalActionId ?? `rollback-${req.id.slice(0, 8)}`,
        origin: "stepfield",
        commitMessage: result.summary,
        environment: "production",
        status: "rolled_back",
        preview: false,
        startedAt: new Date(),
        finishedAt: new Date(),
        durationMs: 0,
        metadata: { approvalId: req.id, ...(result.metadata ?? {}) },
      });
    }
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
