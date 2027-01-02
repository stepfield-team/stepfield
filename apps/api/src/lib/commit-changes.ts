import { getGitHubCommitChanges, type GitHubCommitChanges } from "@stepfield/connectors";
import { redactObject } from "@stepfield/crypto";
import {
  deployments,
  projects,
  providerConnections,
  services,
} from "@stepfield/db/schema";
import { and, desc, eq, sql } from "@stepfield/db/operators";
import type { ApiServices } from "../context";
import { getFreshCredentials } from "./credentials";
import { listProjectServices } from "./project-services";

export type FetchOrgCommitChangesResult =
  | { found: true; commit: GitHubCommitChanges }
  | { found: false; reason: string };

function normalizeRepoName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/^\/+|\/+$/g, "");
  return cleaned.includes("/") ? cleaned : null;
}

/**
 * Resolves candidate GitHub repositories for a commit SHA within an organization
 * (scoped to `projectId` if provided) and performs a strictly read-only commit
 * file/PR lookup using the org's active GitHub connection. Every returned field
 * is deeply redacted before leaving this helper.
 */
export async function fetchOrgCommitChanges(
  api: ApiServices,
  organizationId: string,
  opts: {
    commitSha: string;
    projectId?: string | null;
    repo?: string | null;
  },
): Promise<FetchOrgCommitChangesResult> {
  const cleanSha = opts.commitSha.trim();
  if (!/^[0-9a-f]{6,40}$/i.test(cleanSha)) {
    return {
      found: false,
      reason: "Invalid commitSha format. Provide a 6-to-40 character hexadecimal commit SHA.",
    };
  }

  const ghConnections = await api.db
    .select()
    .from(providerConnections)
    .where(
      and(
        eq(providerConnections.organizationId, organizationId),
        eq(providerConnections.provider, "github"),
        eq(providerConnections.status, "active"),
      ),
    )
    .orderBy(desc(providerConnections.updatedAt))
    .limit(4);

  if (ghConnections.length === 0) {
    return {
      found: false,
      reason: "No active read-only GitHub connection found for this workspace.",
    };
  }

  const candidateRepos = new Set<string>();
  const explicitRepo = normalizeRepoName(opts.repo);
  if (explicitRepo) candidateRepos.add(explicitRepo);

  // 1. Check matching deployments for commitSha prefix to pinpoint repo/project
  const matchedDeps = await api.db
    .select({
      projectId: deployments.projectId,
      metadata: deployments.metadata,
      commitSha: deployments.commitSha,
    })
    .from(deployments)
    .where(
      and(
        eq(deployments.organizationId, organizationId),
        sql`lower(${deployments.commitSha}) LIKE ${`${cleanSha.toLowerCase()}%`}`,
      ),
    )
    .orderBy(desc(deployments.startedAt))
    .limit(10);

  let resolvedSha = cleanSha;
  const projectIdsToInspect = new Set<string>();
  if (opts.projectId) projectIdsToInspect.add(opts.projectId);

  for (const dep of matchedDeps) {
    if (dep.commitSha && dep.commitSha.length > resolvedSha.length) {
      resolvedSha = dep.commitSha;
    }
    if (dep.projectId) projectIdsToInspect.add(dep.projectId);
    const metaRepo = normalizeRepoName(dep.metadata?.repo ?? dep.metadata?.repository);
    if (metaRepo) candidateRepos.add(metaRepo);
  }

  // 2. Inspect project repo bindings
  for (const pid of projectIdsToInspect) {
    const [proj] = await api.db
      .select({
        repoFullName: projects.repoFullName,
        repositories: projects.repositories,
      })
      .from(projects)
      .where(and(eq(projects.organizationId, organizationId), eq(projects.id, pid)))
      .limit(1);
    if (proj) {
      const primary = normalizeRepoName(proj.repoFullName);
      if (primary) candidateRepos.add(primary);
      for (const r of proj.repositories ?? []) {
        const extra = normalizeRepoName(r.repoFullName);
        if (extra) candidateRepos.add(extra);
      }
    }

    const projSvcs = await listProjectServices(api.db, organizationId, pid);
    for (const svc of projSvcs) {
      if (svc.provider === "github") {
        const repoFromSvc = normalizeRepoName(svc.externalId);
        if (repoFromSvc) candidateRepos.add(repoFromSvc);
      }
      const metaRepo = normalizeRepoName(svc.metadata?.repo ?? svc.metadata?.repoFullName);
      if (metaRepo) candidateRepos.add(metaRepo);
    }
  }

  // 3. Fallback: workspace GitHub repo services if none found yet
  if (candidateRepos.size === 0) {
    const ghSvcs = await api.db
      .select({ externalId: services.externalId })
      .from(services)
      .where(
        and(
          eq(services.organizationId, organizationId),
          eq(services.provider, "github"),
        ),
      )
      .orderBy(desc(services.lastSeenAt))
      .limit(8);
    for (const svc of ghSvcs) {
      const repoName = normalizeRepoName(svc.externalId);
      if (repoName) candidateRepos.add(repoName);
    }
  }

  if (candidateRepos.size === 0) {
    return {
      found: false,
      reason: "Could not resolve a GitHub repository for this commit. Pass `repo` (owner/name) explicitly.",
    };
  }

  for (const conn of ghConnections) {
    let creds;
    try {
      creds = await getFreshCredentials(api, conn);
    } catch {
      continue;
    }

    for (const repoFullName of Array.from(candidateRepos).slice(0, 6)) {
      try {
        const commit = await getGitHubCommitChanges(creds, repoFullName, resolvedSha);
        if (commit) {
          return {
            found: true,
            commit: redactObject(commit) as GitHubCommitChanges,
          };
        }
      } catch {
        // Try next candidate repo/connection
      }
    }
  }

  return {
    found: false,
    reason: `Commit ${cleanSha.slice(0, 12)} was not found in candidate repositories (${Array.from(candidateRepos).slice(0, 4).join(", ")}).`,
  };
}
