import { randomUUID } from "node:crypto";
import {
  getConnector,
  getProviderCatalogEntry,
  type SyncedDeployment,
} from "@stepfield/connectors";
import type { ProviderId, SyncConnectionResult } from "@stepfield/contracts";
import { isWithinLimit } from "@stepfield/contracts/billing";
import {
  deployments,
  incidents,
  projectServices,
  projects,
  providerConnections,
  services,
} from "@stepfield/db/schema";
import { and, count, desc, eq, ne, sql } from "@stepfield/db/operators";
import type { ApiServices } from "../context";
import { makeStreamEvent } from "../events";
import { getOrgPlanContext } from "../lib/billing";
import { getFreshCredentials, loadDecryptedCredentials } from "../lib/credentials";
import { syncConnectionSpend } from "../lib/spend-sync";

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

/**
 * Reconciles synthetic GitHub push webhook anchors (`gh-push:*`) once real hosting
 * or CI deployments for the same `(projectId, shortSha)` progress or reach a terminal
 * status — preventing completed releases from staying stuck in `queued`.
 */
export async function reconcileSyntheticPushAnchors(
  api: ApiServices,
  organizationId: string,
  projectId: string,
  commitSha: string | null | undefined,
): Promise<number> {
  const shortSha = commitSha?.trim().toLowerCase().slice(0, 7) ?? "";
  if (shortSha.length < 7) return 0;

  const siblings = await api.db
    .select({
      id: deployments.id,
      serviceId: deployments.serviceId,
      provider: deployments.provider,
      externalDeploymentId: deployments.externalDeploymentId,
      status: deployments.status,
      startedAt: deployments.startedAt,
      finishedAt: deployments.finishedAt,
    })
    .from(deployments)
    .where(
      and(
        eq(deployments.organizationId, organizationId),
        eq(deployments.projectId, projectId),
        ne(deployments.origin, "legacy_unscoped"),
        sql`lower(coalesce(${deployments.commitSha}, '')) LIKE ${`${shortSha}%`}`,
      ),
    )
    .orderBy(desc(deployments.startedAt))
    .limit(40);

  const pushAnchors = siblings.filter(
    (d) =>
      d.externalDeploymentId.startsWith("gh-push:") &&
      (d.status === "queued" || d.status === "building"),
  );
  if (pushAnchors.length === 0) return 0;

  const realDeploys = siblings.filter(
    (d) =>
      !d.externalDeploymentId.startsWith("gh-push:") &&
      !JOB_RUN_PROVIDERS.has(d.provider as ProviderId),
  );
  if (realDeploys.length === 0) return 0;

  const latestByTarget = new Map<string, (typeof realDeploys)[number]>();
  for (const d of realDeploys) {
    const key = d.serviceId ?? `${d.provider}:${d.externalDeploymentId}`;
    if (!latestByTarget.has(key)) latestByTarget.set(key, d);
  }
  const targets = Array.from(latestByTarget.values());
  const anyBuilding = targets.some((d) => d.status === "building");
  const anyQueued = targets.some((d) => d.status === "queued");

  if (anyBuilding || anyQueued) {
    // Promote `queued` push anchors to `building` while real builds are actively running
    if (anyBuilding) {
      let updated = 0;
      for (const anchor of pushAnchors) {
        if (anchor.status !== "queued") continue;
        await api.db
          .update(deployments)
          .set({ status: "building" })
          .where(eq(deployments.id, anchor.id));
        updated++;
      }
      return updated;
    }
    return 0;
  }

  const nextStatus = targets.some((d) => d.status === "error")
    ? "error"
    : targets.some((d) => d.status === "ready")
      ? "ready"
      : "canceled";
  const finishedMs = targets.reduce(
    (max, d) => Math.max(max, d.finishedAt ? d.finishedAt.getTime() : 0),
    0,
  );
  const finishedAt = finishedMs > 0 ? new Date(finishedMs) : new Date();

  let updated = 0;
  for (const anchor of pushAnchors) {
    await api.db
      .update(deployments)
      .set({
        status: nextStatus,
        finishedAt,
        durationMs: computeDurationMs(anchor.startedAt, finishedAt),
      })
      .where(eq(deployments.id, anchor.id));
    updated++;
  }

  if (updated > 0) {
    api.events.publish(
      makeStreamEvent(organizationId, "deployment.updated", {
        projectId,
        provider: "github",
        status: nextStatus,
        commitSha: commitSha ?? null,
      }),
    );
  }
  return updated;
}

export async function upsertScopedDeployment(
  api: ApiServices,
  args: {
    organizationId: string;
    projectId: string;
    serviceId: string | null;
    provider: ProviderId;
    origin: "github_repo" | "provider_sync";
    dep: SyncedDeployment;
  },
) {
  const { organizationId, projectId, serviceId, provider, origin, dep } = args;
  const durationMs = computeDurationMs(dep.startedAt, dep.finishedAt);

  const [existingDep] = await api.db
    .select({
      id: deployments.id,
      status: deployments.status,
      commitSha: deployments.commitSha,
      commitMessage: deployments.commitMessage,
      branch: deployments.branch,
      environment: deployments.environment,
      preview: deployments.preview,
      url: deployments.url,
      startedAt: deployments.startedAt,
    })
    .from(deployments)
    .where(
      and(
        eq(deployments.organizationId, organizationId),
        eq(deployments.provider, provider),
        eq(deployments.externalDeploymentId, dep.externalDeploymentId),
      ),
    )
    .limit(1);

  let resolvedDepId: string;
  let isNewlyInserted = false;
  let statusChanged = false;

  if (existingDep) {
    resolvedDepId = existingDep.id;
    statusChanged = existingDep.status !== dep.status;
    const effectiveStartedAt = existingDep.startedAt ?? dep.startedAt;
    const effectiveDurationMs = computeDurationMs(effectiveStartedAt, dep.finishedAt);

    await api.db
      .update(deployments)
      .set({
        projectId,
        serviceId,
        origin,
        commitSha: dep.commitSha ?? existingDep.commitSha,
        commitMessage: dep.commitMessage ?? existingDep.commitMessage,
        branch: dep.branch ?? existingDep.branch,
        environment: dep.environment || existingDep.environment,
        preview: dep.preview,
        status: dep.status,
        url: dep.url ?? existingDep.url,
        finishedAt: dep.finishedAt,
        durationMs: effectiveDurationMs,
        metadata: dep.metadata,
      })
      .where(eq(deployments.id, existingDep.id));
  } else {
    const depId = randomUUID();
    const [upserted] = await api.db
      .insert(deployments)
      .values({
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
      })
      .onConflictDoUpdate({
        target: [
          deployments.organizationId,
          deployments.provider,
          deployments.externalDeploymentId,
        ],
        set: {
          projectId,
          serviceId,
          origin,
          status: dep.status,
          url: dep.url,
          finishedAt: dep.finishedAt,
          durationMs,
          metadata: dep.metadata,
        },
      })
      .returning({ id: deployments.id });

    resolvedDepId = upserted?.id ?? depId;
    isNewlyInserted = resolvedDepId === depId;
  }

  if (isNewlyInserted || statusChanged) {
    api.events.publish(
      makeStreamEvent(organizationId, "deployment.updated", {
        projectId,
        serviceId,
        provider,
        status: dep.status,
        previousStatus: existingDep?.status ?? null,
        commitSha: dep.commitSha ?? existingDep?.commitSha ?? null,
      }),
    );
  }

  // Reconcile any synthetic `gh-push:*` webhook anchor sharing this commit SHA
  // once real hosting/CI deployments start building or reach a terminal status.
  const effectiveCommitSha = dep.commitSha ?? existingDep?.commitSha ?? null;
  if (
    effectiveCommitSha &&
    !dep.externalDeploymentId.startsWith("gh-push:") &&
    !JOB_RUN_PROVIDERS.has(provider) &&
    (dep.status === "building" ||
      dep.status === "ready" ||
      dep.status === "error" ||
      dep.status === "canceled")
  ) {
    await reconcileSyntheticPushAnchors(
      api,
      organizationId,
      projectId,
      effectiveCommitSha,
    ).catch(() => undefined);
  }

  // Manage production deployment incidents:
  // - For GitHub deployments, only flag an incident when the *latest* deployment failed.
  // - When a newer production deployment succeeds, auto-resolve older open deploy incidents.
  if (dep.environment === "production" && serviceId && (isNewlyInserted || statusChanged)) {
    if (dep.status === "ready") {
      const [latestProd] = await api.db
        .select({ id: deployments.id })
        .from(deployments)
        .where(
          and(
            eq(deployments.organizationId, organizationId),
            eq(deployments.projectId, projectId),
            eq(deployments.serviceId, serviceId),
            eq(deployments.environment, "production"),
          ),
        )
        .orderBy(desc(deployments.startedAt))
        .limit(1);

      if (latestProd?.id === resolvedDepId) {
        const now = new Date();
        await api.db
          .update(incidents)
          .set({ status: "resolved", resolvedAt: now, updatedAt: now })
          .where(
            and(
              eq(incidents.organizationId, organizationId),
              eq(incidents.projectId, projectId),
              eq(incidents.serviceId, serviceId),
              eq(incidents.source, "deploy"),
              ne(incidents.status, "resolved"),
            ),
          );
      }
    } else if (dep.status === "error") {
      const isGithub = origin === "github_repo" || provider === "github";
      let shouldFlag = true;
      if (isGithub) {
        const [latestGh] = await api.db
          .select({ id: deployments.id })
          .from(deployments)
          .where(
            and(
              eq(deployments.organizationId, organizationId),
              eq(deployments.projectId, projectId),
              eq(deployments.serviceId, serviceId),
              eq(deployments.origin, "github_repo"),
              eq(deployments.environment, "production"),
            ),
          )
          .orderBy(desc(deployments.startedAt))
          .limit(1);
        shouldFlag = latestGh?.id === resolvedDepId;
      }

      if (shouldFlag) {
        const [existingInc] = await api.db
          .select({ id: incidents.id })
          .from(incidents)
          .where(
            and(
              eq(incidents.organizationId, organizationId),
              eq(incidents.deploymentId, resolvedDepId),
              eq(incidents.source, "deploy"),
              ne(incidents.status, "resolved"),
            ),
          )
          .limit(1);
        if (!existingInc) {
          await api.db.insert(incidents).values({
            id: randomUUID(),
            organizationId,
            projectId,
            serviceId,
            deploymentId: resolvedDepId,
            severity: "critical",
            status: "open",
            title: `Failed ${provider} production deployment`,
            summary: dep.commitMessage
              ? `Deployment ${dep.externalDeploymentId} failed after "${dep.commitMessage}".`
              : `Deployment ${dep.externalDeploymentId} entered error state.`,
            rootCauseCommitSha: dep.commitSha ?? existingDep?.commitSha ?? null,
            source: "deploy",
            metadata: { provider, externalDeploymentId: dep.externalDeploymentId },
          });
        }
      }
    }
  }
}

function healthIncidentTitle(
  serviceName: string,
  provider: ProviderId,
  status: string,
  healthCode: string | null,
): string {
  const providerName = getProviderCatalogEntry(provider)?.name ?? provider;
  switch (healthCode) {
    case "quota_exceeded":
      return `${serviceName} (${providerName}) exceeded quota limit`;
    case "budget_exceeded":
      return `${serviceName} (${providerName}) hit monthly budget cap`;
    case "paused":
    case "soft_blocked":
      return `${serviceName} (${providerName}) is paused`;
    case "suspended":
      return `${serviceName} (${providerName}) is suspended`;
    case "disabled":
      return `${serviceName} (${providerName}) is disabled`;
    case "crashed":
      return `${serviceName} (${providerName}) crashed`;
    case "stopped":
      return `${serviceName} (${providerName}) is stopped`;
    case "near_limit":
      return `${serviceName} (${providerName}) approaching usage limit`;
    case "verification_failed":
      return `${serviceName} (${providerName}) verification failed`;
    default:
      return status === "down"
        ? `${serviceName} (${providerName}) is offline`
        : `${serviceName} (${providerName}) is degraded`;
  }
}

export async function reconcileServiceHealthIncident(
  api: ApiServices,
  args: {
    organizationId: string;
    projectId: string | null;
    serviceId: string;
    provider: ProviderId;
    serviceName: string;
    status: "healthy" | "degraded" | "down" | "unknown";
    metadata: Record<string, unknown>;
  },
) {
  const { organizationId, projectId, serviceId, provider, serviceName, status, metadata } = args;
  const healthCode =
    typeof metadata.healthCode === "string" && metadata.healthCode.trim()
      ? metadata.healthCode.trim()
      : null;
  const healthReason =
    typeof metadata.healthReason === "string" && metadata.healthReason.trim()
      ? metadata.healthReason.trim()
      : null;

  const openHealthIncidents = await api.db
    .select()
    .from(incidents)
    .where(
      and(
        eq(incidents.organizationId, organizationId),
        eq(incidents.serviceId, serviceId),
        eq(incidents.source, "service_health"),
        ne(incidents.status, "resolved"),
      ),
    );

  const now = new Date();

  if (status === "healthy") {
    if (openHealthIncidents.length > 0) {
      await api.db
        .update(incidents)
        .set({ status: "resolved", resolvedAt: now, updatedAt: now })
        .where(
          and(
            eq(incidents.organizationId, organizationId),
            eq(incidents.serviceId, serviceId),
            eq(incidents.source, "service_health"),
            ne(incidents.status, "resolved"),
          ),
        );
      api.events.publish(makeStreamEvent(organizationId, "incident.updated", { serviceId }));
    }
    return;
  }

  const shouldAlert =
    status === "down" ||
    (status === "degraded" &&
      Boolean(
        healthCode === "near_limit" ||
          healthCode === "quota_exceeded" ||
          healthCode === "paused" ||
          healthCode === "disabled" ||
          healthCode === "verification_failed",
      ));

  if (!shouldAlert) return;

  const severity = status === "down" ? "critical" : "warning";
  const title = healthIncidentTitle(serviceName, provider, status, healthCode);
  const summary =
    healthReason ??
    (status === "down"
      ? `${serviceName} reported an offline or stopped state on ${provider}.`
      : `${serviceName} reported a degraded state on ${provider}.`);

  const existing = openHealthIncidents[0];
  if (existing) {
    if (
      existing.title !== title ||
      existing.summary !== summary ||
      existing.severity !== severity ||
      existing.projectId !== projectId
    ) {
      await api.db
        .update(incidents)
        .set({
          projectId,
          severity,
          title,
          summary,
          metadata: { provider, healthCode, serviceStatus: status },
          updatedAt: now,
        })
        .where(eq(incidents.id, existing.id));
      api.events.publish(makeStreamEvent(organizationId, "incident.updated", { serviceId }));
    }
    return;
  }

  await api.db.insert(incidents).values({
    id: randomUUID(),
    organizationId,
    projectId,
    serviceId,
    deploymentId: null,
    severity,
    status: "open",
    title,
    summary,
    rootCauseCommitSha: null,
    source: "service_health",
    metadata: { provider, healthCode, serviceStatus: status },
    detectedAt: now,
    updatedAt: now,
  });
  api.events.publish(makeStreamEvent(organizationId, "incident.updated", { serviceId }));
}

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

/**
 * Strictly read-only sync of a connected provider:
 *  - GitHub: tracks ONLY repos explicitly attached to active Stepfield projects
 *    and their real GitHub Deployments API events.
 *  - Hosting/data/observability providers: discovers live resources (auto-linking
 *    those matching a project's repo), and ingests deployments for services linked
 *    to a Stepfield project.
 *  - Job runners (Inngest / Trigger.dev): emits run health metrics to VictoriaMetrics.
 */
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

        const now = new Date();
        const [upsertedSvc] = await api.db
          .insert(services)
          .values({
            id: existing?.id ?? randomUUID(),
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
            positionX: 80,
            positionY: 220,
            metadata: { repo: repoKey, repoFullName: proj.repoFullName },
            lastSeenAt: now,
          })
          .onConflictDoUpdate({
            target: [services.organizationId, services.provider, services.externalId],
            set: {
              projectId: proj.id,
              providerConnectionId: connectionId,
              status: "healthy",
              lastSeenAt: now,
              updatedAt: now,
            },
          })
          .returning({ id: services.id });

        const svcId = upsertedSvc?.id ?? existing?.id ?? randomUUID();
        servicesSynced++;

        let repoDeps: SyncedDeployment[];
        try {
          repoDeps = await connector.listDeployments(creds, {
            resourceId: proj.repoFullName,
            limit: 20,
          });
        } catch (depErr) {
          const msg = depErr instanceof Error ? depErr.message : String(depErr);
          if (/\b401\b/.test(msg)) {
            const refreshed = await getFreshCredentials(api, conn, { force: true });
            repoDeps = await connector.listDeployments(refreshed, {
              resourceId: proj.repoFullName,
              limit: 20,
            });
          } else {
            throw depErr;
          }
        }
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
      let activeCreds = creds;
      const runWithAuthRetry = async <T>(fn: (c: typeof creds) => Promise<T>): Promise<T> => {
        try {
          return await fn(activeCreds);
        } catch (opErr) {
          const msg = opErr instanceof Error ? opErr.message : String(opErr);
          if (/\b(401|403)\b|invalidToken|invalid_token|token.*expired/i.test(msg)) {
            const refreshed = await getFreshCredentials(api, conn, { force: true }).catch(
              () => null,
            );
            if (refreshed && refreshed.token !== activeCreds.token) {
              activeCreds = refreshed;
              return await fn(activeCreds);
            }
          }
          throw opErr;
        }
      };

      const syncedServices = await runWithAuthRetry((c) => connector.listResources(c));
      const linkedServices: Array<{
        id: string;
        externalId: string;
        projectId: string;
      }> = [];

      const [planCtx, svcCountRow] = await Promise.all([
        getOrgPlanContext(api.db, organizationId),
        api.db
          .select({ v: count() })
          .from(services)
          .where(eq(services.organizationId, organizationId)),
      ]);
      let currentServiceCount = Number(svcCountRow[0]?.v ?? 0);

      const COMPUTE_KINDS = new Set(["frontend", "fullstack", "api", "worker"]);
      for (const svc of syncedServices) {
        const [existing] = await api.db
          .select({
            id: services.id,
            projectId: services.projectId,
            kind: services.kind,
            config: services.config,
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

        // Enforce `maxServicesPerOrg` for brand-new services while always updating existing ones.
        if (!existing && !isWithinLimit(currentServiceCount, planCtx.entitlements.maxServicesPerOrg)) {
          continue;
        }
        if (!existing) {
          currentServiceCount++;
        }

        const repoHint = normalizeRepo(svc.metadata.repo ?? svc.metadata.repoFullName);
        const inferredProjectId =
          existing?.projectId ?? (repoHint ? (projectByRepo.get(repoHint)?.id ?? null) : null);

        // Preserve GitHub repo-detected kind (e.g. Next.js fullstack) across periodic provider syncs.
        const existingCfg = (existing?.config ?? {}) as Record<string, unknown>;
        const detectedKind =
          typeof existingCfg.detectedKind === "string" && COMPUTE_KINDS.has(existingCfg.detectedKind)
            ? existingCfg.detectedKind
            : null;
        const resolvedKind =
          detectedKind && COMPUTE_KINDS.has(svc.kind) ? detectedKind : svc.kind;

        const now = new Date();
        const [upsertedSvc] = await api.db
          .insert(services)
          .values({
            id: existing?.id ?? randomUUID(),
            organizationId,
            projectId: inferredProjectId,
            providerConnectionId: connectionId,
            provider,
            externalId: svc.externalId,
            name: svc.name,
            kind: resolvedKind,
            url: svc.url,
            region: svc.region,
            status: svc.status,
            metadata: svc.metadata,
            lastSeenAt: now,
          })
          .onConflictDoUpdate({
            target: [services.organizationId, services.provider, services.externalId],
            set: {
              projectId: inferredProjectId,
              providerConnectionId: connectionId,
              name: svc.name,
              kind: resolvedKind,
              url: svc.url,
              region: svc.region,
              status: svc.status,
              metadata: svc.metadata,
              lastSeenAt: now,
              updatedAt: now,
            },
          })
          .returning({ id: services.id });

        const id = upsertedSvc?.id ?? existing?.id ?? randomUUID();
        servicesSynced++;

        await reconcileServiceHealthIncident(api, {
          organizationId,
          projectId: inferredProjectId,
          serviceId: id,
          provider,
          serviceName: svc.name,
          status: svc.status,
          metadata: svc.metadata,
        });

        if (inferredProjectId) {
          await api.db
            .insert(projectServices)
            .values({
              id: randomUUID(),
              organizationId,
              projectId: inferredProjectId,
              serviceId: id,
              positionX: null,
              positionY: null,
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoNothing({
              target: [projectServices.projectId, projectServices.serviceId],
            });
          linkedServices.push({
            id,
            externalId: svc.externalId,
            projectId: inferredProjectId,
          });
        }
      }

      if (JOB_RUN_PROVIDERS.has(provider)) {
        if (linkedServices.length > 0 && api.telemetry.vm.isConfigured()) {
          const runs = await runWithAuthRetry((c) => connector.listDeployments(c, { limit: 50 }));
          const succeeded = runs.filter((r) => r.status === "ready").length;
          const failed = runs.filter((r) => r.status === "error").length;
          const queued = runs.filter((r) => r.status === "queued").length;
          const retried = runs.filter((r) => r.status === "building").length;
          const durations = runs
            .map((r) =>
              typeof r.metadata.durationMs === "number"
                ? r.metadata.durationMs
                : r.finishedAt
                  ? Math.max(0, r.finishedAt.getTime() - r.startedAt.getTime())
                  : null,
            )
            .filter((d): d is number => d !== null && Number.isFinite(d))
            .sort((a, b) => a - b);
          const p95Ms =
            durations.length > 0
              ? Math.round(
                  durations[
                    Math.min(durations.length - 1, Math.ceil(0.95 * durations.length) - 1)
                  ]!,
                )
              : null;
          const nowMs = Date.now();
          const points = linkedServices.flatMap((svc) => {
            const labels = {
              org_id: organizationId,
              project_id: svc.projectId,
              service_id: svc.id,
              provider,
              service_kind: "queue",
            };
            return [
              { metric: "sf_jobs_completed" as const, value: succeeded, timestampMs: nowMs, labels },
              { metric: "sf_jobs_failed" as const, value: failed, timestampMs: nowMs, labels },
              { metric: "sf_jobs_retried" as const, value: retried, timestampMs: nowMs, labels },
              { metric: "sf_jobs_queued" as const, value: queued, timestampMs: nowMs, labels },
              ...(p95Ms !== null
                ? [{ metric: "sf_jobs_p95_ms" as const, value: p95Ms, timestampMs: nowMs, labels }]
                : []),
            ];
          });
          await api.telemetry.vm.writeMetrics(points).catch(() => 0);
        }
      } else if (linkedServices.length > 0) {
        const projectIdByExt = new Map(linkedServices.map((s) => [s.externalId, s]));
        for (const svc of linkedServices) {
          const svcDeps = await runWithAuthRetry((c) =>
            connector.listDeployments(c, {
              resourceId: svc.externalId,
              limit: 15,
            }),
          );
          for (const dep of svcDeps) {
            const matched =
              (dep.serviceExternalId ? projectIdByExt.get(dep.serviceExternalId) : undefined) ??
              svc;
            await upsertScopedDeployment(api, {
              organizationId,
              projectId: matched.projectId,
              serviceId: matched.id,
              provider,
              origin: "provider_sync",
              dep,
            });
            deploymentsSynced++;
          }
        }
      }
    }

    // Fetch account plan type, base fee, and usage/overage immediately on connect & sync
    await syncConnectionSpend(api, organizationId, conn, creds).catch(() => 0);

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
    console.error("[syncConnection] provider sync failed", {
      organizationId,
      connectionId,
      provider,
      message,
    });
    // Only mark the connection as needing Attention on genuine auth/credential revocation
    // failures — NEVER on transient upstream 5xx, rate limits, fair-use/soft-block pauses,
    // network blips, or DB lock races.
    const isTransientOrQuotaLimit =
      /fair_use|rate.?limit|too_many_requests|soft.?block|spend_limit|quota|billing|payment_overdue|429|50[0234]|timeout|econnreset|fetch failed/i.test(
        message,
      );
    const isAuthFailure =
      !isTransientOrQuotaLimit &&
      /\b401\b|invalid_grant|invalidToken|invalid_token|token_revoked|integration_configuration_disabled|unauthorized|bad credentials|token.*expired|installation token exchange failed \(40[134]\)|cannot decrypt|\b403\b.*(?:forbidden|not_authorized|invalid|revoked|expired|permission)/i.test(
        message,
      );
    if (isAuthFailure) {
      await api.db
        .update(providerConnections)
        .set({ status: "error", updatedAt: new Date() })
        .where(eq(providerConnections.id, connectionId));
    }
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
    .select({
      id: providerConnections.id,
      status: providerConnections.status,
      scopes: providerConnections.scopes,
    })
    .from(providerConnections)
    .where(eq(providerConnections.organizationId, organizationId));

  for (const conn of conns) {
    if (conn.status === "active") {
      await syncConnection(api, organizationId, conn.id).catch(() => null);
      continue;
    }
    // Self-heal OAuth / GitHub App connections stuck in "error" at most once every 30 min
    const canSelfHeal =
      conn.status === "error" &&
      (conn.scopes.includes("auth:oauth") || conn.scopes.includes("auth:github_app"));
    if (canSelfHeal) {
      const retryGuard = await api.redis
        .set(`conn:self-heal:${conn.id}`, "1", "EX", 1800, "NX")
        .then((r) => r === "OK")
        .catch(() => false);
      if (retryGuard) {
        await syncConnection(api, organizationId, conn.id).catch(() => null);
      }
    }
  }
}
