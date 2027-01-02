import { createHmac, timingSafeEqual } from "node:crypto";
import { withDefaultTimeout } from "./http";
import type {
  ConnectorCredentials,
  ConnectorLogEntry,
  ConnectorVerifyResult,
  ProviderConnector,
  SyncedDeployment,
  SyncedService,
} from "./types";

const GITHUB_API = "https://api.github.com";

function ghHeaders(token: string): Record<string, string> {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "stepfield-control-plane/1.0",
  };
}

function isInstallationToken(creds: ConnectorCredentials): boolean {
  return creds.authMethod === "github_app" || creds.token.startsWith("ghs_");
}

function mapGitHubDeploymentState(
  state: string | undefined,
): SyncedDeployment["status"] {
  switch ((state ?? "").toLowerCase()) {
    case "success":
      return "ready";
    case "failure":
    case "error":
      return "error";
    case "in_progress":
    case "pending":
      return "building";
    case "inactive":
      return "canceled";
    default:
      return "queued";
  }
}

export function createGitHubConnector(
  rawFetchImpl: typeof fetch = fetch,
): ProviderConnector {
  const fetchImpl = withDefaultTimeout(rawFetchImpl);
  return {
    provider: "github",
    fetchImpl,
    capabilities: {
      canFetchAnalytics: false,
      canFetchSpend: false,
      canTailLogs: true,
    },

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      if (isInstallationToken(creds)) {
        const res = await fetchImpl(`${GITHUB_API}/installation/repositories?per_page=1`, {
          headers: ghHeaders(creds.token),
        });
        if (!res.ok) {
          return { ok: false, message: `GitHub App installation API returned ${res.status}` };
        }
        const data = (await res.json()) as {
          total_count?: number;
          repositories?: Array<{ owner?: { login?: string } }>;
        };
        const owner = data.repositories?.[0]?.owner?.login;
        return {
          ok: true,
          externalAccountId: creds.installationId
            ? `gh:install:${creds.installationId}`
            : undefined,
          accountLabel: owner
            ? `${owner} (${data.total_count ?? 0} repos)`
            : `GitHub App (${data.total_count ?? 0} repos)`,
        };
      }

      const res = await fetchImpl(`${GITHUB_API}/user`, {
        headers: ghHeaders(creds.token),
      });
      if (!res.ok) {
        return { ok: false, message: `GitHub API returned ${res.status}` };
      }
      const data = (await res.json()) as { id?: number; login?: string };
      return {
        ok: true,
        externalAccountId: data.id ? `gh:acct:${data.id}` : undefined,
        accountLabel: data.login,
      };
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      type GhRepoRow = {
        id: number;
        full_name: string;
        html_url: string;
        default_branch: string;
        private: boolean;
        archived?: boolean;
        disabled?: boolean;
        pushed_at: string | null;
      };
      let repos: GhRepoRow[];
      if (isInstallationToken(creds)) {
        const res = await fetchImpl(`${GITHUB_API}/installation/repositories?per_page=30`, {
          headers: ghHeaders(creds.token),
        });
        if (!res.ok) {
          throw new Error(`GitHub listResources failed (${res.status})`);
        }
        const payload = (await res.json()) as { repositories?: GhRepoRow[] };
        repos = payload.repositories ?? [];
      } else {
        const res = await fetchImpl(`${GITHUB_API}/user/repos?per_page=30&sort=pushed`, {
          headers: ghHeaders(creds.token),
        });
        if (!res.ok) {
          throw new Error(`GitHub listResources failed (${res.status})`);
        }
        repos = (await res.json()) as GhRepoRow[];
      }

      return repos.map((repo) => ({
        externalId: repo.full_name,
        name: repo.full_name,
        kind: "repo",
        url: repo.html_url,
        region: null,
        status: repo.disabled ? "down" : repo.archived ? "degraded" : "healthy",
        metadata: {
          repoId: repo.id,
          defaultBranch: repo.default_branch,
          private: repo.private,
          archived: Boolean(repo.archived),
          disabled: Boolean(repo.disabled),
          healthCode: repo.disabled ? "disabled" : repo.archived ? "paused" : null,
          healthReason: repo.disabled
            ? "GitHub repository disabled"
            : repo.archived
              ? "GitHub repository archived"
              : null,
          pushedAt: repo.pushed_at,
        },
      }));
    },

    async listDeployments(
      creds: ConnectorCredentials,
      options,
    ): Promise<SyncedDeployment[]> {
      const limit = Math.min(options?.limit ?? 15, 50);
      const repoName = options?.resourceId?.trim();
      // Strictly require an explicit project repo; never fall back to an arbitrary account repo.
      if (!repoName || !repoName.includes("/")) {
        return [];
      }

      const [res, runsRes] = await Promise.all([
        fetchImpl(
          `${GITHUB_API}/repos/${repoName}/deployments?per_page=${limit}`,
          { headers: ghHeaders(creds.token) },
        ),
        fetchImpl(
          `${GITHUB_API}/repos/${repoName}/actions/runs?per_page=${Math.min(limit, 10)}`,
          { headers: ghHeaders(creds.token) },
        ).catch(() => null),
      ]);
      if (!res.ok) {
        if (res.status === 404 || res.status === 403) return [];
        throw new Error(`GitHub listDeployments failed (${res.status})`);
      }

      const rawDeploys = (await res.json()) as Array<{
        id: number;
        sha: string;
        ref: string;
        environment?: string;
        description?: string | null;
        created_at?: string;
        updated_at?: string;
        creator?: { login?: string };
      }>;

      const results: SyncedDeployment[] = [];
      const seenShortShas = new Set<string>();
      for (const dep of rawDeploys.slice(0, limit)) {
        if (dep.sha && dep.sha.length >= 7) {
          seenShortShas.add(dep.sha.slice(0, 7).toLowerCase());
        }
        let status: SyncedDeployment["status"] = "queued";
        let targetUrl: string | null = null;
        let finishedAt: Date | null = null;
        try {
          const stRes = await fetchImpl(
            `${GITHUB_API}/repos/${repoName}/deployments/${dep.id}/statuses?per_page=1`,
            { headers: ghHeaders(creds.token) },
          );
          if (stRes.ok) {
            const statuses = (await stRes.json()) as Array<{
              state?: string;
              environment_url?: string | null;
              log_url?: string | null;
              updated_at?: string;
            }>;
            const latest = statuses[0];
            if (latest) {
              status = mapGitHubDeploymentState(latest.state);
              targetUrl = latest.environment_url ?? latest.log_url ?? null;
              if (status === "ready" || status === "error" || status === "canceled") {
                finishedAt = latest.updated_at ? new Date(latest.updated_at) : null;
              }
            }
          }
        } catch {
          // Keep default queued status if status lookup fails
        }

        const startedAt = dep.created_at ? new Date(dep.created_at) : new Date();
        const env = (dep.environment ?? "production").toLowerCase();
        results.push({
          externalDeploymentId: `gh-dep-${dep.id}`,
          serviceExternalId: repoName,
          commitSha: dep.sha ?? null,
          commitMessage: dep.description || `Deploy ${dep.ref} to ${dep.environment ?? "production"}`,
          branch: dep.ref ?? null,
          environment: env,
          status,
          url: targetUrl,
          preview: env !== "production" && env !== "prod",
          startedAt,
          finishedAt,
          metadata: {
            repo: repoName,
            creator: dep.creator?.login ?? null,
            githubDeploymentId: dep.id,
          },
        });
      }

      // Supplement with recent Actions workflow runs whose commit SHA has no GitHub Deployment
      // object yet (surfaces latest pushes and active queued/in_progress CI builds immediately).
      if (runsRes?.ok) {
        try {
          const rawRunsPayload = (await runsRes.json()) as
            | {
                workflow_runs?: Array<{
                  id: number;
                  name?: string;
                  display_title?: string;
                  head_sha?: string;
                  head_branch?: string;
                  head_commit?: { message?: string };
                  status?: string;
                  conclusion?: string | null;
                  html_url?: string;
                  created_at?: string;
                  updated_at?: string;
                }>;
              }
            | Array<unknown>;
          const workflowRuns = Array.isArray(rawRunsPayload)
            ? []
            : (rawRunsPayload.workflow_runs ?? []);
          const runSeenShas = new Set<string>();
          for (const run of workflowRuns) {
            const sha = run.head_sha?.trim();
            if (!sha || sha.length < 7) continue;
            const short = sha.slice(0, 7).toLowerCase();
            if (seenShortShas.has(short) || runSeenShas.has(short)) continue;
            runSeenShas.add(short);

            const runStatus = (run.status ?? "").toLowerCase();
            const conclusion = (run.conclusion ?? "").toLowerCase();
            const mappedStatus: SyncedDeployment["status"] =
              conclusion === "success"
                ? "ready"
                : conclusion === "failure" || conclusion === "timed_out"
                  ? "error"
                  : conclusion === "cancelled"
                    ? "canceled"
                    : runStatus === "in_progress"
                      ? "building"
                      : "queued";
            const branch = run.head_branch ?? null;
            const isMain = !branch || branch === "main" || branch === "master";
            const startedAt = run.created_at ? new Date(run.created_at) : new Date();
            const isTerminal =
              mappedStatus === "ready" ||
              mappedStatus === "error" ||
              mappedStatus === "canceled";
            const finishedAt =
              isTerminal && run.updated_at ? new Date(run.updated_at) : null;
            const firstLine =
              run.head_commit?.message?.split("\n")[0]?.trim() ||
              run.display_title?.trim() ||
              run.name?.trim() ||
              `Workflow run ${run.id}`;

            results.push({
              externalDeploymentId: `gh-run:${run.id}`,
              serviceExternalId: repoName,
              commitSha: sha,
              commitMessage: firstLine,
              branch,
              environment: isMain ? "production" : "preview",
              status: mappedStatus,
              url: run.html_url ?? null,
              preview: !isMain,
              startedAt,
              finishedAt,
              metadata: {
                repo: repoName,
                workflowName: run.name ?? null,
                githubRunId: run.id,
                source: "actions_run",
              },
            });
          }
        } catch {
          // Ignore malformed workflow_runs payload
        }
      }

      results.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
      return results.slice(0, limit);
    },

    async tailLogs(
      creds: ConnectorCredentials,
      options,
    ): Promise<ConnectorLogEntry[]> {
      const limit = Math.min(options?.limit ?? 10, 30);
      const repoId = options?.resourceId?.trim();
      if (!repoId || !repoId.includes("/")) return [];

      const res = await fetchImpl(
        `${GITHUB_API}/repos/${repoId}/actions/runs?per_page=${limit}`,
        { headers: ghHeaders(creds.token) },
      );
      if (!res.ok) return [];

      const data = (await res.json()) as {
        workflow_runs?: Array<{
          id: number;
          name: string;
          conclusion: string | null;
          status: string;
          head_sha: string;
          created_at: string;
        }>;
      };

      return (data.workflow_runs ?? []).map((run) => ({
        id: `gh-run-${run.id}`,
        timestamp: run.created_at,
        level:
          run.conclusion === "failure"
            ? "error"
            : run.conclusion === "cancelled"
              ? "warn"
              : "info",
        serviceName: repoId,
        deploymentId: run.head_sha.slice(0, 12),
        message: `Workflow "${run.name}" ${run.status}${run.conclusion ? ` (${run.conclusion})` : ""} @ ${run.head_sha.slice(0, 7)}`,
      }));
    },

    verifyWebhook(rawBody: string, signatureHeader: string | undefined, secret: string): boolean {
      if (!signatureHeader?.startsWith("sha256=")) return false;
      const expected = `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
      const a = Buffer.from(signatureHeader);
      const b = Buffer.from(expected);
      return a.length === b.length && timingSafeEqual(a, b);
    },
  };
}

export interface GitHubRepoSummary {
  id: number;
  fullName: string;
  owner: string;
  name: string;
  defaultBranch: string;
  isPrivate: boolean;
  htmlUrl: string;
  description: string | null;
  pushedAt: string | null;
}

export async function listGitHubRepos(
  creds: ConnectorCredentials,
  rawFetchImpl: typeof fetch = fetch,
): Promise<GitHubRepoSummary[]> {
  const fetchImpl = withDefaultTimeout(rawFetchImpl);
  type GhRepoListItem = {
    id: number;
    full_name: string;
    name: string;
    owner?: { login?: string };
    default_branch?: string;
    private?: boolean;
    html_url: string;
    description?: string | null;
    pushed_at?: string | null;
  };
  let repos: GhRepoListItem[];
  if (isInstallationToken(creds)) {
    const res = await fetchImpl(`${GITHUB_API}/installation/repositories?per_page=60`, {
      headers: ghHeaders(creds.token),
    });
    if (!res.ok) {
      throw new Error(`GitHub repo list failed (${res.status})`);
    }
    const data = (await res.json()) as { repositories?: GhRepoListItem[] };
    repos = data.repositories ?? [];
  } else {
    const res = await fetchImpl(`${GITHUB_API}/user/repos?per_page=60&sort=pushed`, {
      headers: ghHeaders(creds.token),
    });
    if (!res.ok) {
      throw new Error(`GitHub repo list failed (${res.status})`);
    }
    repos = (await res.json()) as GhRepoListItem[];
  }

  return repos.map((repo) => ({
    id: repo.id,
    fullName: repo.full_name,
    owner: repo.owner?.login ?? repo.full_name.split("/")[0] ?? "",
    name: repo.name,
    defaultBranch: repo.default_branch ?? "main",
    isPrivate: Boolean(repo.private),
    htmlUrl: repo.html_url,
    description: repo.description ?? null,
    pushedAt: repo.pushed_at ?? null,
  }));
}

export interface GitHubCommitFileChange {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  changes: number;
  previousFilename: string | null;
  patchPreview: string | null;
  patchRedacted: boolean;
}

export interface GitHubCommitPullRequest {
  number: number;
  title: string;
  state: string;
  htmlUrl: string;
  mergedAt: string | null;
}

export interface GitHubCommitChanges {
  repo: string;
  sha: string;
  shortSha: string;
  message: string;
  authorName: string | null;
  authorLogin: string | null;
  committedAt: string | null;
  htmlUrl: string | null;
  stats: {
    total: number;
    additions: number;
    deletions: number;
  };
  pullRequests: GitHubCommitPullRequest[];
  files: GitHubCommitFileChange[];
  totalFileCount: number;
  truncatedFiles: boolean;
}

const SENSITIVE_FILE_RE =
  /(^|\/)(\.env($|\.)|.*secret.*|.*credential.*|.*private[_-]?key.*|id_rsa|id_ed25519)|\.(pem|key|p12|pfx|jks|keystore|kdbx)$/i;

/**
 * Strictly read-only commit inspection via GitHub REST API.
 * Never returns patch text for environment/key/secret files and bounds
 * per-file previews so AI/MCP payloads stay compact and safe.
 */
export async function getGitHubCommitChanges(
  creds: ConnectorCredentials,
  repoFullName: string,
  commitSha: string,
  rawFetchImpl: typeof fetch = fetch,
): Promise<GitHubCommitChanges | null> {
  const fetchImpl = withDefaultTimeout(rawFetchImpl);
  const cleanRepo = repoFullName.trim().replace(/^\/+|\/+$/g, "");
  const cleanSha = commitSha.trim();
  if (!cleanRepo.includes("/") || !/^[0-9a-f]{6,40}$/i.test(cleanSha)) {
    return null;
  }

  const [owner, repo] = cleanRepo.split("/", 2);
  if (!owner || !repo) return null;
  const base = `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(cleanSha)}`;

  const [commitRes, pullsRes] = await Promise.all([
    fetchImpl(base, { headers: ghHeaders(creds.token) }),
    fetchImpl(`${base}/pulls?per_page=5`, { headers: ghHeaders(creds.token) }).catch(() => null),
  ]);

  if (!commitRes.ok) {
    if (commitRes.status === 404 || commitRes.status === 422 || commitRes.status === 403) {
      return null;
    }
    throw new Error(`GitHub commit lookup failed (${commitRes.status})`);
  }

  const payload = (await commitRes.json()) as {
    sha?: string;
    html_url?: string;
    commit?: {
      message?: string;
      author?: { name?: string; date?: string };
      committer?: { name?: string; date?: string };
    };
    author?: { login?: string } | null;
    stats?: { total?: number; additions?: number; deletions?: number };
    files?: Array<{
      filename?: string;
      status?: string;
      additions?: number;
      deletions?: number;
      changes?: number;
      previous_filename?: string;
      patch?: string;
    }>;
  };

  let pullRequests: GitHubCommitPullRequest[] = [];
  if (pullsRes?.ok) {
    try {
      const rawPrs = (await pullsRes.json()) as Array<{
        number?: number;
        title?: string;
        state?: string;
        html_url?: string;
        merged_at?: string | null;
      }>;
      if (Array.isArray(rawPrs)) {
        pullRequests = rawPrs
          .filter((pr) => typeof pr.number === "number" && typeof pr.title === "string")
          .slice(0, 5)
          .map((pr) => ({
            number: pr.number!,
            title: pr.title!.slice(0, 160),
            state: pr.state ?? "closed",
            htmlUrl: pr.html_url ?? "",
            mergedAt: pr.merged_at ?? null,
          }));
      }
    } catch {
      // Best-effort PR lookup; ignore parse errors
    }
  }

  const allFiles = Array.isArray(payload.files) ? payload.files : [];
  const MAX_FILES = 40;
  const files: GitHubCommitFileChange[] = allFiles.slice(0, MAX_FILES).map((file) => {
    const filename = file.filename ?? "";
    const sensitive = SENSITIVE_FILE_RE.test(filename);
    const rawPatch = !sensitive && typeof file.patch === "string" ? file.patch : null;
    return {
      filename,
      status: file.status ?? "modified",
      additions: file.additions ?? 0,
      deletions: file.deletions ?? 0,
      changes: file.changes ?? (file.additions ?? 0) + (file.deletions ?? 0),
      previousFilename: file.previous_filename ?? null,
      patchPreview: rawPatch ? rawPatch.slice(0, 500) : null,
      patchRedacted: sensitive,
    };
  });

  const fullSha = payload.sha ?? cleanSha;
  return {
    repo: `${owner}/${repo}`,
    sha: fullSha,
    shortSha: fullSha.slice(0, 7),
    message: (payload.commit?.message ?? "").slice(0, 600),
    authorName: payload.commit?.author?.name ?? payload.commit?.committer?.name ?? null,
    authorLogin: payload.author?.login ?? null,
    committedAt: payload.commit?.author?.date ?? payload.commit?.committer?.date ?? null,
    htmlUrl: payload.html_url ?? null,
    stats: {
      total: payload.stats?.total ?? 0,
      additions: payload.stats?.additions ?? 0,
      deletions: payload.stats?.deletions ?? 0,
    },
    pullRequests,
    files,
    totalFileCount: allFiles.length,
    truncatedFiles: allFiles.length > MAX_FILES,
  };
}
