import { createHmac, timingSafeEqual } from "node:crypto";
import {
  detectFrameworkFromArchive,
  fetchGitHubRepoArchive,
  type ExtractedArchiveFile,
} from "./github-archive";
import type {
  ConnectorCredentials,
  ConnectorDryRunResult,
  ConnectorEnvVar,
  ConnectorExecuteResult,
  ConnectorLogEntry,
  ConnectorVerifyResult,
  DeployServiceResult,
  ProviderConnector,
  SyncedDeployment,
  SyncedService,
} from "./types";

const VERCEL_API = "https://api.vercel.com";

function appendTeamId(path: string, teamId?: string): string {
  if (!teamId) return path;
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}teamId=${encodeURIComponent(teamId)}`;
}

async function parseVercelApiError(
  res: Response,
  fallbackPrefix: string,
  repoFullName?: string | null,
): Promise<{ code?: string; message: string; isLoginConnection: boolean }> {
  const rawText = await res.text().catch(() => "");
  let parsed: {
    error?: { code?: string; message?: string; link?: string };
  } | null = null;
  try {
    parsed = JSON.parse(rawText) as {
      error?: { code?: string; message?: string; link?: string };
    };
  } catch {
    parsed = null;
  }

  const code = parsed?.error?.code;
  const rawMessage = parsed?.error?.message?.trim() ?? "";
  const isLoginConnection =
    /login connection/i.test(rawMessage) ||
    /login-connections/i.test(parsed?.error?.link ?? "");

  if (isLoginConnection) {
    const targetRepo = repoFullName ? ` ${repoFullName}` : " this GitHub repository";
    return {
      code,
      isLoginConnection: true,
      message: `Link your GitHub account once in Vercel Account Settings → Login Connections (https://vercel.com/account/login-connections) before deploying${targetRepo}.`,
    };
  }

  if (rawMessage) {
    return {
      code,
      isLoginConnection: false,
      message: `${fallbackPrefix}: ${rawMessage}`,
    };
  }

  const trimmed = rawText.trim().slice(0, 180);
  return {
    code,
    isLoginConnection: false,
    message: trimmed
      ? `${fallbackPrefix} (${res.status}): ${trimmed}`
      : `${fallbackPrefix} (${res.status}).`,
  };
}

function mapVercelState(
  state: string | undefined,
): SyncedDeployment["status"] {
  switch ((state ?? "").toUpperCase()) {
    case "READY":
      return "ready";
    case "ERROR":
      return "error";
    case "BUILDING":
    case "INITIALIZING":
      return "building";
    case "CANCELED":
      return "canceled";
    default:
      return "queued";
  }
}

async function uploadFilesToVercel(
  fetchImpl: typeof fetch,
  creds: ConnectorCredentials,
  files: readonly ExtractedArchiveFile[],
): Promise<void> {
  const endpoint = `${VERCEL_API}${appendTeamId("/v2/files", creds.teamId)}`;
  const concurrency = 8;
  let nextIdx = 0;

  async function uploadOne(file: ExtractedArchiveFile): Promise<void> {
    const body = new Uint8Array(
      file.data.buffer,
      file.data.byteOffset,
      file.data.byteLength,
    );
    const attempt = () =>
      fetchImpl(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${creds.token}`,
          "Content-Type": "application/octet-stream",
          "Content-Length": String(file.size),
          "x-vercel-digest": file.sha1,
        },
        body,
      });

    let res = await attempt();
    if (!res.ok && (res.status === 429 || res.status >= 500)) {
      await new Promise((r) => setTimeout(r, 300));
      res = await attempt();
    }
    if (!res.ok) {
      const err = await parseVercelApiError(
        res,
        `Vercel file upload failed for ${file.path}`,
      );
      throw new Error(err.message);
    }
  }

  async function worker(): Promise<void> {
    while (nextIdx < files.length) {
      const current = files[nextIdx++];
      if (!current) break;
      await uploadOne(current);
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, files.length) },
    () => worker(),
  );
  await Promise.all(workers);
}

async function deployVercelFromGitHubArchive(
  fetchImpl: typeof fetch,
  creds: ConnectorCredentials,
  args: {
    projectId: string;
    slugName: string;
    name: string;
    repoFullName: string;
    branch: string;
    githubToken: string;
    environment?: string;
    framework?: string | null;
    rootDirectory?: string | null;
    installCommand?: string | null;
    buildCommand?: string | null;
    outputDirectory?: string | null;
  },
): Promise<DeployServiceResult> {
  let archive;
  try {
    archive = await fetchGitHubRepoArchive({
      repoFullName: args.repoFullName,
      ref: args.branch,
      token: args.githubToken,
      fetchImpl,
    });
  } catch (err) {
    return {
      ok: false,
      summary:
        err instanceof Error
          ? err.message
          : `Could not fetch ${args.repoFullName} from GitHub.`,
    };
  }

  try {
    await uploadFilesToVercel(fetchImpl, creds, archive.files);
  } catch (err) {
    return {
      ok: false,
      summary:
        err instanceof Error ? err.message : "Failed to upload repository files to Vercel.",
    };
  }

  const detectedFramework =
    args.framework?.trim() ||
    detectFrameworkFromArchive(archive.files, args.rootDirectory) ||
    null;

  const explicitProjectSettings: Record<string, unknown> = {};
  if (detectedFramework) explicitProjectSettings.framework = detectedFramework;
  if (args.rootDirectory?.trim() && args.rootDirectory.trim() !== ".") {
    explicitProjectSettings.rootDirectory = args.rootDirectory.trim();
  }
  if (args.installCommand?.trim()) {
    explicitProjectSettings.installCommand = args.installCommand.trim();
  }
  if (args.buildCommand?.trim()) {
    explicitProjectSettings.buildCommand = args.buildCommand.trim();
  }
  if (args.outputDirectory?.trim()) {
    explicitProjectSettings.outputDirectory = args.outputDirectory.trim();
  }

  const buildUploadPayload = (forceNullFramework: boolean): Record<string, unknown> => {
    const projectSettings = forceNullFramework
      ? { framework: detectedFramework, ...explicitProjectSettings }
      : Object.keys(explicitProjectSettings).length > 0
        ? explicitProjectSettings
        : undefined;

    return {
      name: args.slugName,
      project: args.projectId,
      target: args.environment === "preview" ? undefined : "production",
      files: archive.files.map((f) => ({
        file: f.path,
        sha: f.sha1,
        size: f.size,
      })),
      ...(projectSettings ? { projectSettings } : {}),
      ...(archive.commit
        ? {
            gitMetadata: {
              remoteUrl: `https://github.com/${args.repoFullName}`,
              commitRef: args.branch,
              commitSha: archive.commit.sha,
              commitMessage: archive.commit.message,
              ...(archive.commit.authorName
                ? { commitAuthorName: archive.commit.authorName }
                : {}),
              dirty: false,
            },
          }
        : {}),
    };
  };

  const deployEndpoint = `${VERCEL_API}${appendTeamId("/v13/deployments?skipAutoDetectionConfirmation=1", creds.teamId)}`;
  const sendDeploy = (forceNullFramework: boolean) =>
    fetchImpl(deployEndpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${creds.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(buildUploadPayload(forceNullFramework)),
    });

  let res = await sendDeploy(false);
  if (!res.ok && res.status === 400) {
    const firstErr = await parseVercelApiError(
      res,
      "Vercel source-upload deploy failed",
      args.repoFullName,
    );
    if (firstErr.code === "missing_project_settings") {
      res = await sendDeploy(true);
    } else {
      return { ok: false, summary: firstErr.message };
    }
  }

  if (!res.ok) {
    const err = await parseVercelApiError(
      res,
      "Vercel source-upload deploy failed",
      args.repoFullName,
    );
    return { ok: false, summary: err.message };
  }

  const dep = (await res.json()) as {
    id?: string;
    uid?: string;
    url?: string;
    readyState?: string;
    status?: string;
  };
  const depId = dep.id ?? dep.uid;
  const liveUrl = dep.url ? `https://${dep.url}` : null;
  return {
    ok: true,
    externalDeploymentId: depId,
    status: mapVercelState(dep.readyState ?? dep.status ?? "BUILDING"),
    url: liveUrl,
    commitSha: archive.commit?.sha ?? null,
    summary: `Uploaded ${archive.files.length} files from ${args.repoFullName} and triggered Vercel deployment ${depId ?? args.name}.`,
    metadata: {
      url: liveUrl,
      deployMode: "source_upload",
    },
  };
}

export function createVercelConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  return {
    provider: "vercel",
    fetchImpl,
    capabilities: {
      canProvision: true,
      canDeploy: true,
      canSyncEnv: true,
      canReadEnv: true,
      canDestroy: true,
      canRollback: true,
      canFetchAnalytics: false,
      canFetchSpend: false,
    },

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      const headers = { Authorization: `Bearer ${creds.token}` };
      const describeError = async (res: Response): Promise<string> => {
        const body = (await res.json().catch(() => null)) as {
          error?: { code?: string; message?: string };
        } | null;
        const code = body?.error?.code;
        const msg = body?.error?.message;
        if (code || msg) {
          return `Vercel API returned ${res.status}${code ? ` (${code})` : ""}${msg ? `: ${msg}` : ""}`;
        }
        return `Vercel API returned ${res.status}`;
      };

      const resolveTeamName = async (teamId: string): Promise<string | null> => {
        try {
          const teamRes = await fetchImpl(
            `${VERCEL_API}/v2/teams/${encodeURIComponent(teamId)}`,
            { headers },
          );
          if (teamRes.ok) {
            const team = (await teamRes.json()) as {
              id?: string;
              name?: string;
              slug?: string;
            };
            const label = team.name?.trim() || team.slug?.trim();
            if (label && !label.startsWith("team_")) return label;
          }
        } catch {
          // Fall through to team list lookup.
        }
        try {
          const listRes = await fetchImpl(`${VERCEL_API}/v2/teams?limit=50`, { headers });
          if (listRes.ok) {
            const listData = (await listRes.json()) as {
              teams?: Array<{ id?: string; name?: string; slug?: string }>;
            };
            const match = (listData.teams ?? []).find((t) => t.id === teamId);
            const label = match?.name?.trim() || match?.slug?.trim();
            if (label && !label.startsWith("team_")) return label;
          }
        } catch {
          // Fall through to project/user fallback.
        }
        return null;
      };

      // Team-scoped tokens & Vercel Integration OAuth tokens frequently return 404
      // on GET /v2/user because they are bound to a team/installation rather than a user.
      if (creds.teamId) {
        const teamName = await resolveTeamName(creds.teamId);
        if (teamName) {
          return {
            ok: true,
            externalAccountId: creds.teamId,
            accountLabel: teamName,
          };
        }

        const projRes = await fetchImpl(
          `${VERCEL_API}${appendTeamId("/v9/projects?limit=1", creds.teamId)}`,
          { headers },
        );
        if (projRes.ok) {
          const projData = (await projRes.json().catch(() => null)) as {
            projects?: Array<{ name?: string; link?: { org?: string } }>;
          } | null;
          const first = projData?.projects?.[0];
          const inferredLabel = first?.link?.org?.trim() || "Team workspace";
          return {
            ok: true,
            externalAccountId: creds.teamId,
            accountLabel: inferredLabel,
          };
        }

        if (creds.installationId) {
          const cfgRes = await fetchImpl(
            `${VERCEL_API}${appendTeamId(`/v1/integrations/configuration/${encodeURIComponent(creds.installationId)}`, creds.teamId)}`,
            { headers },
          );
          if (cfgRes.ok) {
            const cfg = (await cfgRes.json().catch(() => null)) as {
              slug?: string;
            } | null;
            return {
              ok: true,
              externalAccountId: creds.teamId,
              accountLabel: cfg?.slug?.trim() || "Team workspace",
            };
          }
        }

        return { ok: false, message: await describeError(projRes) };
      }

      // Personal account OAuth or PAT: try /v2/user first, then fall back to /v9/projects
      // and installation config for project- or integration-scoped tokens that return 403/404.
      const userRes = await fetchImpl(`${VERCEL_API}/v2/user`, { headers });
      if (userRes.ok) {
        const data = (await userRes.json()) as {
          user?: { id?: string; name?: string; username?: string; email?: string };
        };
        return {
          ok: true,
          externalAccountId: data.user?.id,
          accountLabel: data.user?.name ?? data.user?.username ?? data.user?.email,
        };
      }

      if (userRes.status === 403 || userRes.status === 404) {
        const projRes = await fetchImpl(`${VERCEL_API}/v9/projects?limit=1`, { headers });
        if (projRes.ok) {
          const projData = (await projRes.json()) as {
            projects?: Array<{ accountId?: string; name?: string; link?: { org?: string } }>;
          };
          const first = projData.projects?.[0];
          const teamName =
            first?.accountId && first.accountId.startsWith("team_")
              ? await resolveTeamName(first.accountId)
              : null;
          return {
            ok: true,
            externalAccountId: first?.accountId ?? creds.installationId ?? undefined,
            accountLabel: teamName ?? first?.link?.org ?? first?.name ?? "Personal workspace",
          };
        }

        if (creds.installationId) {
          const cfgRes = await fetchImpl(
            `${VERCEL_API}/v1/integrations/configuration/${encodeURIComponent(creds.installationId)}`,
            { headers },
          );
          if (cfgRes.ok) {
            const cfg = (await cfgRes.json()) as {
              teamId?: string | null;
              userId?: string;
              slug?: string;
            };
            const teamName = cfg.teamId ? await resolveTeamName(cfg.teamId) : null;
            return {
              ok: true,
              externalAccountId: cfg.teamId ?? cfg.userId ?? creds.installationId,
              accountLabel: teamName ?? cfg.slug ?? (cfg.teamId ? "Team workspace" : "Personal workspace"),
            };
          }
        }
      }

      return { ok: false, message: await describeError(userRes) };
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      const res = await fetchImpl(
        `${VERCEL_API}${appendTeamId("/v9/projects?limit=50", creds.teamId)}`,
        { headers: { Authorization: `Bearer ${creds.token}` } },
      );
      if (!res.ok) {
        throw new Error(`Vercel listResources failed (${res.status})`);
      }
      const data = (await res.json()) as {
        projects?: Array<{
          id: string;
          name: string;
          framework?: string | null;
          targets?: { production?: { url?: string; readyState?: string } };
          link?: { org?: string; repo?: string };
        }>;
      };

      return (data.projects ?? []).map((p) => {
        const prodState = p.targets?.production?.readyState;
        return {
          externalId: p.id,
          name: p.name,
          kind: "frontend",
          url: p.targets?.production?.url
            ? `https://${p.targets.production.url}`
            : null,
          region: "global-edge",
          status:
            prodState === "READY"
              ? "healthy"
              : prodState === "ERROR"
                ? "down"
                : "unknown",
          metadata: {
            framework: p.framework ?? null,
            repo:
              p.link?.org && p.link?.repo
                ? `${p.link.org}/${p.link.repo}`
                : null,
          },
        };
      });
    },

    async listDeployments(
      creds: ConnectorCredentials,
      options,
    ): Promise<SyncedDeployment[]> {
      const limit = Math.min(options?.limit ?? 20, 100);
      let path = `/v6/deployments?limit=${limit}`;
      if (options?.resourceId) {
        path += `&projectId=${encodeURIComponent(options.resourceId)}`;
      }
      const res = await fetchImpl(
        `${VERCEL_API}${appendTeamId(path, creds.teamId)}`,
        { headers: { Authorization: `Bearer ${creds.token}` } },
      );
      if (!res.ok) {
        throw new Error(`Vercel listDeployments failed (${res.status})`);
      }
      const data = (await res.json()) as {
        deployments?: Array<{
          uid: string;
          name: string;
          projectId?: string;
          url?: string;
          state?: string;
          target?: string | null;
          created?: number;
          ready?: number;
          meta?: {
            githubCommitSha?: string;
            githubCommitMessage?: string;
            githubCommitRef?: string;
          };
        }>;
      };

      return (data.deployments ?? []).map((d) => ({
        externalDeploymentId: d.uid,
        serviceExternalId: d.projectId ?? d.name,
        commitSha: d.meta?.githubCommitSha ?? null,
        commitMessage: d.meta?.githubCommitMessage ?? null,
        branch: d.meta?.githubCommitRef ?? null,
        environment: d.target === "production" ? "production" : "preview",
        status: mapVercelState(d.state),
        url: d.url ? `https://${d.url}` : null,
        preview: d.target !== "production",
        startedAt: new Date(d.created ?? Date.now()),
        finishedAt: d.ready ? new Date(d.ready) : null,
        metadata: { projectName: d.name },
      }));
    },

    async tailLogs(
      creds: ConnectorCredentials,
      options,
    ): Promise<ConnectorLogEntry[]> {
      const deploymentId = options?.deploymentId;
      if (!deploymentId) return [];

      const res = await fetchImpl(
        `${VERCEL_API}${appendTeamId(`/v3/deployments/${encodeURIComponent(deploymentId)}/events`, creds.teamId)}`,
        { headers: { Authorization: `Bearer ${creds.token}` } },
      );
      if (!res.ok) return [];

      const events = (await res.json()) as Array<{
        id?: string;
        type?: string;
        created?: number;
        text?: string;
        payload?: { text?: string };
      }>;
      const limit = options?.limit ?? 100;
      return events.slice(-limit).map((ev, idx) => ({
        id: ev.id ?? `vercel-ev-${idx}`,
        timestamp: new Date(ev.created ?? Date.now()).toISOString(),
        level:
          ev.type === "stderr" || ev.type === "error"
            ? "error"
            : ev.type === "warning"
              ? "warn"
              : "info",
        serviceName: "vercel",
        deploymentId,
        message: ev.text ?? ev.payload?.text ?? "",
      }));
    },

    async getDeploymentStatus(creds, options) {
      try {
        if (options.deploymentId && !options.deploymentId.startsWith("sf-")) {
          const res = await fetchImpl(
            `${VERCEL_API}${appendTeamId(`/v13/deployments/${encodeURIComponent(options.deploymentId)}`, creds.teamId)}`,
            { headers: { Authorization: `Bearer ${creds.token}` } },
          );
          if (res.ok) {
            const dep = (await res.json()) as {
              id?: string;
              uid?: string;
              readyState?: string;
              status?: string;
              url?: string;
            };
            const id = dep.id ?? dep.uid;
            if (id) {
              return {
                deploymentId: id,
                status: mapVercelState(dep.readyState ?? dep.status),
                url: dep.url ? `https://${dep.url}` : null,
                rawStatus: dep.readyState ?? dep.status ?? null,
              };
            }
          }
        }
        if (options.resourceId && !options.resourceId.startsWith("draft:")) {
          const res = await fetchImpl(
            `${VERCEL_API}${appendTeamId(`/v6/deployments?projectId=${encodeURIComponent(options.resourceId)}&limit=1`, creds.teamId)}`,
            { headers: { Authorization: `Bearer ${creds.token}` } },
          );
          if (res.ok) {
            const data = (await res.json()) as {
              deployments?: Array<{
                uid?: string;
                id?: string;
                readyState?: string;
                state?: string;
                url?: string;
              }>;
            };
            const dep = data.deployments?.[0];
            const id = dep?.uid ?? dep?.id;
            if (dep && id) {
              return {
                deploymentId: id,
                status: mapVercelState(dep.readyState ?? dep.state),
                url: dep.url ? `https://${dep.url}` : null,
                rawStatus: dep.readyState ?? dep.state ?? null,
              };
            }
          }
        }
        return null;
      } catch {
        return null;
      }
    },

    async dryRun(
      creds: ConnectorCredentials,
      action: string,
      payload: Record<string, unknown>,
    ): Promise<ConnectorDryRunResult> {
      if (action === "deployment:rollback") {
        const targetDeploymentId = String(payload.targetDeploymentId ?? "");
        const projectId = String(payload.projectId ?? "");
        if (!targetDeploymentId || !projectId) {
          return {
            ok: false,
            action,
            summary: "Missing projectId or targetDeploymentId for rollback dry-run.",
            diff: payload,
            warnings: ["Specify both projectId and targetDeploymentId."],
          };
        }

        const res = await fetchImpl(
          `${VERCEL_API}${appendTeamId(`/v13/deployments/${encodeURIComponent(targetDeploymentId)}`, creds.teamId)}`,
          { headers: { Authorization: `Bearer ${creds.token}` } },
        );
        if (!res.ok) {
          return {
            ok: false,
            action,
            summary: `Rollback target ${targetDeploymentId} not found (${res.status}).`,
            diff: payload,
            warnings: ["Confirm deployment exists and token has read access."],
          };
        }
        const dep = (await res.json()) as { readyState?: string; url?: string };
        const ready = dep.readyState === "READY";
        return {
          ok: ready,
          action,
          summary: ready
            ? `Rollback target ${targetDeploymentId} is READY (${dep.url ?? "no url"}).`
            : `Rollback target ${targetDeploymentId} is in state ${dep.readyState ?? "UNKNOWN"}.`,
          diff: { projectId, targetDeploymentId, readyState: dep.readyState, url: dep.url },
          warnings: ready ? [] : ["Only READY deployments can be rolled back."],
        };
      }

      return {
        ok: true,
        action,
        summary: `Dry-run queued for Vercel action "${action}".`,
        diff: payload,
        warnings: ["Human approval required before modifying Vercel production state."],
      };
    },

    async execute(
      creds: ConnectorCredentials,
      action: string,
      payload: Record<string, unknown>,
    ): Promise<ConnectorExecuteResult> {
      if (action === "deployment:rollback") {
        const projectId = String(payload.projectId ?? "");
        const targetDeploymentId = String(payload.targetDeploymentId ?? "");
        const res = await fetchImpl(
          `${VERCEL_API}${appendTeamId(`/v10/projects/${encodeURIComponent(projectId)}/rollback/${encodeURIComponent(targetDeploymentId)}`, creds.teamId)}`,
          {
            method: "POST",
            headers: { Authorization: `Bearer ${creds.token}` },
          },
        );
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          return {
            ok: false,
            summary: `Vercel rollback failed (${res.status}): ${text.slice(0, 200)}`,
          };
        }
        return {
          ok: true,
          summary: `Rolled back Vercel project ${projectId} to ${targetDeploymentId}.`,
          externalActionId: targetDeploymentId,
        };
      }

      return {
        ok: false,
        summary: `Unsupported Vercel execution action: ${action}`,
      };
    },

    async syncEnvVars(creds, externalId, vars) {
      const entries = Object.entries(vars);
      if (entries.length === 0) return { ok: true, syncedCount: 0 };
      const body = entries.map(([key, value]) => ({
        key,
        value,
        type: "encrypted",
        target: ["production", "preview"],
      }));
      const res = await fetchImpl(
        `${VERCEL_API}${appendTeamId(`/v10/projects/${encodeURIComponent(externalId)}/env?upsert=true`, creds.teamId)}`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${creds.token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        },
      );
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return {
          ok: false,
          syncedCount: 0,
          message: `Vercel env sync failed (${res.status}): ${text.slice(0, 180)}`,
        };
      }
      return { ok: true, syncedCount: entries.length };
    },

    async listEnvVars(creds, externalId) {
      if (!externalId || externalId.startsWith("draft:")) {
        return { ok: true, items: [] };
      }
      const res = await fetchImpl(
        `${VERCEL_API}${appendTeamId(`/v10/projects/${encodeURIComponent(externalId)}/env`, creds.teamId)}`,
        { headers: { Authorization: `Bearer ${creds.token}` } },
      );
      if (!res.ok) {
        const err = await parseVercelApiError(res, "Vercel env lookup failed");
        return { ok: false, items: [], message: err.message };
      }
      const data = (await res.json().catch(() => ({}))) as {
        envs?: Array<{
          id?: string;
          key?: string;
          value?: string;
          type?: string;
          target?: string[];
          decrypted?: boolean;
        }>;
      };
      const rawEnvs = (data.envs ?? []).filter(
        (e): e is { id?: string; key: string; value?: string; type?: string; target?: string[]; decrypted?: boolean } =>
          Boolean(e?.key),
      );

      // Deduplicate by key, preferring production target when multiple targets exist
      const byKey = new Map<
        string,
        { id?: string; key: string; value?: string; type?: string; target?: string[]; decrypted?: boolean }
      >();
      for (const env of rawEnvs) {
        const existing = byKey.get(env.key);
        const hasProd = Array.isArray(env.target) && env.target.includes("production");
        if (!existing || (hasProd && !(existing.target ?? []).includes("production"))) {
          byKey.set(env.key, env);
        }
      }

      const deduped = Array.from(byKey.values());
      const items: ConnectorEnvVar[] = [];

      // Bounded parallel decryption for encrypted Vercel env vars via GET /v1/projects/:id/env/:envId
      const concurrency = 6;
      let cursor = 0;
      const results = new Array<ConnectorEnvVar>(deduped.length);

      async function hydrateOne(idx: number) {
        const env = deduped[idx]!;
        const isSecret = env.type !== "plain";
        let resolvedValue: string | null =
          env.type === "plain" || env.decrypted === true ? (env.value ?? "") : null;

        if (resolvedValue === null && env.id) {
          try {
            const decRes = await fetchImpl(
              `${VERCEL_API}${appendTeamId(`/v1/projects/${encodeURIComponent(externalId)}/env/${encodeURIComponent(env.id)}`, creds.teamId)}`,
              { headers: { Authorization: `Bearer ${creds.token}` } },
            );
            if (decRes.ok) {
              const dec = (await decRes.json().catch(() => null)) as {
                value?: string;
              } | null;
              if (typeof dec?.value === "string") {
                resolvedValue = dec.value;
              }
            }
          } catch {
            // Keep null value when token cannot decrypt individual secret
          }
        }

        results[idx] = {
          key: env.key,
          value: resolvedValue,
          isSecret,
          externalEnvId: env.id ?? null,
          targets: Array.isArray(env.target) ? env.target : undefined,
        };
      }

      async function worker() {
        while (cursor < deduped.length) {
          const idx = cursor++;
          await hydrateOne(idx);
        }
      }

      await Promise.all(
        Array.from({ length: Math.min(concurrency, deduped.length) }, () => worker()),
      );
      items.push(...results);
      items.sort((a, b) => a.key.localeCompare(b.key));
      return { ok: true, items };
    },

    async deleteEnvVar(creds, externalId, key) {
      if (!externalId || externalId.startsWith("draft:")) {
        return { ok: true };
      }
      const listRes = await fetchImpl(
        `${VERCEL_API}${appendTeamId(`/v10/projects/${encodeURIComponent(externalId)}/env`, creds.teamId)}`,
        { headers: { Authorization: `Bearer ${creds.token}` } },
      );
      if (!listRes.ok) {
        const err = await parseVercelApiError(listRes, "Vercel env lookup failed");
        return { ok: false, message: err.message };
      }
      const data = (await listRes.json().catch(() => ({}))) as {
        envs?: Array<{ id?: string; key?: string }>;
      };
      const matches = (data.envs ?? []).filter((e) => e.key === key && e.id);
      for (const m of matches) {
        const delRes = await fetchImpl(
          `${VERCEL_API}${appendTeamId(`/v9/projects/${encodeURIComponent(externalId)}/env/${encodeURIComponent(m.id!)}`, creds.teamId)}`,
          {
            method: "DELETE",
            headers: { Authorization: `Bearer ${creds.token}` },
          },
        );
        if (!delRes.ok && delRes.status !== 404) {
          const err = await parseVercelApiError(delRes, `Failed to delete Vercel env ${key}`);
          return { ok: false, message: err.message };
        }
      }
      return { ok: true };
    },

    async destroy(creds, externalId) {
      if (!externalId || externalId.startsWith("draft:")) {
        return { ok: true, summary: "Removed draft Vercel project." };
      }
      const res = await fetchImpl(
        `${VERCEL_API}${appendTeamId(`/v9/projects/${encodeURIComponent(externalId)}`, creds.teamId)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${creds.token}` },
        },
      );
      if (!res.ok && res.status !== 404) {
        const err = await parseVercelApiError(res, "Vercel project deletion failed");
        return { ok: false, summary: err.message };
      }
      return { ok: true, summary: `Deleted Vercel project ${externalId}.` };
    },

    async deploy(creds, input) {
      if (input.externalId.startsWith("draft:")) {
        return {
          ok: false,
          summary:
            "This Vercel service has not been provisioned yet. Retry deployment to create or link the Vercel project first.",
        };
      }

      if (input.envVars && Object.keys(input.envVars).length > 0 && this.syncEnvVars) {
        const envRes = await this.syncEnvVars(creds, input.externalId, input.envVars);
        if (!envRes.ok) {
          return { ok: false, summary: envRes.message ?? "Vercel env sync failed." };
        }
      }

      const slugName =
        input.name
          .toLowerCase()
          .replace(/[^a-z0-9._-]/g, "-")
          .replace(/-+/g, "-")
          .replace(/^-|-$/g, "")
          .slice(0, 100) || "stepfield-web";

      const githubToken =
        input.sourceAuth?.provider === "github" ? input.sourceAuth.token : undefined;
      const canUseSourceUpload = Boolean(
        githubToken && input.repoFullName && input.repoFullName.includes("/"),
      );

      if (input.metadata?.deployMode === "source_upload" && canUseSourceUpload) {
        return deployVercelFromGitHubArchive(fetchImpl, creds, {
          projectId: input.externalId,
          slugName,
          name: input.name,
          repoFullName: input.repoFullName!,
          branch: input.branch || "main",
          githubToken: githubToken!,
          environment: input.environment,
          framework: input.framework,
          rootDirectory: input.rootDirectory,
          installCommand: input.installCommand,
          buildCommand: input.buildCommand,
          outputDirectory: input.outputDirectory,
        });
      }

      const metaRepoId =
        input.metadata &&
        (typeof input.metadata.repoId === "string" ||
          typeof input.metadata.repoId === "number")
          ? input.metadata.repoId
          : undefined;

      const buildPayload = (repoId?: string | number): Record<string, unknown> => {
        const payload: Record<string, unknown> = {
          name: slugName,
          project: input.externalId,
          target: input.environment === "preview" ? undefined : "production",
        };
        if (input.repoFullName && input.repoFullName.includes("/")) {
          const [org, repo] = input.repoFullName.split("/");
          payload.gitSource = {
            type: "github",
            org,
            repo,
            ref: input.branch || "main",
            ...(repoId !== undefined ? { repoId } : {}),
          };
        }
        return payload;
      };

      const triggerDeploy = (repoId?: string | number) =>
        fetchImpl(`${VERCEL_API}${appendTeamId("/v13/deployments", creds.teamId)}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${creds.token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(buildPayload(repoId)),
        });

      let res = await triggerDeploy(metaRepoId);

      // If Vercel requires numeric gitSource.repoId on an existing linked project, fetch it and retry once.
      // If Vercel isn't linked to GitHub (Login Connection or unlinked project), seamlessly fall back
      // to uploading source directly from Stepfield's GitHub connection.
      if (!res.ok && res.status === 400) {
        const firstErr = await parseVercelApiError(
          res,
          "Vercel deploy failed",
          input.repoFullName,
        );
        if (firstErr.isLoginConnection) {
          if (canUseSourceUpload) {
            return deployVercelFromGitHubArchive(fetchImpl, creds, {
              projectId: input.externalId,
              slugName,
              name: input.name,
              repoFullName: input.repoFullName!,
              branch: input.branch || "main",
              githubToken: githubToken!,
              environment: input.environment,
              framework: input.framework,
              rootDirectory: input.rootDirectory,
              buildCommand: input.buildCommand,
            });
          }
          return { ok: false, summary: firstErr.message };
        }
        if (metaRepoId === undefined) {
          const projRes = await fetchImpl(
            `${VERCEL_API}${appendTeamId(`/v9/projects/${encodeURIComponent(input.externalId)}`, creds.teamId)}`,
            { headers: { Authorization: `Bearer ${creds.token}` } },
          ).catch(() => null);
          if (projRes?.ok) {
            const proj = (await projRes.json().catch(() => null)) as {
              link?: { repoId?: number | string };
            } | null;
            if (proj?.link?.repoId !== undefined) {
              res = await triggerDeploy(proj.link.repoId);
            } else if (canUseSourceUpload) {
              return deployVercelFromGitHubArchive(fetchImpl, creds, {
                projectId: input.externalId,
                slugName,
                name: input.name,
                repoFullName: input.repoFullName!,
                branch: input.branch || "main",
                githubToken: githubToken!,
                environment: input.environment,
                framework: input.framework,
                rootDirectory: input.rootDirectory,
                buildCommand: input.buildCommand,
              });
            } else {
              return { ok: false, summary: firstErr.message };
            }
          } else {
            return { ok: false, summary: firstErr.message };
          }
        } else {
          return { ok: false, summary: firstErr.message };
        }
      }

      if (!res.ok) {
        const err = await parseVercelApiError(
          res,
          "Vercel deploy failed",
          input.repoFullName,
        );
        if (err.isLoginConnection && canUseSourceUpload) {
          return deployVercelFromGitHubArchive(fetchImpl, creds, {
            projectId: input.externalId,
            slugName,
            name: input.name,
            repoFullName: input.repoFullName!,
            branch: input.branch || "main",
            githubToken: githubToken!,
            environment: input.environment,
            framework: input.framework,
            rootDirectory: input.rootDirectory,
            buildCommand: input.buildCommand,
          });
        }
        return {
          ok: false,
          summary: err.message,
        };
      }
      const dep = (await res.json()) as {
        id?: string;
        uid?: string;
        url?: string;
        readyState?: string;
        status?: string;
      };
      const depId = dep.id ?? dep.uid;
      const liveUrl = dep.url ? `https://${dep.url}` : null;
      return {
        ok: true,
        externalDeploymentId: depId,
        status: mapVercelState(dep.readyState ?? dep.status ?? "BUILDING"),
        url: liveUrl,
        summary: `Triggered Vercel deployment ${depId ?? input.name}.`,
        metadata: { url: liveUrl },
      };
    },

    async provision(creds, input) {
      const slugName =
        input.name
          .toLowerCase()
          .replace(/[^a-z0-9-]/g, "-")
          .replace(/-+/g, "-")
          .replace(/^-|-$/g, "")
          .slice(0, 64) || "stepfield-web";

      const baseBody: Record<string, unknown> = {
        name: slugName,
      };
      if (input.framework) baseBody.framework = input.framework;
      if (input.rootDirectory && input.rootDirectory !== ".") {
        baseBody.rootDirectory = input.rootDirectory;
      }
      if (input.installCommand) baseBody.installCommand = input.installCommand;
      if (input.buildCommand) baseBody.buildCommand = input.buildCommand;
      if (input.outputDirectory) baseBody.outputDirectory = input.outputDirectory;

      const bodyWithGit: Record<string, unknown> = { ...baseBody };
      if (input.repoFullName && input.repoFullName.includes("/")) {
        bodyWithGit.gitRepository = {
          type: "github",
          repo: input.repoFullName,
        };
      }

      const createProject = (payload: Record<string, unknown>) =>
        fetchImpl(`${VERCEL_API}${appendTeamId("/v10/projects", creds.teamId)}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${creds.token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        });

      const lookupExistingProject = async () => {
        const existingRes = await fetchImpl(
          `${VERCEL_API}${appendTeamId(`/v9/projects/${encodeURIComponent(slugName)}`, creds.teamId)}`,
          { headers: { Authorization: `Bearer ${creds.token}` } },
        ).catch(() => null);
        if (!existingRes?.ok) return null;
        const existing = (await existingRes.json().catch(() => null)) as {
          id?: string;
          name?: string;
          link?: { repoId?: number | string };
        } | null;
        if (existing?.id && existing?.name) {
          return { id: existing.id, name: existing.name, link: existing.link };
        }
        return null;
      };

      const res = await createProject(bodyWithGit);

      let created: { id: string; name: string; link?: { repoId?: number | string } } | null = null;
      let useSourceUpload = false;
      const hasGitHubSourceAuth = Boolean(
        input.sourceAuth?.provider === "github" &&
          input.sourceAuth.token &&
          input.repoFullName &&
          input.repoFullName.includes("/"),
      );

      if (res.ok) {
        created = (await res.json()) as {
          id: string;
          name: string;
          link?: { repoId?: number | string };
        };
      } else {
        const err = await parseVercelApiError(
          res,
          "Vercel project setup failed",
          input.repoFullName,
        );
        // If a project with this slug already exists (409) or GitHub Login Connection is missing,
        // first check if an existing project can be adopted cleanly.
        if (res.status === 409 || err.isLoginConnection) {
          created = await lookupExistingProject();
          if (created && err.isLoginConnection && !created.link?.repoId && hasGitHubSourceAuth) {
            useSourceUpload = true;
          }
        }
        // If Vercel isn't linked to GitHub yet, create the Vercel project without gitRepository
        // and deploy directly from Stepfield's GitHub connection via Vercel's File Upload API.
        if (!created && err.isLoginConnection && hasGitHubSourceAuth) {
          const plainRes = await createProject(baseBody);
          if (plainRes.ok) {
            created = (await plainRes.json()) as {
              id: string;
              name: string;
              link?: { repoId?: number | string };
            };
            useSourceUpload = true;
          } else if (plainRes.status === 409) {
            created = await lookupExistingProject();
            if (created) useSourceUpload = true;
          } else {
            const plainErr = await parseVercelApiError(
              plainRes,
              "Vercel project setup failed",
              input.repoFullName,
            );
            return { ok: false, message: plainErr.message };
          }
        }
        if (!created) {
          return {
            ok: false,
            message: err.message,
          };
        }
      }

      if (input.envVars && Object.keys(input.envVars).length > 0 && this.syncEnvVars) {
        const envSync = await this.syncEnvVars(creds, created.id, input.envVars);
        if (!envSync.ok) {
          return { ok: false, message: envSync.message };
        }
      }

      let liveUrl = `https://${created.name}.vercel.app`;
      let syncedDeployment: SyncedDeployment | undefined;
      let resolvedDeployMode: "git" | "source_upload" = useSourceUpload
        ? "source_upload"
        : "git";

      if (this.deploy) {
        const depRes = await this.deploy(creds, {
          externalId: created.id,
          name: created.name,
          repoFullName: input.repoFullName,
          branch: input.branch,
          rootDirectory: input.rootDirectory,
          installCommand: input.installCommand,
          buildCommand: input.buildCommand,
          outputDirectory: input.outputDirectory,
          framework: input.framework,
          environment: "production",
          sourceAuth: input.sourceAuth,
          metadata: {
            ...(created.link?.repoId !== undefined ? { repoId: created.link.repoId } : {}),
            ...(useSourceUpload ? { deployMode: "source_upload" } : {}),
          },
        });
        if (!depRes.ok) {
          return { ok: false, message: depRes.summary };
        }
        if (depRes.metadata?.deployMode === "source_upload") {
          resolvedDeployMode = "source_upload";
        }
        if (depRes.externalDeploymentId) {
          if (depRes.url) liveUrl = depRes.url;
          syncedDeployment = {
            externalDeploymentId: depRes.externalDeploymentId,
            serviceExternalId: created.id,
            commitSha: depRes.commitSha ?? null,
            commitMessage: `Deployed ${created.name} from Stepfield`,
            branch: input.branch ?? "main",
            environment: "production",
            status: depRes.status ?? "building",
            url: liveUrl,
            preview: false,
            startedAt: new Date(),
            finishedAt: null,
            metadata: { projectName: created.name, deployMode: resolvedDeployMode },
          };
        }
      }

      return {
        ok: true,
        externalId: created.id,
        name: created.name,
        url: liveUrl,
        region: "global-edge",
        outputs: {
          PUBLIC_URL: liveUrl,
          FRONTEND_URL: liveUrl,
        },
        deployment: syncedDeployment,
        metadata: {
          framework: input.framework ?? null,
          repo: input.repoFullName ?? null,
          deployMode: resolvedDeployMode,
          ...(created.link?.repoId !== undefined ? { repoId: created.link.repoId } : {}),
        },
      };
    },

    verifyWebhook(rawBody: string, signatureHeader: string | undefined, secret: string): boolean {
      if (!signatureHeader) return false;
      const expected = createHmac("sha1", secret).update(rawBody).digest("hex");
      const a = Buffer.from(signatureHeader);
      const b = Buffer.from(expected);
      return a.length === b.length && timingSafeEqual(a, b);
    },
  };
}
