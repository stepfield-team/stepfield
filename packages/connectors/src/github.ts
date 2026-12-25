import { createHmac, timingSafeEqual } from "node:crypto";
import type {
  ConnectorCredentials,
  ConnectorDryRunResult,
  ConnectorExecuteResult,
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
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  return {
    provider: "github",
    fetchImpl,
    capabilities: {
      canProvision: false,
      canDeploy: false,
      canSyncEnv: false,
      canRollback: false,
      canFetchAnalytics: false,
      canFetchSpend: false,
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
        status: "healthy",
        metadata: {
          repoId: repo.id,
          defaultBranch: repo.default_branch,
          private: repo.private,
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

      const res = await fetchImpl(
        `${GITHUB_API}/repos/${repoName}/deployments?per_page=${limit}`,
        { headers: ghHeaders(creds.token) },
      );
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
      for (const dep of rawDeploys.slice(0, limit)) {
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

      return results;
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

    async dryRun(
      _creds: ConnectorCredentials,
      action: string,
      payload: Record<string, unknown>,
    ): Promise<ConnectorDryRunResult> {
      return {
        ok: true,
        action,
        summary: `Dry-run validated for GitHub action "${action}".`,
        diff: payload,
        warnings: ["GitHub source mutations require human review and PR merge."],
      };
    },

    async execute(
      _creds: ConnectorCredentials,
      action: string,
      _payload: Record<string, unknown>,
    ): Promise<ConnectorExecuteResult> {
      return {
        ok: false,
        summary: `Direct mutation "${action}" on GitHub is not enabled automatically; open a revert PR after approval.`,
      };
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

export interface GitHubStackDetection {
  repoFullName: string;
  defaultBranch: string;
  detectedProviders: Array<{ providerId: string; label: string; reason: string }>;
  signals: string[];
}

export async function listGitHubRepos(
  creds: ConnectorCredentials,
  fetchImpl: typeof fetch = fetch,
): Promise<GitHubRepoSummary[]> {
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

/**
 * Fast zero-clone stack detection using GitHub's shallow tree + root package.json.
 */
export async function detectGitHubRepoStack(
  creds: ConnectorCredentials,
  owner: string,
  repo: string,
  branch = "main",
  fetchImpl: typeof fetch = fetch,
): Promise<GitHubStackDetection> {
  const repoFullName = `${owner}/${repo}`;
  const treeRes = await fetchImpl(
    `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=0`,
    { headers: ghHeaders(creds.token) },
  );

  const fileNames = new Set<string>();
  if (treeRes.ok) {
    const data = (await treeRes.json()) as {
      tree?: Array<{ path?: string }>;
    };
    for (const entry of data.tree ?? []) {
      if (entry.path) fileNames.add(entry.path.toLowerCase());
    }
  }

  const detected = new Map<string, { providerId: string; label: string; reason: string }>();
  const signals: string[] = [];
  const add = (providerId: string, label: string, reason: string) => {
    if (!detected.has(providerId)) {
      detected.set(providerId, { providerId, label, reason });
    }
    if (!signals.includes(reason)) signals.push(reason);
  };

  if (fileNames.has("vercel.json")) add("vercel", "Vercel", "vercel.json");
  if (fileNames.has("render.yaml") || fileNames.has("render.yml")) {
    add("render", "Render", "render.yaml");
  }
  if (fileNames.has("railway.json") || fileNames.has("railway.toml")) {
    add("railway", "Railway", "railway config");
  }
  if (fileNames.has("fly.toml")) add("fly", "Fly.io", "fly.toml");
  if (fileNames.has("netlify.toml")) add("netlify", "Netlify", "netlify.toml");
  if (fileNames.has("supabase")) add("supabase", "Supabase", "supabase/");
  if (fileNames.has("wrangler.toml") || fileNames.has("wrangler.jsonc")) {
    add("cloudflare_dns", "Cloudflare DNS", "wrangler config");
  }

  if (fileNames.has("package.json")) {
    const pkgRes = await fetchImpl(
      `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/package.json?ref=${encodeURIComponent(branch)}`,
      { headers: ghHeaders(creds.token) },
    );
    if (pkgRes.ok) {
      const payload = (await pkgRes.json()) as { content?: string; encoding?: string };
      if (payload.content && payload.encoding === "base64") {
        try {
          const decoded = Buffer.from(payload.content, "base64").toString("utf8");
          const pkg = JSON.parse(decoded) as {
            dependencies?: Record<string, string>;
            devDependencies?: Record<string, string>;
          };
          const deps = new Set([
            ...Object.keys(pkg.dependencies ?? {}),
            ...Object.keys(pkg.devDependencies ?? {}),
          ]);
          if (deps.has("next") || deps.has("@vercel/analytics")) {
            add("vercel", "Vercel", deps.has("@vercel/analytics") ? "@vercel/analytics" : "next");
          }
          if (deps.has("@supabase/supabase-js")) add("supabase", "Supabase", "@supabase/supabase-js");
          if (deps.has("@neondatabase/serverless")) add("neon", "Neon", "@neondatabase/serverless");
          if (deps.has("@upstash/redis")) add("upstash", "Upstash", "@upstash/redis");
          if (deps.has("inngest")) add("inngest", "Inngest", "inngest");
          if (deps.has("@trigger.dev/sdk")) add("trigger_dev", "Trigger.dev", "@trigger.dev/sdk");
          if (
            deps.has("@sentry/nextjs") ||
            deps.has("@sentry/node") ||
            deps.has("@sentry/react")
          ) {
            add("sentry", "Sentry", "@sentry/*");
          }
          if (deps.has("posthog-js") || deps.has("posthog-node")) {
            add("posthog", "PostHog", "posthog");
          }
          if (deps.has("resend")) add("resend", "Resend", "resend");
        } catch {
          // Ignore malformed package.json during hint detection
        }
      }
    }
  }

  return {
    repoFullName,
    defaultBranch: branch,
    detectedProviders: Array.from(detected.values()),
    signals,
  };
}
