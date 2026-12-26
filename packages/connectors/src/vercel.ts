import { createHmac, timingSafeEqual } from "node:crypto";
import type {
  ConnectorCredentials,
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
      canFetchAnalytics: false,
      canFetchSpend: false,
      canTailLogs: true,
      canCheckDeployStatus: true,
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
      const headers = { Authorization: `Bearer ${creds.token}` };
      const res = await fetchImpl(
        `${VERCEL_API}${appendTeamId("/v9/projects?limit=50", creds.teamId)}`,
        { headers },
      );
      if (!res.ok) {
        throw new Error(`Vercel listResources failed (${res.status})`);
      }
      const data = (await res.json()) as {
        projects?: Array<{
          id: string;
          name: string;
          framework?: string | null;
          rootDirectory?: string | null;
          paused?: boolean;
          disabled?: boolean;
          live?: boolean;
          targets?: {
            production?: {
              url?: string;
              alias?: string[];
              readyState?: string;
              errorCode?: string | null;
              errorMessage?: string | null;
            };
          };
          link?: { org?: string; repo?: string; productionBranch?: string };
        }>;
      };

      // Best-effort account/team softBlock check (catches Hobby Fluid CPU / Fair Use / Spend cap pauses)
      let accountSoftBlock: { reason?: string; blockedAt?: number } | null = null;
      try {
        const acctUrl = creds.teamId
          ? `${VERCEL_API}/v2/teams/${encodeURIComponent(creds.teamId)}`
          : `${VERCEL_API}/v2/user`;
        const acctRes = await fetchImpl(acctUrl, { headers });
        if (acctRes.ok) {
          const acctBody = (await acctRes.json().catch(() => null)) as {
            softBlock?: { reason?: string; blockedAt?: number } | null;
            user?: { softBlock?: { reason?: string; blockedAt?: number } | null };
          } | null;
          const sb = acctBody?.softBlock ?? acctBody?.user?.softBlock ?? null;
          if (sb && typeof sb === "object") {
            accountSoftBlock = sb;
          }
        }
      } catch {
        // Non-fatal: scoped tokens may not have /v2/user or /v2/teams access.
      }

      const API_FRAMEWORKS = new Set([
        "hono",
        "express",
        "fastify",
        "nestjs",
        "elysia",
        "fastapi",
        "flask",
        "django",
        "python",
        "nitro",
      ]);

      const formatSoftBlockReason = (raw: string | undefined): string => {
        switch ((raw ?? "").toUpperCase()) {
          case "FAIR_USE_LIMITS_EXCEEDED":
            return "Vercel Hobby fair-use / Fluid CPU limit exceeded — project paused";
          case "SPEND_LIMIT_REACHED":
          case "SPEND_MANAGEMENT":
            return "Vercel spend management cap reached — project paused";
          case "UNPAID_INVOICE":
          case "PAYMENT_OVERDUE":
            return "Vercel billing overdue — deployments paused";
          case "SUBSCRIPTION_CANCELED":
            return "Vercel subscription canceled — deployments paused";
          default:
            return raw
              ? `Vercel account paused (${raw.replaceAll("_", " ").toLowerCase()})`
              : "Vercel account paused (usage or billing limit)";
        }
      };

      const projects = data.projects ?? [];
      const results = await Promise.all(
        projects.map(async (p): Promise<SyncedService> => {
          const prod = p.targets?.production;
          const prodState = prod?.readyState?.toUpperCase();
          const fw = (p.framework ?? "").toLowerCase();
          const inferredKind: SyncedService["kind"] = API_FRAMEWORKS.has(fw)
            ? "api"
            : "frontend";

          const primaryHost = prod?.alias?.[0] ?? prod?.url ?? null;
          const liveUrl = primaryHost
            ? primaryHost.startsWith("http")
              ? primaryHost
              : `https://${primaryHost}`
            : null;

          let status: SyncedService["status"] = "unknown";
          let healthCode: string | null = null;
          let healthReason: string | null = null;

          if (p.paused) {
            status = "down";
            healthCode = "paused";
            healthReason = "Vercel project paused (Fluid CPU, usage, or spend limit)";
          } else if (p.disabled) {
            status = "down";
            healthCode = "disabled";
            healthReason = "Vercel project disabled";
          } else if (accountSoftBlock) {
            status = "down";
            healthCode = "soft_blocked";
            healthReason = formatSoftBlockReason(accountSoftBlock.reason);
          } else if (prodState === "ERROR") {
            status = "down";
            healthCode = "deploy_failed";
            healthReason =
              prod?.errorMessage?.trim() ||
              (prod?.errorCode ? `Production deploy failed (${prod.errorCode})` : "Production deployment failed");
          } else if (prodState === "CANCELED") {
            status = "degraded";
            healthCode = "degraded";
            healthReason = "Latest production deployment canceled";
          } else if (
            prodState === "BUILDING" ||
            prodState === "INITIALIZING" ||
            prodState === "QUEUED"
          ) {
            status = "degraded";
            healthCode = "degraded";
            healthReason = `Production deployment ${prodState.toLowerCase()}`;
          } else if (p.live === false && prod) {
            status = "down";
            healthCode = "paused";
            healthReason = "Vercel project not serving live production traffic";
          } else if (prodState === "READY") {
            status = "healthy";
          }

          // Live read-only edge header check for READY projects: catches edge-enforced
          // DEPLOYMENT_PAUSED (503) / DEPLOYMENT_DISABLED (402) from Fluid CPU limits even when
          // /v9/projects still reports readyState === "READY".
          if (status === "healthy" && liveUrl) {
            try {
              const probeRes = await fetchImpl(liveUrl, {
                method: "HEAD",
                redirect: "manual",
                signal: AbortSignal.timeout(3_500),
              });
              const vercelErr = probeRes.headers?.get?.("x-vercel-error")?.toUpperCase() ?? "";
              if (vercelErr === "DEPLOYMENT_PAUSED") {
                status = "down";
                healthCode = "paused";
                healthReason = "Deployment paused at Vercel edge (Fluid CPU or usage limit exceeded)";
              } else if (vercelErr === "DEPLOYMENT_DISABLED" || probeRes.status === 402) {
                status = "down";
                healthCode = "quota_exceeded";
                healthReason = "Deployment disabled (Vercel usage or billing limit reached)";
              } else if (vercelErr === "DEPLOYMENT_BLOCKED") {
                status = "down";
                healthCode = "suspended";
                healthReason = "Deployment blocked by Vercel";
              } else if (vercelErr === "FUNCTION_THROTTLED") {
                status = "degraded";
                healthCode = "quota_exceeded";
                healthReason = "Vercel functions throttled due to usage limits";
              } else if (probeRes.status === 503 && vercelErr) {
                status = "down";
                healthCode = "paused";
                healthReason = `Vercel edge unavailable (${vercelErr})`;
              }
            } catch {
              // Ignore network/timeout/mock probe errors — never falsely downgrade healthy sites.
            }
          }

          return {
            externalId: p.id,
            name: p.name,
            kind: inferredKind,
            url: prod?.url ? `https://${prod.url}` : liveUrl,
            region: "global-edge",
            status,
            metadata: {
              framework: p.framework ?? null,
              rootDirectory: p.rootDirectory ?? null,
              branch: p.link?.productionBranch ?? null,
              paused: Boolean(p.paused),
              disabled: Boolean(p.disabled),
              softBlockReason: accountSoftBlock?.reason ?? null,
              healthCode,
              healthReason,
              repo:
                p.link?.org && p.link?.repo
                  ? `${p.link.org}/${p.link.repo}`
                  : null,
            },
          };
        }),
      );

      return results;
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
        if (options.deploymentId) {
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
        if (options.resourceId) {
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

    verifyWebhook(rawBody: string, signatureHeader: string | undefined, secret: string): boolean {
      if (!signatureHeader) return false;
      const expected = createHmac("sha1", secret).update(rawBody).digest("hex");
      const a = Buffer.from(signatureHeader);
      const b = Buffer.from(expected);
      return a.length === b.length && timingSafeEqual(a, b);
    },
  };
}
