import { createHmac, timingSafeEqual } from "node:crypto";
import { withDefaultTimeout } from "./http";
import type {
  ConnectorAnalyticsSample,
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

async function describeVercelApiError(prefix: string, res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as {
    error?: { code?: string; message?: string; invalidToken?: boolean };
  } | null;
  const code = body?.error?.code;
  const msg = body?.error?.message;
  const invalidFlag = body?.error?.invalidToken ? "invalidToken" : null;
  const parts = [String(res.status), code, invalidFlag].filter(Boolean).join(", ");
  return msg ? `${prefix} (${parts}): ${msg}` : `${prefix} (${parts})`;
}

export function createVercelConnector(
  rawFetchImpl: typeof fetch = fetch,
): ProviderConnector {
  const fetchImpl = withDefaultTimeout(rawFetchImpl);
  return {
    provider: "vercel",
    fetchImpl,
    capabilities: {
      canFetchAnalytics: true,
      canFetchSpend: true,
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
      let res = await fetchImpl(
        `${VERCEL_API}${appendTeamId("/v9/projects?limit=50", creds.teamId)}`,
        { headers },
      );
      if (res.status === 403 && creds.teamId) {
        const clone = res.clone();
        const errBody = (await clone.json().catch(() => null)) as {
          error?: { code?: string; invalidToken?: boolean };
        } | null;
        if (!errBody?.error?.invalidToken && errBody?.error?.code !== "invalid_token") {
          const fallbackRes = await fetchImpl(`${VERCEL_API}/v9/projects?limit=50`, { headers });
          if (fallbackRes.ok) {
            res = fallbackRes;
          }
        }
      }
      if (!res.ok) {
        throw new Error(await describeVercelApiError("Vercel listResources failed", res));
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
          latestDeployments?: Array<{
            target?: string | null;
            readyState?: string;
            url?: string;
            errorCode?: string | null;
            errorMessage?: string | null;
          }>;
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
          const latestProd = p.latestDeployments?.find(
            (d) => (d.target ?? "").toLowerCase() === "production",
          );
          const prodState = (prod?.readyState ?? latestProd?.readyState)?.toUpperCase();
          const fw = (p.framework ?? "").toLowerCase();
          const inferredKind: SyncedService["kind"] = API_FRAMEWORKS.has(fw)
            ? "api"
            : "frontend";

          const primaryHost = prod?.alias?.[0] ?? prod?.url ?? latestProd?.url ?? null;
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
          } else if (prodState === "READY") {
            status = "healthy";
          } else if (p.live === false && prod) {
            status = "down";
            healthCode = "paused";
            healthReason = "Vercel project not serving live production traffic";
          }

          // Live read-only edge header check for READY and CANCELED/in-flight projects:
          // - Catches edge-enforced DEPLOYMENT_PAUSED (503) / DEPLOYMENT_DISABLED (402)
          //   from Fluid CPU limits even when /v9/projects still reports readyState === "READY".
          // - Confirms a canceled or building production deploy did NOT take down the
          //   previously live deployment (if liveUrl returns 2xx-4xx without x-vercel-error).
          if (
            liveUrl &&
            (status === "healthy" ||
              prodState === "CANCELED" ||
              prodState === "BUILDING" ||
              prodState === "INITIALIZING" ||
              prodState === "QUEUED")
          ) {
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
              } else if (
                status === "degraded" &&
                probeRes.status > 0 &&
                probeRes.status < 500 &&
                probeRes.status !== 402 &&
                !vercelErr
              ) {
                // Live production URL is serving cleanly — previous build remains up.
                status = "healthy";
                healthCode = null;
                healthReason = null;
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
              latestProdState: prodState ?? null,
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
      let res = await fetchImpl(
        `${VERCEL_API}${appendTeamId(path, creds.teamId)}`,
        { headers: { Authorization: `Bearer ${creds.token}` } },
      );
      if (res.status === 403 && creds.teamId) {
        const clone = res.clone();
        const errBody = (await clone.json().catch(() => null)) as {
          error?: { code?: string; invalidToken?: boolean };
        } | null;
        if (!errBody?.error?.invalidToken && errBody?.error?.code !== "invalid_token") {
          const fallbackRes = await fetchImpl(`${VERCEL_API}${path}`, {
            headers: { Authorization: `Bearer ${creds.token}` },
          });
          if (fallbackRes.ok) {
            res = fallbackRes;
          }
        }
      }
      if (!res.ok) {
        throw new Error(await describeVercelApiError("Vercel listDeployments failed", res));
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
      const headers = { Authorization: `Bearer ${creds.token}` };
      const limit = Math.min(options?.limit ?? 100, 200);
      let deploymentId = options?.deploymentId;
      const projectId = options?.resourceId;

      if (!deploymentId && projectId) {
        try {
          const latestRes = await fetchImpl(
            `${VERCEL_API}${appendTeamId(`/v6/deployments?projectId=${encodeURIComponent(projectId)}&limit=1`, creds.teamId)}`,
            { headers },
          );
          if (latestRes.ok) {
            const latestBody = (await latestRes.json().catch(() => null)) as {
              deployments?: Array<{ uid?: string; id?: string }>;
            } | null;
            deploymentId = latestBody?.deployments?.[0]?.uid ?? latestBody?.deployments?.[0]?.id;
          }
        } catch {
          // Non-fatal
        }
      }
      if (!deploymentId) return [];

      const out: ConnectorLogEntry[] = [];
      const seenIds = new Set<string>();

      const pushVercelNdjsonLine = (line: string, idx: number, prefix: string) => {
        try {
          const row = JSON.parse(line) as {
            id?: string;
            rowId?: string;
            timestampInMs?: number | string;
            timestamp?: string | number;
            level?: string;
            message?: string;
            requestMethod?: string;
            requestPath?: string;
            responseStatusCode?: number | string;
            durationMs?: number;
            proxy?: {
              method?: string;
              path?: string;
              statusCode?: number | string;
            };
          };
          const id = String(row.rowId ?? row.id ?? `${prefix}-${deploymentId}-${idx}`);
          if (seenIds.has(id)) return;
          seenIds.add(id);

          const lvl = (row.level ?? "").toLowerCase();
          const method = row.requestMethod ?? row.proxy?.method;
          const path = row.requestPath ?? row.proxy?.path;
          const statusRaw = Number(row.responseStatusCode ?? row.proxy?.statusCode ?? NaN);
          const hasHttp =
            Boolean(method && path) && Number.isInteger(statusRaw) && statusRaw >= 100 && statusRaw <= 599;

          const msg = hasHttp
            ? JSON.stringify({
                method,
                path,
                status: statusRaw,
                durationMs: row.durationMs ?? null,
                message: row.message ?? "",
              })
            : (row.message ?? line);

          const tsNum =
            typeof row.timestampInMs === "number"
              ? row.timestampInMs
              : typeof row.timestampInMs === "string"
                ? Number(row.timestampInMs)
                : NaN;
          const tsIso = Number.isFinite(tsNum) && tsNum > 0
            ? new Date(tsNum).toISOString()
            : typeof row.timestamp === "string" || typeof row.timestamp === "number"
              ? new Date(row.timestamp).toISOString()
              : new Date().toISOString();

          out.push({
            id,
            timestamp: tsIso,
            level:
              lvl === "error" || lvl === "fatal"
                ? "error"
                : lvl === "warning" || lvl === "warn"
                  ? "warn"
                  : "info",
            serviceName: projectId ?? "vercel",
            deploymentId,
            message: msg,
          });
        } catch {
          // Skip malformed NDJSON chunk
        }
      };

      // 1. Live streaming runtime logs (reads incrementally so partial chunks are kept on timeout)
      if (projectId) {
        const ac = new AbortController();
        const totalTimer = setTimeout(() => ac.abort(), 3_000);
        let idleTimer: ReturnType<typeof setTimeout> | undefined;
        try {
          const rtRes = await fetchImpl(
            `${VERCEL_API}${appendTeamId(`/v1/projects/${encodeURIComponent(projectId)}/deployments/${encodeURIComponent(deploymentId)}/runtime-logs`, creds.teamId)}`,
            { headers, signal: ac.signal },
          );
          if (rtRes.ok) {
            const collected: string[] = [];
            if (rtRes.body && typeof rtRes.body.getReader === "function") {
              const reader = rtRes.body.getReader();
              const decoder = new TextDecoder();
              let buffer = "";
              try {
                while (collected.length < limit) {
                  const { value, done } = await reader.read();
                  if (done) break;
                  buffer += decoder.decode(value, { stream: true });
                  const parts = buffer.split(/\r?\n/);
                  buffer = parts.pop() ?? "";
                  for (const part of parts) {
                    const trimmed = part.trim();
                    if (trimmed) collected.push(trimmed);
                  }
                  if (collected.length >= limit) break;
                  if (idleTimer) clearTimeout(idleTimer);
                  idleTimer = setTimeout(() => ac.abort(), 600);
                }
              } catch {
                // Abort/idle timeout expected for open-ended NDJSON streams — keep collected lines!
              } finally {
                buffer += decoder.decode();
                if (buffer.trim().startsWith("{") && buffer.trim().endsWith("}")) {
                  collected.push(buffer.trim());
                }
                await reader.cancel().catch(() => undefined);
              }
            } else {
              const raw = await rtRes.text();
              for (const line of raw.split(/\r?\n/)) {
                const trimmed = line.trim();
                if (trimmed) collected.push(trimmed);
              }
            }
            for (const [idx, line] of collected.slice(-limit).entries()) {
              pushVercelNdjsonLine(line, idx, "vercel-rt");
            }
          }
        } catch {
          // Runtime log stream may time out or require scoped access
        } finally {
          clearTimeout(totalTimer);
          if (idleTimer) clearTimeout(idleTimer);
        }
      }

      // 2. Bounded historical runtime logs via Observability Events API when available
      if (projectId && (options?.since || out.length === 0)) {
        try {
          const histRes = await fetchImpl(
            `${VERCEL_API}${appendTeamId("/v1/observability/events", creds.teamId)}`,
            {
              method: "POST",
              headers: { ...headers, "Content-Type": "application/json" },
              signal: AbortSignal.timeout(3_500),
              body: JSON.stringify({
                event: "vercel.log",
                projectIds: [projectId],
                since: (options?.since ?? new Date(Date.now() - 3_600_000)).toISOString(),
                until: new Date().toISOString(),
                limit,
              }),
            },
          );
          if (histRes.ok) {
            const text = (await histRes.text()).trim();
            if (text.startsWith("{") || text.startsWith("[")) {
              try {
                const json = JSON.parse(text) as {
                  data?: Array<Record<string, unknown>>;
                  events?: Array<Record<string, unknown>>;
                };
                const rows = Array.isArray(json)
                  ? json
                  : (json.data ?? json.events ?? []);
                for (const [idx, row] of rows.slice(-limit).entries()) {
                  pushVercelNdjsonLine(JSON.stringify(row), idx, "vercel-obs");
                }
              } catch {
                // Might be NDJSON — parse line by line below
                for (const [idx, line] of text.split(/\r?\n/).slice(-limit).entries()) {
                  const trimmed = line.trim();
                  if (trimmed) pushVercelNdjsonLine(trimmed, idx, "vercel-obs");
                }
              }
            }
          }
        } catch {
          // Gracefully skip on plans lacking Observability Plus historical events
        }
      }

      if (out.length > 0 || options?.runtimeOnly) return out.slice(-limit);

      // 3. Build & deployment events fallback (skipped when runtimeOnly is true)
      const res = await fetchImpl(
        `${VERCEL_API}${appendTeamId(`/v3/deployments/${encodeURIComponent(deploymentId)}/events`, creds.teamId)}`,
        { headers },
      );
      if (!res.ok) return [];

      const events = (await res.json()) as Array<{
        id?: string;
        type?: string;
        created?: number;
        text?: string;
        payload?: { text?: string };
      }>;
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

    async fetchAnalytics(creds, options): Promise<ConnectorAnalyticsSample[]> {
      const projectIds = (options.resourceIds ?? []).slice(0, 8);
      if (projectIds.length === 0) return [];
      const headers = {
        Authorization: `Bearer ${creds.token}`,
        "Content-Type": "application/json",
      };
      const spanHours = (options.until.getTime() - options.since.getTime()) / 3_600_000;
      const bucketSeconds = spanHours <= 24 ? 300 : spanHours <= 168 ? 3600 : 86400;
      const out: ConnectorAnalyticsSample[] = [];

      // Best-effort Vercel Observability Metrics API (Fluid Compute active CPU, peak memory, per-route p95 duration)
      for (const projectId of projectIds) {
        try {
          const res = await fetchImpl(
            `${VERCEL_API}${appendTeamId("/v1/observability/metrics", creds.teamId)}`,
            {
              method: "POST",
              headers,
              signal: AbortSignal.timeout(6_000),
              body: JSON.stringify({
                since: options.since.toISOString(),
                until: options.until.toISOString(),
                projectIds: [projectId],
                bucketSeconds,
                groupBy: ["requestPath"],
                metrics: [
                  { alias: "requests", type: "function_invocations", metric: "count", aggregation: "sum" },
                  { alias: "p50_ms", type: "function_invocations", metric: "duration", aggregation: "p50" },
                  { alias: "p95_ms", type: "function_invocations", metric: "duration", aggregation: "p95" },
                  { alias: "p99_ms", type: "function_invocations", metric: "duration", aggregation: "p99" },
                  { alias: "active_cpu_ms", type: "function_invocations", metric: "active_cpu_time", aggregation: "sum" },
                  { alias: "peak_mem_mb", type: "function_invocations", metric: "peak_memory", aggregation: "max" },
                  { alias: "prov_mem_mb", type: "function_invocations", metric: "provisioned_memory", aggregation: "max" },
                ],
              }),
            },
          );
          if (!res.ok) continue;

          const body = (await res.json().catch(() => null)) as {
            data?: Array<{
              timestamp?: string | number;
              bucket?: string | number;
              dimensions?: { requestPath?: string; requestMethod?: string };
              requestPath?: string;
              requests?: number;
              p50_ms?: number;
              p95_ms?: number;
              p99_ms?: number;
              active_cpu_ms?: number;
              peak_mem_mb?: number;
              prov_mem_mb?: number;
              count_5xx?: number;
              count_4xx?: number;
            }>;
          } | null;

          for (const row of body?.data ?? []) {
            const rawTs = row.timestamp ?? row.bucket;
            const start = rawTs ? new Date(rawTs) : new Date();
            if (Number.isNaN(start.getTime())) continue;
            const end = new Date(start.getTime() + bucketSeconds * 1000);
            const routePath = row.dimensions?.requestPath ?? row.requestPath ?? null;
            const method = row.dimensions?.requestMethod ?? "GET";

            const httpMetrics: Record<string, number> = {};
            if (typeof row.requests === "number") httpMetrics.requests = row.requests;
            if (typeof row.p50_ms === "number") httpMetrics.p50Ms = row.p50_ms;
            if (typeof row.p95_ms === "number") httpMetrics.p95Ms = row.p95_ms;
            if (typeof row.p99_ms === "number") httpMetrics.p99Ms = row.p99_ms;
            if (typeof row.count_4xx === "number") httpMetrics.count4xx = row.count_4xx;
            if (typeof row.count_5xx === "number") httpMetrics.count5xx = row.count_5xx;

            if (Object.keys(httpMetrics).length > 0) {
              out.push({
                serviceExternalId: projectId,
                category: "http",
                bucketStart: start,
                bucketEnd: end,
                metrics: httpMetrics,
                routePattern: routePath,
                method,
              });
            }

            const computeMetrics: Record<string, number> = {};
            if (typeof row.active_cpu_ms === "number") computeMetrics.activeCpuMs = row.active_cpu_ms;
            if (typeof row.peak_mem_mb === "number") computeMetrics.memoryMb = row.peak_mem_mb;
            if (typeof row.prov_mem_mb === "number" && row.prov_mem_mb > 0) {
              computeMetrics.memoryLimitMb = row.prov_mem_mb;
              if (typeof row.peak_mem_mb === "number") {
                computeMetrics.memoryPct = Number(
                  Math.min(100, (row.peak_mem_mb / row.prov_mem_mb) * 100).toFixed(1),
                );
              }
            }
            if (Object.keys(computeMetrics).length > 0) {
              out.push({
                serviceExternalId: projectId,
                category: "compute",
                bucketStart: start,
                bucketEnd: end,
                metrics: computeMetrics,
              });
            }
          }
        } catch {
          // Gracefully skip if team plan lacks Observability Plus or observability read scope.
        }
      }

      return out;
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

    async fetchSpend(creds, options) {
      const headers = { Authorization: `Bearer ${creds.token}` };
      const url = creds.teamId
        ? `${VERCEL_API}/v2/teams/${encodeURIComponent(creds.teamId)}`
        : `${VERCEL_API}/v2/user`;
      try {
        const res = await fetchImpl(url, { headers });
        if (!res.ok) return [];
        const raw = (await res.json().catch(() => null)) as {
          billing?: {
            plan?: string;
            status?: string;
            period?: { start?: number; end?: number };
            invoiceItems?: Record<
              string,
              { price?: number; quantity?: number; hidden?: boolean }
            >;
          };
          softBlock?: { reason?: string } | null;
          user?: {
            billing?: {
              plan?: string;
              status?: string;
              period?: { start?: number; end?: number };
              invoiceItems?: Record<
                string,
                { price?: number; quantity?: number; hidden?: boolean }
              >;
            };
            softBlock?: { reason?: string } | null;
          };
        } | null;
        const billing = raw?.billing ?? raw?.user?.billing;
        const softBlock = raw?.softBlock ?? raw?.user?.softBlock ?? null;
        const rawPlan = (billing?.plan ?? "hobby").toLowerCase();

        const isFree = rawPlan === "hobby" || rawPlan === "free";
        const isPro = rawPlan === "pro";
        const isEnt = rawPlan === "enterprise";
        const planName = isFree
          ? "Hobby (Free)"
          : isPro
            ? "Pro"
            : isEnt
              ? "Enterprise"
              : rawPlan.charAt(0).toUpperCase() + rawPlan.slice(1);
        const planTier = isFree ? "free" : "paid";

        let baseMonthlyCents = isPro ? 2000 : 0;
        let usageCents = 0;
        let overageCents = 0;
        const meters: Array<{ label: string; used: string; overage?: boolean }> = [];

        if (billing?.invoiceItems && typeof billing.invoiceItems === "object") {
          let computedSeats = 0;
          for (const [key, item] of Object.entries(billing.invoiceItems)) {
            if (!item || item.hidden) continue;
            const qty = typeof item.quantity === "number" ? item.quantity : 0;
            const price = typeof item.price === "number" ? item.price : 0;
            const lineCents = Math.round(qty * price);
            if (key === "pro" || key === "teamSeats") {
              if (lineCents > 0) computedSeats += lineCents;
            } else if (lineCents > 0) {
              usageCents += lineCents;
              if (/overage|bandwidth|edge|function|fluid|fast/i.test(key)) {
                overageCents += lineCents;
                meters.push({
                  label: key.replace(/([A-Z])/g, " $1").trim(),
                  used: `$${(lineCents / 100).toFixed(2)}`,
                  overage: true,
                });
              }
            }
          }
          if (computedSeats > 0) baseMonthlyCents = computedSeats;
        }

        const periodStart = billing?.period?.start
          ? new Date(billing.period.start)
          : options.since;
        const periodEnd = billing?.period?.end
          ? new Date(billing.period.end)
          : options.until;

        const statusNote = softBlock?.reason
          ? `Account paused (${softBlock.reason.replaceAll("_", " ").toLowerCase()})`
          : isFree
            ? "Free Hobby tier — hard limits apply instead of overage billing"
            : overageCents > 0
              ? "Metered usage overages active this billing cycle"
              : "Within included plan allowance";

        return [
          {
            serviceExternalId: null,
            periodStart,
            periodEnd,
            currency: "USD",
            amountCents: baseMonthlyCents + usageCents,
            breakdown: {
              planName,
              planTier,
              baseMonthlyCents,
              usageCents,
              overageCents,
              billingCycle: "monthly",
              statusNote,
              source: "provider_api",
              meters,
            },
          },
        ];
      } catch {
        return [];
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
