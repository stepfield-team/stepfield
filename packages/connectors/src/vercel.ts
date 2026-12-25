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

const VERCEL_API = "https://api.vercel.com";

function appendTeamId(path: string, teamId?: string): string {
  if (!teamId) return path;
  const sep = path.includes("?") ? "&" : "?";
  return `${path}${sep}teamId=${encodeURIComponent(teamId)}`;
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

      // Team-scoped tokens & Vercel Integration OAuth tokens frequently return 404
      // on GET /v2/user because they are bound to a team/installation rather than a user.
      if (creds.teamId) {
        const teamRes = await fetchImpl(
          `${VERCEL_API}/v2/teams/${encodeURIComponent(creds.teamId)}`,
          { headers },
        );
        if (teamRes.ok) {
          const team = (await teamRes.json()) as {
            id?: string;
            name?: string;
            slug?: string;
          };
          return {
            ok: true,
            externalAccountId: team.id ?? creds.teamId,
            accountLabel: team.name ?? team.slug ?? `team:${creds.teamId}`,
          };
        }

        const projRes = await fetchImpl(
          `${VERCEL_API}${appendTeamId("/v9/projects?limit=1", creds.teamId)}`,
          { headers },
        );
        if (projRes.ok) {
          return {
            ok: true,
            externalAccountId: creds.teamId,
            accountLabel: `team:${creds.teamId}`,
          };
        }

        if (creds.installationId) {
          const cfgRes = await fetchImpl(
            `${VERCEL_API}${appendTeamId(`/v1/integrations/configuration/${encodeURIComponent(creds.installationId)}`, creds.teamId)}`,
            { headers },
          );
          if (cfgRes.ok) {
            return {
              ok: true,
              externalAccountId: creds.teamId,
              accountLabel: `team:${creds.teamId}`,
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
          user?: { id?: string; username?: string; email?: string };
        };
        return {
          ok: true,
          externalAccountId: data.user?.id,
          accountLabel: data.user?.username ?? data.user?.email,
        };
      }

      if (userRes.status === 403 || userRes.status === 404) {
        const projRes = await fetchImpl(`${VERCEL_API}/v9/projects?limit=1`, { headers });
        if (projRes.ok) {
          const projData = (await projRes.json()) as {
            projects?: Array<{ accountId?: string; name?: string }>;
          };
          const first = projData.projects?.[0];
          return {
            ok: true,
            externalAccountId: first?.accountId ?? creds.installationId ?? undefined,
            accountLabel: first?.name ? `${first.name} (scoped)` : "Vercel (scoped)",
          };
        }

        if (creds.installationId) {
          const cfgRes = await fetchImpl(
            `${VERCEL_API}/v1/integrations/configuration/${encodeURIComponent(creds.installationId)}`,
            { headers },
          );
          if (cfgRes.ok) {
            const cfg = (await cfgRes.json()) as { teamId?: string | null; userId?: string };
            return {
              ok: true,
              externalAccountId: cfg.teamId ?? cfg.userId ?? creds.installationId,
              accountLabel: cfg.teamId ? `team:${cfg.teamId}` : "Vercel Integration",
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

    async deploy(creds, input) {
      if (input.envVars && Object.keys(input.envVars).length > 0 && this.syncEnvVars) {
        const envRes = await this.syncEnvVars(creds, input.externalId, input.envVars);
        if (!envRes.ok) {
          return { ok: false, summary: envRes.message ?? "Vercel env sync failed." };
        }
      }

      const payload: Record<string, unknown> = {
        name: input.name.toLowerCase().replace(/[^a-z0-9-]/g, "-"),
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
        };
      }

      const res = await fetchImpl(
        `${VERCEL_API}${appendTeamId("/v13/deployments", creds.teamId)}`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${creds.token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        },
      );
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return {
          ok: false,
          summary: `Vercel deploy trigger failed (${res.status}): ${text.slice(0, 200)}`,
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
      const slugName = input.name
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 64);

      const body: Record<string, unknown> = {
        name: slugName || "stepfield-web",
      };
      if (input.framework) body.framework = input.framework;
      if (input.rootDirectory) body.rootDirectory = input.rootDirectory;
      if (input.buildCommand) body.buildCommand = input.buildCommand;
      if (input.repoFullName && input.repoFullName.includes("/")) {
        body.gitRepository = {
          type: "github",
          repo: input.repoFullName,
        };
      }

      const res = await fetchImpl(
        `${VERCEL_API}${appendTeamId("/v10/projects", creds.teamId)}`,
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
          message: `Vercel project creation failed (${res.status}): ${text.slice(0, 200)}`,
        };
      }
      const created = (await res.json()) as {
        id: string;
        name: string;
      };

      if (input.envVars && Object.keys(input.envVars).length > 0 && this.syncEnvVars) {
        const envSync = await this.syncEnvVars(creds, created.id, input.envVars);
        if (!envSync.ok) {
          return { ok: false, message: envSync.message };
        }
      }

      let liveUrl = `https://${created.name}.vercel.app`;
      let syncedDeployment: SyncedDeployment | undefined;
      if (this.deploy) {
        const depRes = await this.deploy(creds, {
          externalId: created.id,
          name: created.name,
          repoFullName: input.repoFullName,
          branch: input.branch,
          environment: "production",
        });
        if (depRes.ok && depRes.externalDeploymentId) {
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
            metadata: { projectName: created.name },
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
