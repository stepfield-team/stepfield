import { getConnector, type SyncedDeployment } from "@stepfield/connectors";
import type {
  ActiveServiceVersion,
  DeploymentStatusSchema,
  ProviderId,
  ReleaseGroup,
  ReleaseScope,
  ReleaseServiceState,
} from "@stepfield/contracts";
import {
  deployments,
  projectServices,
  projects,
  providerConnections,
  services,
} from "@stepfield/db/schema";
import { and, eq, inArray } from "@stepfield/db/operators";
import type { z } from "zod";
import type { ApiServices } from "../context";
import { makeStreamEvent } from "../events";
import { getFreshCredentials } from "../lib/credentials";
import { reconcileSyntheticPushAnchors, upsertScopedDeployment } from "../jobs/processor";

type DeploymentStatus = z.infer<typeof DeploymentStatusSchema>;

const COMPUTE_KINDS = new Set(["frontend", "fullstack", "api", "worker", "queue"]);
const FRONTEND_KINDS = new Set(["frontend", "dns"]);
const BACKEND_KINDS = new Set(["api", "worker", "queue"]);
const JOB_RUN_PROVIDERS = new Set<string>(["inngest", "trigger_dev"]);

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

export function normalizeShortSha(sha: string | null | undefined): string | null {
  if (!sha) return null;
  const cleaned = sha.trim().toLowerCase();
  if (cleaned.length < 7) return null;
  return cleaned.slice(0, 7);
}

function classifyScope(
  deployedServices: ReadonlyArray<{ serviceKind: string }>,
  hasGithubEvent: boolean,
  hasCommitSha: boolean,
): ReleaseScope {
  if (!hasCommitSha && deployedServices.length > 0) return "manual";
  if (deployedServices.length === 0) return hasGithubEvent ? "repo_only" : "manual";

  const hasFullstack = deployedServices.some((s) => s.serviceKind === "fullstack");
  const hasFrontend = deployedServices.some((s) => FRONTEND_KINDS.has(s.serviceKind));
  const hasBackend = deployedServices.some((s) => BACKEND_KINDS.has(s.serviceKind));

  if (deployedServices.length > 1 && ((hasFrontend && hasBackend) || hasFullstack)) {
    return "multi_service";
  }
  if (hasFullstack) return "fullstack";
  if (hasFrontend) return "frontend";
  if (hasBackend) return "backend";
  return "repo_only";
}

function rollupStatus(statuses: readonly DeploymentStatus[]): DeploymentStatus {
  if (statuses.length === 0) return "queued";
  if (statuses.some((s) => s === "error")) return "error";
  if (statuses.some((s) => s === "building" || s === "queued")) {
    return statuses.some((s) => s === "building") ? "building" : "queued";
  }
  if (statuses.some((s) => s === "ready")) return "ready";
  if (statuses.some((s) => s === "rolled_back")) return "rolled_back";
  return "canceled";
}

export interface RawDeploymentLike {
  id: string;
  projectId: string | null;
  serviceId: string | null;
  provider: string;
  externalDeploymentId: string;
  origin: string;
  commitSha: string | null;
  commitMessage: string | null;
  branch: string | null;
  environment: string;
  status: string;
  url: string | null;
  preview: boolean;
  durationMs: number | null;
  startedAt: Date;
  finishedAt: Date | null;
  metadata: Record<string, unknown>;
}

export interface RawServiceLike {
  id: string;
  name: string;
  kind: string;
  provider: string;
  projectId: string | null;
  /** All project IDs this service belongs to (via project_services join). */
  projectIds?: string[];
}

export interface RawProjectLike {
  id: string;
  name: string;
}

export interface BuildReleaseGroupsOptions {
  deployments: readonly RawDeploymentLike[];
  services: readonly RawServiceLike[];
  projects: readonly RawProjectLike[];
  status?: string | null;
  scope?: string | null;
  provider?: string | null;
  environment?: string | null;
  search?: string | null;
  page?: number;
  pageSize?: number;
}

/**
 * Pure deterministic commit-correlation engine:
 * - Merges GitHub anchor events + hosting provider deploys sharing the same (projectId, shortSha)
 *   into a single cohesive ReleaseGroup.
 * - Tracks unchanged compute services inside the same project with their last-deployed SHA so
 *   partial / monorepo deploys show exactly what changed vs what stayed live.
 * - Computes scope (fullstack, frontend, backend, multi_service, repo_only, manual) and rollup status.
 */
export function buildReleaseGroups(opts: BuildReleaseGroupsOptions): {
  items: ReleaseGroup[];
  activeVersions: ActiveServiceVersion[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  countsByStatus: { all: number; ready: number; building: number; error: number };
} {
  const sortedDeps = [...opts.deployments].sort(
    (a, b) => b.startedAt.getTime() - a.startedAt.getTime(),
  );
  const serviceById = new Map(opts.services.map((s) => [s.id, s]));
  const projectNameById = new Map(opts.projects.map((p) => [p.id, p.name]));

  // Map projectId -> non-repo compute services belonging to that project
  const computeServicesByProject = new Map<string, RawServiceLike[]>();
  for (const svc of opts.services) {
    if (!COMPUTE_KINDS.has(svc.kind)) continue;
    const targetProjects = new Set<string>(svc.projectIds ?? []);
    if (svc.projectId) targetProjects.add(svc.projectId);
    for (const pid of targetProjects) {
      const list = computeServicesByProject.get(pid) ?? [];
      if (!list.some((existing) => existing.id === svc.id)) list.push(svc);
      computeServicesByProject.set(pid, list);
    }
  }

  // Group deployments by (projectId, shortSha) or (projectId, id) when no commit SHA exists
  const buckets = new Map<
    string,
    {
      groupKey: string;
      projectId: string | null;
      commitSha: string | null;
      shortSha: string | null;
      rows: RawDeploymentLike[];
    }
  >();

  for (const dep of sortedDeps) {
    const shortSha = normalizeShortSha(dep.commitSha);
    const scopePrefix = dep.projectId ?? "org";
    const groupKey = shortSha ? `${scopePrefix}:${shortSha}` : `${scopePrefix}:manual:${dep.id}`;
    const bucket = buckets.get(groupKey);
    if (bucket) {
      bucket.rows.push(dep);
      if (dep.commitSha && (!bucket.commitSha || dep.commitSha.length > bucket.commitSha.length)) {
        bucket.commitSha = dep.commitSha;
      }
    } else {
      buckets.set(groupKey, {
        groupKey,
        projectId: dep.projectId,
        commitSha: dep.commitSha,
        shortSha,
        rows: [dep],
      });
    }
  }

  // Build active live version per compute service (latest non-github deploy, fallback to any)
  const latestDeployByService = new Map<string, RawDeploymentLike>();
  for (const dep of sortedDeps) {
    if (!dep.serviceId) continue;
    if (dep.origin === "github_repo") continue;
    if (!latestDeployByService.has(dep.serviceId)) {
      latestDeployByService.set(dep.serviceId, dep);
    }
  }

  const activeVersions: ActiveServiceVersion[] = [];
  for (const svc of opts.services) {
    if (!COMPUTE_KINDS.has(svc.kind)) continue;
    const latest = latestDeployByService.get(svc.id);
    if (!latest) continue;
    activeVersions.push({
      serviceId: svc.id,
      serviceName: svc.name,
      serviceKind: svc.kind as ActiveServiceVersion["serviceKind"],
      provider: latest.provider as ProviderId,
      projectId: svc.projectId ?? latest.projectId,
      projectName: (svc.projectId ?? latest.projectId)
        ? (projectNameById.get((svc.projectId ?? latest.projectId)!) ?? null)
        : null,
      commitSha: latest.commitSha,
      shortSha: normalizeShortSha(latest.commitSha),
      branch: latest.branch,
      status: latest.status as DeploymentStatus,
      url: latest.url,
      startedAt: latest.startedAt.toISOString(),
    });
  }

  // Index deployments by serviceId sorted newest-first for historical "unchanged" lookup
  const depsByService = new Map<string, RawDeploymentLike[]>();
  for (const dep of sortedDeps) {
    if (!dep.serviceId || dep.origin === "github_repo") continue;
    const list = depsByService.get(dep.serviceId) ?? [];
    list.push(dep);
    depsByService.set(dep.serviceId, list);
  }

  const groups: ReleaseGroup[] = [];
  for (const bucket of buckets.values()) {
    const githubRows = bucket.rows.filter((r) => r.origin === "github_repo");
    const hostingRows = bucket.rows.filter((r) => r.origin !== "github_repo");
    const hasGithubEvent = githubRows.length > 0;
    const githubUrl = githubRows.find((r) => r.url)?.url ?? null;

    // Deduplicate multiple provider retries per serviceId (keep newest)
    const latestHostingByService = new Map<string, RawDeploymentLike>();
    for (const r of hostingRows) {
      const key = r.serviceId ?? `${r.provider}:${r.externalDeploymentId}`;
      if (!latestHostingByService.has(key)) {
        latestHostingByService.set(key, r);
      }
    }

    const deployedStates: ReleaseServiceState[] = [];
    const deployedServiceIds = new Set<string>();
    for (const r of latestHostingByService.values()) {
      const svc = r.serviceId ? serviceById.get(r.serviceId) : undefined;
      if (r.serviceId) deployedServiceIds.add(r.serviceId);
      deployedStates.push({
        serviceId: r.serviceId ?? r.id,
        serviceName: svc?.name ?? r.provider,
        serviceKind: (svc?.kind ?? "api") as ReleaseServiceState["serviceKind"],
        provider: r.provider as ProviderId,
        status: r.status as DeploymentStatus,
        role: "deployed",
        deploymentId: r.id,
        commitSha: r.commitSha,
        shortSha: normalizeShortSha(r.commitSha),
        durationMs: r.durationMs,
        url: r.url,
        startedAt: r.startedAt.toISOString(),
        finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
      });
    }

    // Group timestamps & headline metadata
    const allStarts = bucket.rows.map((r) => r.startedAt.getTime());
    const minStartMs = Math.min(...allStarts);
    const maxFinishMs = Math.max(
      ...bucket.rows.map((r) => (r.finishedAt ? r.finishedAt.getTime() : 0)),
    );
    const startedAt = new Date(minStartMs);
    const finishedAt = maxFinishMs > 0 ? new Date(maxFinishMs) : null;

    // Attach unchanged compute services in the same project (partial/monorepo visibility!)
    const projectCompute = bucket.projectId
      ? (computeServicesByProject.get(bucket.projectId) ?? [])
      : [];
    const unchangedStates: ReleaseServiceState[] = [];
    for (const svc of projectCompute) {
      if (deployedServiceIds.has(svc.id)) continue;
      // Find the latest deployment of this service strictly at or before this group's timestamp
      const prior = (depsByService.get(svc.id) ?? []).find(
        (d) => d.startedAt.getTime() <= startedAt.getTime() + 5 * 60_000,
      );
      if (!prior) continue;
      unchangedStates.push({
        serviceId: svc.id,
        serviceName: svc.name,
        serviceKind: svc.kind as ReleaseServiceState["serviceKind"],
        provider: prior.provider as ProviderId,
        status: prior.status as DeploymentStatus,
        role: "unchanged",
        deploymentId: prior.id,
        commitSha: prior.commitSha,
        shortSha: normalizeShortSha(prior.commitSha),
        durationMs: null,
        url: prior.url,
        startedAt: prior.startedAt.toISOString(),
        finishedAt: prior.finishedAt ? prior.finishedAt.toISOString() : null,
      });
    }

    const totalComputeCount = projectCompute.length || deployedStates.length;
    const deployedCount = deployedStates.length;
    const isPartial =
      deployedCount > 0 && totalComputeCount > 1 && deployedCount < totalComputeCount;

    const statusSources =
      deployedStates.length > 0
        ? deployedStates.map((s) => s.status)
        : githubRows.map((r) => r.status as DeploymentStatus);
    const status = rollupStatus(statusSources);
    const failedCount = deployedStates.filter((s) => s.status === "error").length;
    const buildingCount = deployedStates.filter(
      (s) => s.status === "building" || s.status === "queued",
    ).length;

    const totalDurationMs =
      deployedStates.length > 0
        ? deployedStates.reduce((max, s) => Math.max(max, s.durationMs ?? 0), 0) || null
        : finishedAt
          ? Math.max(0, finishedAt.getTime() - minStartMs)
          : null;

    const representative =
      hostingRows.find((r) => r.commitMessage) ??
      githubRows.find((r) => r.commitMessage) ??
      bucket.rows[0]!;
    const environment =
      hostingRows.find((r) => r.environment === "production")?.environment ??
      representative.environment;
    const branch =
      githubRows.find((r) => r.branch)?.branch ??
      hostingRows.find((r) => r.branch)?.branch ??
      null;
    const commitMessage =
      githubRows.find((r) => r.commitMessage?.trim())?.commitMessage?.trim() ??
      hostingRows.find((r) => r.commitMessage?.trim())?.commitMessage?.trim() ??
      null;

    const scope = classifyScope(deployedStates, hasGithubEvent, Boolean(bucket.shortSha));

    groups.push({
      groupKey: bucket.groupKey,
      commitSha: bucket.commitSha,
      shortSha: bucket.shortSha,
      commitMessage,
      branch,
      environment,
      projectId: bucket.projectId,
      projectName: bucket.projectId ? (projectNameById.get(bucket.projectId) ?? null) : null,
      scope,
      status,
      isPartial,
      deployedCount,
      totalComputeCount,
      failedCount,
      buildingCount,
      totalDurationMs,
      hasGithubEvent,
      githubUrl,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt ? finishedAt.toISOString() : null,
      services: [...deployedStates, ...unchangedStates],
    });
  }

  // Sort release groups newest first
  groups.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));

  // Annotate latest commit per (projectId, branch) and determine honest status for
  // GitHub-only commits so old/superseded commits never say "Awaiting host / checking..." forever.
  const newestGroupKeyByScope = new Map<string, string>();
  const nowMs = Date.now();
  const AWAITING_WINDOW_MS = 30 * 60_000;
  for (const g of groups) {
    const scopeKey = `${g.projectId ?? "org"}:${g.branch ?? g.environment}`;
    const isLatest = !newestGroupKeyByScope.has(scopeKey);
    if (isLatest) newestGroupKeyByScope.set(scopeKey, g.groupKey);
    g.isLatestCommit = isLatest;

    if (g.scope === "repo_only" && g.hasGithubEvent) {
      const ageMs = nowMs - Date.parse(g.startedAt);
      if (!isLatest) {
        g.unmatchedReason = "superseded";
      } else if (ageMs <= AWAITING_WINDOW_MS) {
        g.unmatchedReason = "awaiting";
      } else {
        g.unmatchedReason = "no_host_build";
      }
    } else {
      g.unmatchedReason = null;
    }
  }

  // Apply non-status filters before computing countsByStatus
  const searchLower = opts.search?.trim().toLowerCase() ?? "";
  const baseFiltered = groups.filter((g) => {
    if (opts.scope && opts.scope !== "all" && g.scope !== opts.scope) return false;
    if (opts.environment && opts.environment !== "all" && g.environment !== opts.environment) {
      return false;
    }
    if (
      opts.provider &&
      opts.provider !== "all" &&
      !g.services.some((s) => s.role === "deployed" && s.provider === opts.provider)
    ) {
      return false;
    }
    if (searchLower) {
      const hay = [
        g.commitSha ?? "",
        g.commitMessage ?? "",
        g.branch ?? "",
        g.projectName ?? "",
        g.scope,
        ...g.services.map((s) => `${s.serviceName} ${s.provider} ${s.shortSha ?? ""}`),
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  });

  const countsByStatus = { all: baseFiltered.length, ready: 0, building: 0, error: 0 };
  for (const g of baseFiltered) {
    if (g.status === "ready") countsByStatus.ready += 1;
    else if (g.status === "building" || g.status === "queued") countsByStatus.building += 1;
    else if (g.status === "error") countsByStatus.error += 1;
  }

  const statusFilter = opts.status?.trim() ?? "all";
  const finalFiltered =
    statusFilter === "ready"
      ? baseFiltered.filter((g) => g.status === "ready")
      : statusFilter === "building"
        ? baseFiltered.filter((g) => g.status === "building" || g.status === "queued")
        : statusFilter === "error"
          ? baseFiltered.filter((g) => g.status === "error")
          : baseFiltered;

  const page = Math.max(1, Math.floor(opts.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(opts.pageSize ?? 20)));
  const total = finalFiltered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const items = finalFiltered.slice((page - 1) * pageSize, page * pageSize);

  return {
    items,
    activeVersions,
    page,
    pageSize,
    total,
    totalPages,
    countsByStatus,
  };
}

export interface ParsedGithubWebhookRelease {
  repoFullName: string;
  commitSha: string;
  commitMessage: string | null;
  branch: string | null;
  environment: string;
  externalDeploymentId: string;
  status: DeploymentStatus;
  url: string | null;
  startedAt: Date;
}

/**
 * Extracts commit + repo correlation info directly from GitHub webhook payloads
 * (`push`, `deployment`, `deployment_status`, `workflow_run`).
 */
export function parseGithubWebhookRelease(
  eventType: string,
  payload: unknown,
): ParsedGithubWebhookRelease | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  const repoObj = p.repository as Record<string, unknown> | undefined;
  const repoFullName = normalizeRepo(repoObj?.full_name);
  if (!repoFullName) return null;

  const now = new Date();

  if (eventType === "push") {
    const head = p.head_commit as Record<string, unknown> | undefined;
    const sha = typeof head?.id === "string" ? head.id : typeof p.after === "string" ? p.after : null;
    if (!sha || /^0+$/.test(sha)) return null;
    const ref = typeof p.ref === "string" ? p.ref : "";
    const branch = ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : null;
    const defaultBranch = typeof repoObj?.default_branch === "string" ? repoObj.default_branch : "main";
    const environment = !branch || branch === defaultBranch ? "production" : "preview";
    return {
      repoFullName,
      commitSha: sha,
      commitMessage: typeof head?.message === "string" ? head.message.split("\n")[0] ?? null : null,
      branch,
      environment,
      externalDeploymentId: `gh-push:${sha.slice(0, 12)}`,
      status: "queued",
      url: typeof head?.url === "string" ? head.url : null,
      startedAt: typeof head?.timestamp === "string" ? new Date(head.timestamp) : now,
    };
  }

  if (eventType === "deployment" || eventType === "deployment_status") {
    const dep = p.deployment as Record<string, unknown> | undefined;
    const depStatus = p.deployment_status as Record<string, unknown> | undefined;
    const sha = typeof dep?.sha === "string" ? dep.sha : null;
    if (!sha) return null;
    const stateRaw = typeof depStatus?.state === "string" ? depStatus.state.toLowerCase() : "queued";
    const status: DeploymentStatus =
      stateRaw === "success"
        ? "ready"
        : stateRaw === "error" || stateRaw === "failure"
          ? "error"
          : stateRaw === "in_progress"
            ? "building"
            : stateRaw === "inactive"
              ? "canceled"
              : "queued";
    const envRaw = typeof dep?.environment === "string" ? dep.environment.toLowerCase() : "production";
    const environment = envRaw.includes("stag")
      ? "staging"
      : envRaw.includes("prev")
        ? "preview"
        : "production";
    const depId = dep?.id != null ? `gh-dep-${String(dep.id)}` : `gh-dep-${sha.slice(0, 12)}`;
    return {
      repoFullName,
      commitSha: sha,
      commitMessage: typeof dep?.description === "string" ? dep.description : null,
      branch: typeof dep?.ref === "string" ? dep.ref : null,
      environment,
      externalDeploymentId: depId,
      status,
      url:
        (typeof depStatus?.environment_url === "string" && depStatus.environment_url) ||
        (typeof depStatus?.log_url === "string" && depStatus.log_url) ||
        null,
      startedAt: typeof dep?.created_at === "string" ? new Date(dep.created_at) : now,
    };
  }

  if (eventType === "workflow_run") {
    const run = p.workflow_run as Record<string, unknown> | undefined;
    const sha = typeof run?.head_sha === "string" ? run.head_sha : null;
    if (!sha) return null;
    const headCommit = run?.head_commit as Record<string, unknown> | undefined;
    const conclusion = typeof run?.conclusion === "string" ? run.conclusion.toLowerCase() : "";
    const runStatus = typeof run?.status === "string" ? run.status.toLowerCase() : "";
    const status: DeploymentStatus =
      conclusion === "success"
        ? "ready"
        : conclusion === "failure" || conclusion === "timed_out"
          ? "error"
          : conclusion === "cancelled"
            ? "canceled"
            : runStatus === "in_progress"
              ? "building"
              : "queued";
    return {
      repoFullName,
      commitSha: sha,
      commitMessage:
        typeof headCommit?.message === "string"
          ? headCommit.message.split("\n")[0] ?? null
          : typeof run?.display_title === "string"
            ? run.display_title
            : null,
      branch: typeof run?.head_branch === "string" ? run.head_branch : null,
      environment: "production",
      externalDeploymentId: run?.id != null ? `gh-run:${String(run.id)}` : `gh-run:${sha.slice(0, 12)}`,
      status,
      url: typeof run?.html_url === "string" ? run.html_url : null,
      startedAt: typeof run?.created_at === "string" ? new Date(run.created_at) : now,
    };
  }

  return null;
}

export interface ParsedVercelWebhookDeployment {
  eventType: string;
  teamId: string | null;
  userId: string | null;
  projectId: string | null;
  externalDeploymentId: string;
  projectName: string | null;
  commitSha: string | null;
  commitMessage: string | null;
  branch: string | null;
  environment: string;
  status: DeploymentStatus;
  url: string | null;
  startedAt: Date;
  finishedAt: Date | null;
}

/**
 * Extracts deployment state updates from Vercel integration/project webhooks
 * (`deployment.created`, `deployment.building`, `deployment.ready`,
 * `deployment.succeeded`, `deployment.promoted`, `deployment.error`,
 * `deployment.canceled`).
 */
export function parseVercelWebhookDeployment(
  payload: unknown,
): ParsedVercelWebhookDeployment | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  const eventType = typeof root.type === "string" ? root.type.trim().toLowerCase() : "";
  if (!eventType.startsWith("deployment.")) return null;

  let status: DeploymentStatus | null = null;
  switch (eventType) {
    case "deployment.created":
    case "deployment.building":
      status = "building";
      break;
    case "deployment.ready":
    case "deployment.succeeded":
    case "deployment.promoted":
      status = "ready";
      break;
    case "deployment.error":
      status = "error";
      break;
    case "deployment.canceled":
    case "deployment.cancelled":
      status = "canceled";
      break;
    default:
      return null;
  }

  const inner =
    root.payload && typeof root.payload === "object"
      ? (root.payload as Record<string, unknown>)
      : root;
  const dep =
    inner.deployment && typeof inner.deployment === "object"
      ? (inner.deployment as Record<string, unknown>)
      : inner;
  const team =
    inner.team && typeof inner.team === "object"
      ? (inner.team as Record<string, unknown>)
      : null;
  const user =
    inner.user && typeof inner.user === "object"
      ? (inner.user as Record<string, unknown>)
      : null;
  const project =
    inner.project && typeof inner.project === "object"
      ? (inner.project as Record<string, unknown>)
      : null;
  const meta =
    dep.meta && typeof dep.meta === "object"
      ? (dep.meta as Record<string, unknown>)
      : inner.meta && typeof inner.meta === "object"
        ? (inner.meta as Record<string, unknown>)
        : {};

  const deploymentId =
    (typeof dep.id === "string" && dep.id) ||
    (typeof dep.uid === "string" && dep.uid) ||
    (typeof inner.deploymentId === "string" && inner.deploymentId) ||
    "";
  if (!deploymentId) return null;

  const teamId =
    (typeof team?.id === "string" && team.id) ||
    (typeof inner.teamId === "string" && inner.teamId) ||
    (typeof root.teamId === "string" && root.teamId) ||
    null;
  const userId =
    (typeof user?.id === "string" && user.id) ||
    (typeof inner.userId === "string" && inner.userId) ||
    null;
  const projectId =
    (typeof project?.id === "string" && project.id) ||
    (typeof inner.projectId === "string" && inner.projectId) ||
    (typeof dep.projectId === "string" && dep.projectId) ||
    null;

  const rawTarget =
    (typeof inner.target === "string" && inner.target) ||
    (typeof dep.target === "string" && dep.target) ||
    null;
  const environment =
    rawTarget && rawTarget.toLowerCase() === "production" ? "production" : "preview";

  const rawUrl =
    (typeof dep.url === "string" && dep.url) ||
    (typeof inner.url === "string" && inner.url) ||
    null;
  const url = rawUrl
    ? rawUrl.startsWith("http")
      ? rawUrl
      : `https://${rawUrl}`
    : null;

  const createdRaw =
    typeof dep.createdAt === "number"
      ? dep.createdAt
      : typeof root.createdAt === "number"
        ? root.createdAt
        : Date.now();
  const startedAt = new Date(createdRaw);
  const isTerminal = status === "ready" || status === "error" || status === "canceled";
  const finishedAt = isTerminal
    ? new Date(typeof root.createdAt === "number" ? root.createdAt : Date.now())
    : null;

  const commitSha =
    (typeof meta.githubCommitSha === "string" && meta.githubCommitSha) ||
    (typeof meta.gitlabCommitSha === "string" && meta.gitlabCommitSha) ||
    (typeof meta.bitbucketCommitSha === "string" && meta.bitbucketCommitSha) ||
    null;
  const commitMessage =
    (typeof meta.githubCommitMessage === "string" && meta.githubCommitMessage.split("\n")[0]) ||
    (typeof meta.gitlabCommitMessage === "string" && meta.gitlabCommitMessage.split("\n")[0]) ||
    null;
  const branch =
    (typeof meta.githubCommitRef === "string" && meta.githubCommitRef) ||
    (typeof meta.gitlabCommitRef === "string" && meta.gitlabCommitRef) ||
    (typeof meta.bitbucketCommitRef === "string" && meta.bitbucketCommitRef) ||
    null;

  return {
    eventType,
    teamId,
    userId,
    projectId,
    externalDeploymentId: deploymentId,
    projectName:
      (typeof dep.name === "string" && dep.name) ||
      (typeof inner.name === "string" && inner.name) ||
      null,
    commitSha,
    commitMessage,
    branch,
    environment,
    status,
    url,
    startedAt,
    finishedAt,
  };
}

/**
 * Given a GitHub commit push/deployment webhook, checks ONLY the hosting/compute services
 * linked to the matching Stepfield projects to correlate which services actually deployed
 * that exact commit SHA — avoiding unnecessary full-org syncs while accurately capturing
 * partial monorepo deploys (frontend-only, backend-only, both, or fullstack).
 */
export async function correlateCommitAcrossProjectServices(
  api: ApiServices,
  organizationId: string,
  opts: { projectIds: string[]; commitSha: string },
): Promise<{ checkedServices: number; matchedDeployments: number; stillInFlight: boolean }> {
  const shortSha = normalizeShortSha(opts.commitSha);
  if (!shortSha || opts.projectIds.length === 0) {
    return { checkedServices: 0, matchedDeployments: 0, stillInFlight: false };
  }

  // Find all hosting/compute services linked to these projects
  const linkRows = await api.db
    .select({
      projectId: projectServices.projectId,
      serviceId: projectServices.serviceId,
    })
    .from(projectServices)
    .where(
      and(
        eq(projectServices.organizationId, organizationId),
        inArray(projectServices.projectId, opts.projectIds),
      ),
    );

  const serviceIds = Array.from(new Set(linkRows.map((l) => l.serviceId)));
  if (serviceIds.length === 0) {
    return { checkedServices: 0, matchedDeployments: 0, stillInFlight: false };
  }

  const svcRows = await api.db
    .select()
    .from(services)
    .where(and(eq(services.organizationId, organizationId), inArray(services.id, serviceIds)));

  const computeServices = svcRows.filter(
    (s) =>
      s.provider !== "github" &&
      !JOB_RUN_PROVIDERS.has(s.provider) &&
      COMPUTE_KINDS.has(s.kind) &&
      Boolean(s.providerConnectionId),
  );
  if (computeServices.length === 0) {
    return { checkedServices: 0, matchedDeployments: 0, stillInFlight: false };
  }

  const connIds = Array.from(
    new Set(computeServices.map((s) => s.providerConnectionId!).filter(Boolean)),
  );
  const connRows = await api.db
    .select()
    .from(providerConnections)
    .where(
      and(
        eq(providerConnections.organizationId, organizationId),
        inArray(providerConnections.id, connIds),
      ),
    );
  const connById = new Map(connRows.map((c) => [c.id, c]));

  const projectIdsByService = new Map<string, string[]>();
  for (const link of linkRows) {
    const list = projectIdsByService.get(link.serviceId) ?? [];
    list.push(link.projectId);
    projectIdsByService.set(link.serviceId, list);
  }

  let matchedDeployments = 0;
  let stillInFlight = false;

  for (const svc of computeServices) {
    const conn = svc.providerConnectionId ? connById.get(svc.providerConnectionId) : undefined;
    if (!conn) continue;
    const connector = getConnector(svc.provider as ProviderId);
    if (!connector) continue;

    try {
      const creds = await getFreshCredentials(api, conn);
      const recent: SyncedDeployment[] = await connector.listDeployments(creds, {
        resourceId: svc.externalId,
        limit: 10,
      });

      const targetProjectId =
        svc.projectId ?? projectIdsByService.get(svc.id)?.[0] ?? opts.projectIds[0]!;

      for (const dep of recent) {
        const depShort = normalizeShortSha(dep.commitSha);
        if (!depShort || depShort !== shortSha) continue;

        await upsertScopedDeployment(api, {
          organizationId,
          projectId: targetProjectId,
          serviceId: svc.id,
          provider: svc.provider as ProviderId,
          origin: "provider_sync",
          dep,
        });
        matchedDeployments++;
        if (dep.status === "building" || dep.status === "queued") {
          stillInFlight = true;
        }
      }
    } catch {
      // Non-fatal: keep other services correlating cleanly.
    }
  }

  if (matchedDeployments > 0) {
    if (!stillInFlight) {
      for (const pid of opts.projectIds) {
        await reconcileSyntheticPushAnchors(
          api,
          organizationId,
          pid,
          opts.commitSha,
        ).catch(() => undefined);
      }
    }
    api.events.publish(
      makeStreamEvent(organizationId, "deployment.updated", {
        commitSha: opts.commitSha,
        matchedDeployments,
      }),
    );
  }

  return { checkedServices: computeServices.length, matchedDeployments, stillInFlight };
}

/** Finds all active projects attached to a normalized GitHub `owner/repo`. */
export async function findProjectsForRepo(
  api: ApiServices,
  organizationId: string,
  repoFullName: string,
): Promise<Array<{ id: string; name: string }>> {
  const target = normalizeRepo(repoFullName);
  if (!target) return [];

  const rows = await api.db
    .select({
      id: projects.id,
      name: projects.name,
      repoFullName: projects.repoFullName,
      repositories: projects.repositories,
    })
    .from(projects)
    .where(and(eq(projects.organizationId, organizationId), eq(projects.status, "active")));

  const matched: Array<{ id: string; name: string }> = [];
  for (const p of rows) {
    const repoList =
      Array.isArray(p.repositories) && p.repositories.length > 0
        ? p.repositories.map((r) => r.repoFullName)
        : p.repoFullName
          ? [p.repoFullName]
          : [];
    if (repoList.some((r) => normalizeRepo(r) === target)) {
      matched.push({ id: p.id, name: p.name });
    }
  }
  return matched;
}
