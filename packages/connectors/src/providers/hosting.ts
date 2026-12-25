import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { bearerHeaders, providerFetch, safeIsoDate } from "../http";
import type {
  ConnectorCredentials,
  ConnectorDryRunResult,
  ConnectorEnvVar,
  ConnectorExecuteResult,
  ConnectorLogEntry,
  ConnectorVerifyResult,
  ProviderConnector,
  SyncedDeployment,
  SyncedService,
} from "../types";

const RENDER_API = "https://api.render.com/v1";
const RAILWAY_GQL = "https://backboard.railway.com/graphql/v2";
const FLY_API = "https://api.machines.dev/v1";
const NETLIFY_API = "https://api.netlify.com/api/v1";

function mapRenderStatus(status: string | undefined): SyncedDeployment["status"] {
  switch ((status ?? "").toLowerCase()) {
    case "live":
      return "ready";
    case "build_failed":
    case "update_failed":
    case "pre_deploy_failed":
      return "error";
    case "build_in_progress":
    case "update_in_progress":
    case "pre_deploy_in_progress":
      return "building";
    case "canceled":
    case "deactivated":
      return "canceled";
    default:
      return "queued";
  }
}

function mapNetlifyState(state: string | undefined): SyncedDeployment["status"] {
  switch ((state ?? "").toLowerCase()) {
    case "ready":
      return "ready";
    case "error":
      return "error";
    case "building":
    case "enqueued":
    case "processing":
    case "uploading":
      return "building";
    default:
      return "queued";
  }
}

function mapRailwayStatus(status: string | undefined): SyncedDeployment["status"] {
  switch ((status ?? "").toUpperCase()) {
    case "SUCCESS":
      return "ready";
    case "FAILED":
    case "CRASHED":
      return "error";
    case "BUILDING":
    case "DEPLOYING":
    case "INITIALIZING":
      return "building";
    case "REMOVED":
    case "SKIPPED":
      return "canceled";
    default:
      return "queued";
  }
}

function defaultDryRun(
  providerName: string,
  action: string,
  payload: Record<string, unknown>,
): ConnectorDryRunResult {
  return {
    ok: true,
    action,
    summary: `Dry-run queued for ${providerName} action "${action}".`,
    diff: payload,
    warnings: [`Human approval required before applying changes on ${providerName}.`],
  };
}

function defaultExecute(providerName: string, action: string): ConnectorExecuteResult {
  return {
    ok: false,
    summary: `Automated "${action}" execution on ${providerName} is pending rollout; trigger manually from the provider dashboard after approval.`,
  };
}

function inferRailwayKind(serviceName: string): SyncedService["kind"] {
  const lower = serviceName.toLowerCase();
  if (/(?:^|[\s/_-])(?:postgres|postgresql|pg|mysql|mariadb|mongo|mongodb)(?:$|[\s/_-])/.test(lower)) {
    return "database";
  }
  if (/(?:^|[\s/_-])(?:redis|valkey|memcached|keydb)(?:$|[\s/_-])/.test(lower)) {
    return "cache";
  }
  if (/(?:^|[\s/_-])(?:worker|cron|queue|job)(?:$|[\s/_-])/.test(lower)) {
    return "worker";
  }
  if (/(?:^|[\s/_-])(?:web|frontend|site|app|docs|landing)(?:$|[\s/_-])/.test(lower)) {
    return "frontend";
  }
  return "api";
}

const RAILWAY_SYSTEM_VAR_PREFIXES = [
  "RAILWAY_PROJECT_",
  "RAILWAY_ENVIRONMENT_",
  "RAILWAY_SERVICE_",
  "RAILWAY_DEPLOYMENT_",
  "RAILWAY_REPLICA_",
  "RAILWAY_SNAPSHOT_",
  "RAILWAY_GIT_",
  "RAILWAY_VOLUME_",
  "RAILWAY_PRIVATE_DOMAIN",
  "RAILWAY_PUBLIC_DOMAIN",
  "RAILWAY_STATIC_URL",
  "RAILWAY_TCP_PROXY_",
] as const;

function isRailwayPlatformVar(key: string): boolean {
  return RAILWAY_SYSTEM_VAR_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function isLikelySecretKey(key: string): boolean {
  if (/^(?:NEXT_PUBLIC_|VITE_|PUBLIC_|PORT$|NODE_ENV$|HOST$|TZ$|PGPORT$|PGDATABASE$|PGUSER$|REDISPORT$|REDISUSER$)/.test(key)) {
    return false;
  }
  return true;
}

export function createRenderConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  async function resolveOrCreateRenderEnvironment(
    token: string,
    ownerId: string,
    projectName: string,
    extra?: Record<string, unknown>,
  ): Promise<{ renderProjectId?: string; renderEnvironmentId?: string }> {
    const existingEnvId =
      typeof extra?.renderEnvironmentId === "string" && extra.renderEnvironmentId.trim()
        ? extra.renderEnvironmentId.trim()
        : undefined;
    const existingProjId =
      typeof extra?.renderProjectId === "string" && extra.renderProjectId.trim()
        ? extra.renderProjectId.trim()
        : undefined;
    if (existingEnvId) {
      return {
        renderProjectId: existingProjId,
        renderEnvironmentId: existingEnvId,
      };
    }

    // Check if an existing Render project already matches this Stepfield project name
    try {
      const listRes = await providerFetch(
        fetchImpl,
        `${RENDER_API}/projects?ownerId=${encodeURIComponent(ownerId)}&limit=50`,
        { headers: bearerHeaders(token) },
      );
      if (listRes.ok) {
        const rows = (await listRes.json().catch(() => [])) as Array<{
          project?: { id?: string; name?: string; environmentIds?: string[] };
          id?: string;
          name?: string;
          environmentIds?: string[];
        }>;
        for (const row of rows) {
          const proj = row.project ?? row;
          if (
            proj?.id &&
            proj.name &&
            proj.name.toLowerCase() === projectName.toLowerCase()
          ) {
            let envId = proj.environmentIds?.[0];
            if (!envId) {
              const envListRes = await providerFetch(
                fetchImpl,
                `${RENDER_API}/environments?projectId=${encodeURIComponent(proj.id)}&limit=10`,
                { headers: bearerHeaders(token) },
              ).catch(() => null);
              if (envListRes?.ok) {
                const envRows = (await envListRes.json().catch(() => [])) as Array<{
                  environment?: { id?: string; name?: string };
                  id?: string;
                  name?: string;
                }>;
                const envList = envRows
                  .map((r) => r.environment ?? r)
                  .filter((e): e is { id: string; name?: string } => Boolean(e?.id));
                envId =
                  envList.find((e) => (e.name ?? "").toLowerCase() === "production")?.id ??
                  envList[0]?.id;
              }
            }
            if (envId) {
              return { renderProjectId: proj.id, renderEnvironmentId: envId };
            }
          }
        }
      }
    } catch {
      // Non-fatal: continue to create or omit project grouping
    }

    // Create a shared Render project with a Production environment so all Render
    // services, Postgres databases, and Key Value instances live together.
    try {
      const createRes = await providerFetch(fetchImpl, `${RENDER_API}/projects`, {
        method: "POST",
        headers: bearerHeaders(token, { "Content-Type": "application/json" }),
        body: JSON.stringify({
          name: projectName,
          ownerId,
          environments: [{ name: "Production" }],
        }),
      });
      if (createRes.ok) {
        const created = (await createRes.json().catch(() => null)) as {
          id?: string;
          environmentIds?: string[];
          environments?: Array<{ id?: string; name?: string }>;
        } | null;
        const projId = created?.id;
        let envId =
          created?.environments?.[0]?.id ?? created?.environmentIds?.[0];
        if (projId && !envId) {
          const envRes = await providerFetch(fetchImpl, `${RENDER_API}/environments`, {
            method: "POST",
            headers: bearerHeaders(token, { "Content-Type": "application/json" }),
            body: JSON.stringify({
              name: "Production",
              projectId: projId,
            }),
          }).catch(() => null);
          if (envRes?.ok) {
            const envObj = (await envRes.json().catch(() => null)) as { id?: string } | null;
            envId = envObj?.id;
          }
        }
        if (projId && envId) {
          return { renderProjectId: projId, renderEnvironmentId: envId };
        }
      }
    } catch {
      // Scoped keys without /projects permission can still provision standalone services cleanly.
    }

    return {};
  }

  return {
    provider: "render",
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
      const res = await providerFetch(fetchImpl, `${RENDER_API}/owners?limit=1`, {
        headers: bearerHeaders(creds.token),
      });
      if (res.ok) {
        const rows = (await res.json()) as Array<{
          owner?: { id?: string; name?: string; email?: string };
        }>;
        const owner = rows[0]?.owner;
        return {
          ok: true,
          externalAccountId: owner?.id ?? undefined,
          accountLabel: owner?.name ?? owner?.email ?? "Render workspace",
        };
      }
      // Scoped API keys may only allow /services read without /owners read.
      const svcRes = await providerFetch(fetchImpl, `${RENDER_API}/services?limit=1`, {
        headers: bearerHeaders(creds.token),
      });
      if (!svcRes.ok) {
        return { ok: false, message: `Render API returned ${svcRes.status}` };
      }
      const svcRows = (await svcRes.json().catch(() => [])) as Array<{
        service?: { ownerId?: string };
      }>;
      const ownerId = svcRows[0]?.service?.ownerId;
      return {
        ok: true,
        externalAccountId: ownerId ?? undefined,
        accountLabel: "Render (scoped key)",
      };
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      const res = await providerFetch(fetchImpl, `${RENDER_API}/services?limit=50`, {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) throw new Error(`Render listResources failed (${res.status})`);
      const rows = (await res.json()) as Array<{
        service?: {
          id: string;
          name: string;
          type?: string;
          suspended?: string;
          ownerId?: string;
          environmentId?: string;
          repo?: string;
          serviceDetails?: { url?: string; region?: string };
        };
      }>;

      const out: SyncedService[] = rows
        .map((r) => r.service)
        .filter((s): s is NonNullable<typeof s> => Boolean(s?.id))
        .map((svc) => ({
          externalId: svc.id,
          name: svc.name,
          kind:
            svc.type === "static_site"
              ? "frontend"
              : svc.type === "background_worker" || svc.type === "cron_job"
                ? "worker"
                : "api",
          url: svc.serviceDetails?.url ?? null,
          region: svc.serviceDetails?.region ?? null,
          status: svc.suspended === "suspended" ? "down" : "healthy",
          metadata: {
            type: svc.type ?? null,
            resourceType: "service",
            ownerId: svc.ownerId ?? null,
            renderEnvironmentId: svc.environmentId ?? null,
            repo: svc.repo ?? null,
          },
        }));

      // Also discover Render Managed Postgres and Render Key Value (Redis) instances (best-effort)
      const [pgRes, kvRes] = await Promise.allSettled([
        providerFetch(fetchImpl, `${RENDER_API}/postgres?limit=50`, {
          headers: bearerHeaders(creds.token),
        }),
        providerFetch(fetchImpl, `${RENDER_API}/key-value?limit=50`, {
          headers: bearerHeaders(creds.token),
        }),
      ]);

      if (pgRes.status === "fulfilled" && pgRes.value.ok) {
        const pgRows = (await pgRes.value.json().catch(() => [])) as Array<{
          postgres?: {
            id?: string;
            name?: string;
            region?: string;
            status?: string;
            ownerId?: string;
            environmentId?: string;
            version?: string;
          };
          id?: string;
          name?: string;
          region?: string;
          status?: string;
          ownerId?: string;
          environmentId?: string;
          version?: string;
        }>;
        for (const r of pgRows) {
          const pg = r.postgres ?? r;
          if (!pg?.id) continue;
          out.push({
            externalId: pg.id,
            name: pg.name ?? pg.id,
            kind: "database",
            url: `https://dashboard.render.com/d/${pg.id}`,
            region: pg.region ?? null,
            status: pg.status === "available" ? "healthy" : pg.status === "suspended" ? "down" : "unknown",
            metadata: {
              resourceType: "postgres",
              ownerId: pg.ownerId ?? null,
              renderEnvironmentId: pg.environmentId ?? null,
              pgVersion: pg.version ?? null,
            },
          });
        }
      }

      if (kvRes.status === "fulfilled" && kvRes.value.ok) {
        const kvRows = (await kvRes.value.json().catch(() => [])) as Array<{
          keyValue?: {
            id?: string;
            name?: string;
            region?: string;
            status?: string;
            ownerId?: string;
            environmentId?: string;
          };
          id?: string;
          name?: string;
          region?: string;
          status?: string;
          ownerId?: string;
          environmentId?: string;
        }>;
        for (const r of kvRows) {
          const kv = r.keyValue ?? r;
          if (!kv?.id) continue;
          out.push({
            externalId: kv.id,
            name: kv.name ?? kv.id,
            kind: "cache",
            url: `https://dashboard.render.com/r/${kv.id}`,
            region: kv.region ?? null,
            status: kv.status === "available" ? "healthy" : kv.status === "suspended" ? "down" : "unknown",
            metadata: {
              resourceType: "key_value",
              ownerId: kv.ownerId ?? null,
              renderEnvironmentId: kv.environmentId ?? null,
            },
          });
        }
      }

      return out;
    },

    async listDeployments(
      creds: ConnectorCredentials,
      options,
    ): Promise<SyncedDeployment[]> {
      const limit = Math.min(options?.limit ?? 15, 50);
      const serviceId = options?.resourceId;
      if (!serviceId) {
        const services = await this.listResources(creds);
        const first = services[0];
        if (!first) return [];
        return this.listDeployments(creds, { resourceId: first.externalId, limit });
      }
      const res = await providerFetch(
        fetchImpl,
        `${RENDER_API}/services/${encodeURIComponent(serviceId)}/deploys?limit=${limit}`,
        { headers: bearerHeaders(creds.token) },
      );
      if (!res.ok) return [];
      const rows = (await res.json()) as Array<{
        deploy?: {
          id: string;
          status?: string;
          createdAt?: string;
          finishedAt?: string;
          commit?: { id?: string; message?: string };
        };
      }>;

      return rows
        .map((r) => r.deploy)
        .filter((d): d is NonNullable<typeof d> => Boolean(d?.id))
        .map((d) => ({
          externalDeploymentId: d.id,
          serviceExternalId: serviceId,
          commitSha: d.commit?.id ?? null,
          commitMessage: d.commit?.message?.split("\n")[0] ?? null,
          branch: null,
          environment: "production",
          status: mapRenderStatus(d.status),
          url: null,
          preview: false,
          startedAt: safeIsoDate(d.createdAt),
          finishedAt: d.finishedAt ? safeIsoDate(d.finishedAt) : null,
          metadata: { rawStatus: d.status ?? null },
        }));
    },

    async tailLogs(
      creds: ConnectorCredentials,
      options,
    ): Promise<ConnectorLogEntry[]> {
      const services = await this.listResources(creds);
      const ownerId = services.find((s) => typeof s.metadata.ownerId === "string")?.metadata
        .ownerId as string | undefined;
      if (!ownerId) return [];
      const limit = Math.min(options?.limit ?? 40, 100);
      const res = await providerFetch(
        fetchImpl,
        `${RENDER_API}/logs?ownerId=${encodeURIComponent(ownerId)}&limit=${limit}&direction=backward`,
        { headers: bearerHeaders(creds.token) },
      );
      if (!res.ok) return [];
      const data = (await res.json()) as {
        logs?: Array<{
          id?: string;
          timestamp?: string;
          message?: string;
          labels?: Array<{ name?: string; value?: string }>;
        }>;
      };
      return (data.logs ?? []).map((entry, idx) => {
        const levelLabel = entry.labels?.find((l) => l.name === "level")?.value?.toLowerCase();
        return {
          id: entry.id ?? `render-log-${idx}`,
          timestamp: entry.timestamp ?? new Date().toISOString(),
          level: levelLabel === "error" ? "error" : levelLabel === "warn" ? "warn" : "info",
          serviceName: "render",
          deploymentId: null,
          message: entry.message ?? "",
        };
      });
    },

    async getDeploymentStatus(creds, options) {
      if (!options.resourceId) return null;
      const res = await providerFetch(
        fetchImpl,
        `${RENDER_API}/services/${encodeURIComponent(options.resourceId)}/deploys?limit=1`,
        { headers: bearerHeaders(creds.token) },
      );
      if (!res.ok) return null;
      const rows = (await res.json().catch(() => [])) as Array<{
        deploy?: { id?: string; status?: string };
      }>;
      const latest = rows[0]?.deploy;
      if (!latest?.id) return null;
      return {
        deploymentId: latest.id,
        status: mapRenderStatus(latest.status),
        rawStatus: latest.status ?? null,
      };
    },

    async dryRun(_creds, action, payload) {
      return defaultDryRun("Render", action, payload);
    },

    async syncEnvVars(creds, externalId, vars) {
      const entries = Object.entries(vars);
      if (entries.length === 0) return { ok: true, syncedCount: 0 };
      // Upsert per-key via PUT /v1/services/:id/env-vars/:key so unrelated live env vars are preserved.
      for (const [key, value] of entries) {
        const res = await providerFetch(
          fetchImpl,
          `${RENDER_API}/services/${encodeURIComponent(externalId)}/env-vars/${encodeURIComponent(key)}`,
          {
            method: "PUT",
            headers: bearerHeaders(creds.token, { "Content-Type": "application/json" }),
            body: JSON.stringify({ value }),
          },
        );
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          return {
            ok: false,
            syncedCount: 0,
            message: `Render env sync failed for ${key} (${res.status}): ${text.slice(0, 180)}`,
          };
        }
      }
      return { ok: true, syncedCount: entries.length };
    },

    async listEnvVars(creds, externalId, metadata) {
      if (!externalId || externalId.startsWith("draft:")) {
        return { ok: true, items: [] };
      }
      const resourceType =
        typeof metadata?.resourceType === "string"
          ? metadata.resourceType
          : externalId.startsWith("dpg-")
            ? "postgres"
            : externalId.startsWith("red-") || externalId.startsWith("kv-")
              ? "key_value"
              : "service";

      if (resourceType === "postgres") {
        const res = await providerFetch(
          fetchImpl,
          `${RENDER_API}/postgres/${encodeURIComponent(externalId)}/connection-info`,
          { headers: bearerHeaders(creds.token) },
        );
        if (!res.ok) {
          return { ok: false, items: [], message: `Render Postgres connection-info failed (${res.status}).` };
        }
        const info = (await res.json().catch(() => ({}))) as {
          externalConnectionString?: string;
          internalConnectionString?: string;
        };
        const items: ConnectorEnvVar[] = [];
        if (info.externalConnectionString) {
          items.push({ key: "DATABASE_URL", value: info.externalConnectionString, isSecret: true, readOnly: true });
        }
        if (info.internalConnectionString) {
          items.push({ key: "DATABASE_INTERNAL_URL", value: info.internalConnectionString, isSecret: true, readOnly: true });
        }
        return { ok: true, items };
      }

      if (resourceType === "key_value") {
        const res = await providerFetch(
          fetchImpl,
          `${RENDER_API}/key-value/${encodeURIComponent(externalId)}/connection-info`,
          { headers: bearerHeaders(creds.token) },
        );
        if (!res.ok) {
          return { ok: false, items: [], message: `Render Key Value connection-info failed (${res.status}).` };
        }
        const info = (await res.json().catch(() => ({}))) as {
          externalConnectionString?: string;
          internalConnectionString?: string;
        };
        const items: ConnectorEnvVar[] = [];
        if (info.externalConnectionString) {
          items.push({ key: "REDIS_URL", value: info.externalConnectionString, isSecret: true, readOnly: true });
        }
        if (info.internalConnectionString) {
          items.push({ key: "REDIS_INTERNAL_URL", value: info.internalConnectionString, isSecret: true, readOnly: true });
        }
        return { ok: true, items };
      }

      const res = await providerFetch(
        fetchImpl,
        `${RENDER_API}/services/${encodeURIComponent(externalId)}/env-vars?limit=100`,
        { headers: bearerHeaders(creds.token) },
      );
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return {
          ok: false,
          items: [],
          message: `Render env var read failed (${res.status}): ${text.slice(0, 180)}`,
        };
      }
      const rows = (await res.json().catch(() => [])) as Array<{
        envVar?: { key?: string; value?: string };
        key?: string;
        value?: string;
      }>;
      const items: ConnectorEnvVar[] = rows
        .map((r) => r.envVar ?? r)
        .filter((e): e is { key: string; value?: string } => Boolean(e?.key))
        .map((e) => ({
          key: e.key,
          value: typeof e.value === "string" ? e.value : "",
          isSecret: isLikelySecretKey(e.key),
        }))
        .sort((a, b) => a.key.localeCompare(b.key));
      return { ok: true, items };
    },

    async deleteEnvVar(creds, externalId, key) {
      if (!externalId || externalId.startsWith("draft:")) {
        return { ok: true };
      }
      const res = await providerFetch(
        fetchImpl,
        `${RENDER_API}/services/${encodeURIComponent(externalId)}/env-vars/${encodeURIComponent(key)}`,
        {
          method: "DELETE",
          headers: bearerHeaders(creds.token),
        },
      );
      if (!res.ok && res.status !== 404) {
        const text = await res.text().catch(() => "");
        return {
          ok: false,
          message: `Render env var deletion failed (${res.status}): ${text.slice(0, 180)}`,
        };
      }
      return { ok: true };
    },

    async destroy(creds, externalId, metadata) {
      if (!externalId || externalId.startsWith("draft:")) {
        return { ok: true, summary: "Removed draft Render resource." };
      }
      const resourceType =
        typeof metadata?.resourceType === "string"
          ? metadata.resourceType
          : externalId.startsWith("dpg-")
            ? "postgres"
            : externalId.startsWith("red-") || externalId.startsWith("kv-")
              ? "key_value"
              : "service";
      const path =
        resourceType === "postgres"
          ? `/postgres/${encodeURIComponent(externalId)}`
          : resourceType === "key_value"
            ? `/key-value/${encodeURIComponent(externalId)}`
            : `/services/${encodeURIComponent(externalId)}`;
      const res = await providerFetch(fetchImpl, `${RENDER_API}${path}`, {
        method: "DELETE",
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok && res.status !== 404) {
        const text = await res.text().catch(() => "");
        return {
          ok: false,
          summary: `Render resource deletion failed (${res.status}): ${text.slice(0, 180)}`,
        };
      }
      return { ok: true, summary: `Deleted Render ${resourceType.replace("_", " ")} ${externalId}.` };
    },

    async deploy(creds, input) {
      if (input.envVars && Object.keys(input.envVars).length > 0 && this.syncEnvVars) {
        const envRes = await this.syncEnvVars(creds, input.externalId, input.envVars);
        if (!envRes.ok) {
          return { ok: false, summary: envRes.message ?? "Render env sync failed." };
        }
      }
      const res = await providerFetch(
        fetchImpl,
        `${RENDER_API}/services/${encodeURIComponent(input.externalId)}/deploys`,
        {
          method: "POST",
          headers: bearerHeaders(creds.token, { "Content-Type": "application/json" }),
          body: JSON.stringify({ clearCache: "do_not_clear" }),
        },
      );
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return {
          ok: false,
          summary: `Render deploy trigger failed (${res.status}): ${text.slice(0, 180)}`,
        };
      }
      const dep = (await res.json()) as { id?: string; status?: string };
      return {
        ok: true,
        externalDeploymentId: dep.id,
        status: mapRenderStatus(dep.status ?? "build_in_progress"),
        summary: `Triggered Render deploy ${dep.id ?? input.name}.`,
      };
    },

    async provision(creds, input) {
      let ownerId = typeof input.extra?.ownerId === "string" ? input.extra.ownerId : undefined;
      if (!ownerId) {
        const ownRes = await providerFetch(fetchImpl, `${RENDER_API}/owners?limit=1`, {
          headers: bearerHeaders(creds.token),
        });
        if (ownRes.ok) {
          const rows = (await ownRes.json()) as Array<{ owner?: { id?: string } }>;
          ownerId = rows[0]?.owner?.id;
        }
      }
      if (!ownerId) {
        return {
          ok: false,
          message: "Could not resolve Render ownerId. Confirm your Render API key has workspace access.",
        };
      }

      const desiredProjectName =
        (typeof input.extra?.projectName === "string" && input.extra.projectName.trim()) ||
        input.name;
      const { renderProjectId, renderEnvironmentId } =
        await resolveOrCreateRenderEnvironment(
          creds.token,
          ownerId,
          desiredProjectName,
          input.extra,
        );

      // Managed Render PostgreSQL inside the shared Render project environment
      if (input.kind === "database") {
        const createPg = (plan: string) =>
          providerFetch(fetchImpl, `${RENDER_API}/postgres`, {
            method: "POST",
            headers: bearerHeaders(creds.token, { "Content-Type": "application/json" }),
            body: JSON.stringify({
              name: input.name,
              ownerId,
              version: "16",
              plan,
              region: input.region || "oregon",
              ...(renderEnvironmentId ? { environmentId: renderEnvironmentId } : {}),
            }),
          });

        let pgRes = await createPg("free");
        if (!pgRes.ok && pgRes.status === 400) {
          pgRes = await createPg("basic_256mb");
        }
        if (!pgRes.ok) {
          const text = await pgRes.text().catch(() => "");
          return {
            ok: false,
            message: `Render Postgres creation failed (${pgRes.status}): ${text.slice(0, 220)}`,
          };
        }
        const pg = (await pgRes.json()) as {
          id?: string;
          name?: string;
          region?: string;
          version?: string;
        };
        if (!pg?.id) {
          return { ok: false, message: "Render Postgres API returned an unexpected payload." };
        }

        const outputs: Record<string, string> = {};
        try {
          const connRes = await providerFetch(
            fetchImpl,
            `${RENDER_API}/postgres/${encodeURIComponent(pg.id)}/connection-info`,
            { headers: bearerHeaders(creds.token) },
          );
          if (connRes.ok) {
            const info = (await connRes.json().catch(() => ({}))) as {
              externalConnectionString?: string;
              internalConnectionString?: string;
            };
            const primary =
              info.externalConnectionString ?? info.internalConnectionString ?? "";
            if (primary) {
              outputs.DATABASE_URL = primary;
              outputs.DIRECT_URL = primary;
            }
            if (info.internalConnectionString) {
              outputs.DATABASE_INTERNAL_URL = info.internalConnectionString;
            }
          }
        } catch {
          // Connection info may become available shortly after Postgres finishes booting
        }

        return {
          ok: true,
          externalId: pg.id,
          name: pg.name ?? input.name,
          url: `https://dashboard.render.com/d/${pg.id}`,
          region: pg.region ?? input.region ?? "oregon",
          outputs,
          metadata: {
            resourceType: "postgres",
            ownerId,
            pgVersion: pg.version ?? "16",
            ...(renderProjectId ? { renderProjectId } : {}),
            ...(renderEnvironmentId ? { renderEnvironmentId } : {}),
          },
        };
      }

      // Managed Render Key Value (Valkey / Redis) inside the shared Render project environment
      if (input.kind === "cache") {
        const createKv = (plan: string) =>
          providerFetch(fetchImpl, `${RENDER_API}/key-value`, {
            method: "POST",
            headers: bearerHeaders(creds.token, { "Content-Type": "application/json" }),
            body: JSON.stringify({
              name: input.name,
              ownerId,
              plan,
              region: input.region || "oregon",
              ...(renderEnvironmentId ? { environmentId: renderEnvironmentId } : {}),
            }),
          });

        let kvRes = await createKv("free");
        if (!kvRes.ok && kvRes.status === 400) {
          kvRes = await createKv("starter");
        }
        if (!kvRes.ok) {
          const text = await kvRes.text().catch(() => "");
          return {
            ok: false,
            message: `Render Key Value creation failed (${kvRes.status}): ${text.slice(0, 220)}`,
          };
        }
        const kv = (await kvRes.json()) as {
          id?: string;
          name?: string;
          region?: string;
        };
        if (!kv?.id) {
          return { ok: false, message: "Render Key Value API returned an unexpected payload." };
        }

        const outputs: Record<string, string> = {};
        try {
          const connRes = await providerFetch(
            fetchImpl,
            `${RENDER_API}/key-value/${encodeURIComponent(kv.id)}/connection-info`,
            { headers: bearerHeaders(creds.token) },
          );
          if (connRes.ok) {
            const info = (await connRes.json().catch(() => ({}))) as {
              externalConnectionString?: string;
              internalConnectionString?: string;
            };
            const primary =
              info.externalConnectionString ?? info.internalConnectionString ?? "";
            if (primary) outputs.REDIS_URL = primary;
            if (info.internalConnectionString) {
              outputs.REDIS_INTERNAL_URL = info.internalConnectionString;
            }
          }
        } catch {
          // Non-fatal
        }

        return {
          ok: true,
          externalId: kv.id,
          name: kv.name ?? input.name,
          url: `https://dashboard.render.com/r/${kv.id}`,
          region: kv.region ?? input.region ?? "oregon",
          outputs,
          metadata: {
            resourceType: "key_value",
            ownerId,
            ...(renderProjectId ? { renderProjectId } : {}),
            ...(renderEnvironmentId ? { renderEnvironmentId } : {}),
          },
        };
      }

      if (!input.repoFullName || !input.repoFullName.includes("/")) {
        return {
          ok: false,
          message: "Render provisioning requires a GitHub repository (owner/repo).",
        };
      }

      const renderType =
        input.kind === "worker"
          ? "background_worker"
          : input.kind === "frontend"
            ? "static_site"
            : "web_service";

      const envVars = Object.entries(input.envVars ?? {}).map(([key, value]) => ({
        key,
        value,
      }));

      const combinedBuildCommand =
        input.installCommand && input.buildCommand
          ? input.buildCommand.includes(input.installCommand)
            ? input.buildCommand
            : `${input.installCommand} && ${input.buildCommand}`
          : input.buildCommand ||
            (input.installCommand ? `${input.installCommand} && npm run build` : "npm install && npm run build");

      const serviceDetails: Record<string, unknown> =
        renderType === "static_site"
          ? {
              buildCommand: combinedBuildCommand,
              publishPath: input.outputDirectory || "dist",
            }
          : {
              runtime: "node",
              region: input.region || "oregon",
              plan: "starter",
              envSpecificDetails: {
                buildCommand: combinedBuildCommand,
                startCommand: input.startCommand || "npm start",
              },
            };

      const res = await providerFetch(fetchImpl, `${RENDER_API}/services`, {
        method: "POST",
        headers: bearerHeaders(creds.token, { "Content-Type": "application/json" }),
        body: JSON.stringify({
          type: renderType,
          name: input.name,
          ownerId,
          ...(renderEnvironmentId ? { environmentId: renderEnvironmentId } : {}),
          repo: `https://github.com/${input.repoFullName}`,
          branch: input.branch || "main",
          rootDir:
            input.rootDirectory && input.rootDirectory !== "."
              ? input.rootDirectory
              : undefined,
          autoDeploy: "yes",
          envVars,
          serviceDetails,
        }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return {
          ok: false,
          message: `Render service creation failed (${res.status}): ${text.slice(0, 220)}`,
        };
      }
      const created = (await res.json()) as {
        service?: {
          id: string;
          name: string;
          serviceDetails?: { url?: string; region?: string };
        };
        deployId?: string;
      };
      const svc = created.service;
      if (!svc?.id) {
        return { ok: false, message: "Render API returned an unexpected service payload." };
      }
      const liveUrl = svc.serviceDetails?.url ?? `https://${svc.name.toLowerCase().replace(/[^a-z0-9-]/g, "-")}.onrender.com`;
      return {
        ok: true,
        externalId: svc.id,
        name: svc.name,
        url: liveUrl,
        region: svc.serviceDetails?.region ?? input.region ?? "oregon",
        outputs: {
          PUBLIC_URL: liveUrl,
          API_URL: liveUrl,
        },
        deployment: created.deployId
          ? {
              externalDeploymentId: created.deployId,
              serviceExternalId: svc.id,
              commitSha: null,
              commitMessage: `Provisioned & deployed ${svc.name} from Stepfield`,
              branch: input.branch || "main",
              environment: "production",
              status: "building",
              url: liveUrl,
              preview: false,
              startedAt: new Date(),
              finishedAt: null,
              metadata: { ownerId },
            }
          : undefined,
        metadata: {
          type: renderType,
          resourceType: "service",
          ownerId,
          repo: input.repoFullName,
          ...(renderProjectId ? { renderProjectId } : {}),
          ...(renderEnvironmentId ? { renderEnvironmentId } : {}),
        },
      };
    },

    async execute(creds, action, payload) {
      if (action === "deployment:rollback") {
        const serviceId = String(payload.serviceId ?? payload.projectId ?? "");
        const deployId = String(payload.targetDeploymentId ?? "");
        if (!serviceId || !deployId) {
          return { ok: false, summary: "Missing serviceId or targetDeploymentId for Render rollback." };
        }
        const res = await providerFetch(
          fetchImpl,
          `${RENDER_API}/services/${encodeURIComponent(serviceId)}/rollback`,
          {
            method: "POST",
            headers: bearerHeaders(creds.token, { "Content-Type": "application/json" }),
            body: JSON.stringify({ deployId }),
          },
        );
        if (!res.ok) {
          const text = await res.text().catch(() => "");
          return { ok: false, summary: `Render rollback failed (${res.status}): ${text.slice(0, 180)}` };
        }
        return {
          ok: true,
          summary: `Rolled back Render service ${serviceId} to ${deployId}.`,
          externalActionId: deployId,
        };
      }
      return defaultExecute("Render", action);
    },

    verifyWebhook(rawBody, signatureHeader, secret) {
      if (!signatureHeader || !secret) return false;
      const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
      const a = Buffer.from(signatureHeader.replace(/^sha256=/, ""));
      const b = Buffer.from(expected);
      return a.length === b.length && timingSafeEqual(a, b);
    },
  };
}

export function createRailwayConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  async function gql<T>(
    token: string,
    query: string,
    variables?: Record<string, unknown>,
  ): Promise<T> {
    const res = await providerFetch(fetchImpl, RAILWAY_GQL, {
      method: "POST",
      headers: bearerHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify(variables ? { query, variables } : { query }),
    });
    if (!res.ok) {
      throw new Error(`Railway GraphQL API returned ${res.status}`);
    }
    const payload = (await res.json()) as {
      data?: T;
      errors?: Array<{ message?: string }>;
    };
    if (payload.errors?.length) {
      throw new Error(payload.errors[0]?.message ?? "Railway GraphQL query failed.");
    }
    return payload.data as T;
  }

  interface RailwayProjectNode {
    id: string;
    name: string;
    services?: { edges?: Array<{ node: { id: string; name: string } }> };
  }

  function pushProjectServices(out: Map<string, SyncedService>, project: RailwayProjectNode) {
    const inner = project.services?.edges ?? [];
    if (inner.length === 0) {
      if (!out.has(project.id)) {
        out.set(project.id, {
          externalId: project.id,
          name: project.name,
          kind: "api",
          url: null,
          region: null,
          status: "healthy",
          metadata: { projectId: project.id, projectName: project.name },
        });
      }
      return;
    }
    for (const sEdge of inner) {
      out.set(sEdge.node.id, {
        externalId: sEdge.node.id,
        name: `${project.name} / ${sEdge.node.name}`,
        kind: inferRailwayKind(sEdge.node.name),
        url: null,
        region: null,
        status: "healthy",
        metadata: {
          projectId: project.id,
          projectName: project.name,
          serviceName: sEdge.node.name,
        },
      });
    }
  }

  async function discoverProjects(token: string): Promise<{
    projects: RailwayProjectNode[];
    lastError: Error | null;
    sawNotAuthorized: boolean;
  }> {
    const byId = new Map<string, RailwayProjectNode>();
    let lastError: Error | null = null;
    let sawNotAuthorized = false;
    let anySucceeded = false;

    const noteErr = (err: unknown) => {
      const e = err instanceof Error ? err : new Error(String(err));
      lastError = e;
      if (/not authorized|unauthorized|forbidden/i.test(e.message)) {
        sawNotAuthorized = true;
      }
    };

    // 1. Workspace-scoped OAuth (`workspace:viewer` / `workspace:member`)
    try {
      const meData = await gql<{
        me?: { workspaces?: Array<{ id: string; name?: string }> };
      }>(token, "query { me { workspaces { id name } } }");
      const workspaces = meData.me?.workspaces ?? [];
      if (workspaces.length > 0) {
        for (const ws of workspaces.slice(0, 10)) {
          try {
            const wsData = await gql<{
              workspace?: { projects?: { edges?: Array<{ node: RailwayProjectNode }> } };
            }>(
              token,
              "query ($workspaceId: String!) { workspace(workspaceId: $workspaceId) { projects(first: 30) { edges { node { id name services(first: 30) { edges { node { id name } } } } } } } }",
              { workspaceId: ws.id },
            );
            anySucceeded = true;
            for (const pEdge of wsData.workspace?.projects?.edges ?? []) {
              if (pEdge.node?.id) byId.set(pEdge.node.id, pEdge.node);
            }
          } catch (err) {
            noteErr(err);
          }
        }
      }
    } catch (err) {
      noteErr(err);
    }

    // 2. Project-scoped OAuth (`project:viewer` / `project:member`)
    try {
      const extData = await gql<{
        externalWorkspaces?: Array<{
          id: string;
          projects?: Array<{ id: string; name: string }>;
        }>;
      }>(token, "query { externalWorkspaces { id name projects { id name } } }");
      anySucceeded = true;
      for (const ws of extData.externalWorkspaces ?? []) {
        for (const proj of ws.projects ?? []) {
          if (byId.has(proj.id)) continue;
          try {
            const detail = await gql<{ project?: RailwayProjectNode }>(
              token,
              "query ($id: String!) { project(id: $id) { id name services(first: 30) { edges { node { id name } } } } }",
              { id: proj.id },
            );
            byId.set(proj.id, detail.project ?? { id: proj.id, name: proj.name });
          } catch {
            byId.set(proj.id, { id: proj.id, name: proj.name });
          }
        }
      }
    } catch (err) {
      noteErr(err);
    }

    // 3. Account/personal API token fallback (`projects(first: 30)`)
    if (byId.size === 0) {
      try {
        const data = await gql<{
          projects?: { edges?: Array<{ node: RailwayProjectNode }> };
        }>(
          token,
          "query { projects(first: 30) { edges { node { id name services(first: 30) { edges { node { id name } } } } } } }",
        );
        anySucceeded = true;
        for (const pEdge of data.projects?.edges ?? []) {
          if (pEdge.node?.id) byId.set(pEdge.node.id, pEdge.node);
        }
      } catch (err) {
        noteErr(err);
      }
    }

    return {
      projects: Array.from(byId.values()),
      lastError: anySucceeded ? null : lastError,
      sawNotAuthorized: !anySucceeded && sawNotAuthorized,
    };
  }

  return {
    provider: "railway",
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
      try {
        const data = await gql<{
          me?: { id?: string; name?: string; email?: string };
        }>(creds.token, "query { me { id name email } }");
        return {
          ok: true,
          externalAccountId: data.me?.id ?? undefined,
          accountLabel: data.me?.name ?? data.me?.email ?? "Railway workspace",
        };
      } catch {
        // Project/workspace OAuth or scoped tokens may not expose `me`; try
        // externalWorkspaces first, then projects. Never emit a shared constant ID.
        try {
          const wsData = await gql<{
            externalWorkspaces?: Array<{ id?: string; name?: string }>;
          }>(creds.token, "query { externalWorkspaces { id name } }");
          const ws = wsData.externalWorkspaces?.[0];
          if (ws?.id) {
            return {
              ok: true,
              externalAccountId: `ws:${ws.id}`,
              accountLabel: ws.name ?? "Railway workspace",
            };
          }
        } catch {
          // Fall through to projects query.
        }
        try {
          const data = await gql<{
            projects?: { edges?: Array<{ node?: { id: string; name: string } }> };
          }>(creds.token, "query { projects(first: 1) { edges { node { id name } } } }");
          const first = data.projects?.edges?.[0]?.node;
          return {
            ok: true,
            externalAccountId: first?.id ? `proj:${first.id}` : undefined,
            accountLabel: first?.name ?? "Railway (scoped token)",
          };
        } catch (err) {
          return {
            ok: false,
            message: err instanceof Error ? err.message : "Could not verify Railway token.",
          };
        }
      }
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      const { projects, lastError, sawNotAuthorized } = await discoverProjects(creds.token);
      if (sawNotAuthorized) {
        throw new Error(
          "Railway connection is missing workspace/project read scopes. Click Update credentials to reconnect Railway and select a workspace or project.",
        );
      }
      if (lastError && projects.length === 0) {
        throw lastError;
      }
      const services = new Map<string, SyncedService>();
      for (const proj of projects) {
        pushProjectServices(services, proj);
      }
      return Array.from(services.values());
    },

    async listDeployments(creds: ConnectorCredentials): Promise<SyncedDeployment[]> {
      try {
        const { projects } = await discoverProjects(creds.token);
        const deps: SyncedDeployment[] = [];
        for (const proj of projects.slice(0, 10)) {
          try {
            const data = await gql<{
              project?: {
                deployments?: {
                  edges?: Array<{
                    node: {
                      id: string;
                      status?: string;
                      createdAt?: string;
                      staticUrl?: string | null;
                      serviceId?: string | null;
                    };
                  }>;
                };
              };
            }>(
              creds.token,
              "query ($id: String!) { project(id: $id) { deployments(first: 5) { edges { node { id status createdAt staticUrl serviceId } } } } }",
              { id: proj.id },
            );
            for (const dEdge of data.project?.deployments?.edges ?? []) {
              const d = dEdge.node;
              deps.push({
                externalDeploymentId: d.id,
                serviceExternalId: d.serviceId ?? proj.id,
                commitSha: null,
                commitMessage: null,
                branch: null,
                environment: "production",
                status: mapRailwayStatus(d.status),
                url: d.staticUrl ? `https://${d.staticUrl}` : null,
                preview: false,
                startedAt: safeIsoDate(d.createdAt),
                finishedAt: null,
                metadata: { projectId: proj.id, rawStatus: d.status ?? null },
              });
            }
          } catch {
            // Skip individual project errors cleanly.
          }
        }
        return deps;
      } catch {
        return [];
      }
    },

    async tailLogs(
      creds: ConnectorCredentials,
      options,
    ): Promise<ConnectorLogEntry[]> {
      const limit = Math.min(options?.limit ?? 40, 100);
      const mapSeverity = (sev?: string | null): "info" | "warn" | "error" => {
        const s = (sev ?? "").toUpperCase();
        if (s.includes("ERR") || s.includes("FATAL") || s.includes("CRIT")) return "error";
        if (s.includes("WARN")) return "warn";
        return "info";
      };

      const fetchLogsForDeployment = async (
        deploymentId: string,
        serviceLabel: string,
      ): Promise<ConnectorLogEntry[]> => {
        const out: ConnectorLogEntry[] = [];
        const half = Math.max(10, Math.ceil(limit / 2));

        const [buildRes, runtimeRes] = await Promise.allSettled([
          gql<{
            buildLogs?: Array<{
              timestamp?: string;
              message?: string;
              severity?: string | null;
            }>;
          }>(
            creds.token,
            "query ($deploymentId: String!, $limit: Int) { buildLogs(deploymentId: $deploymentId, limit: $limit) { timestamp message severity } }",
            { deploymentId, limit: half },
          ),
          gql<{
            deploymentLogs?: Array<{
              timestamp?: string;
              message?: string;
              severity?: string | null;
            }>;
          }>(
            creds.token,
            "query ($deploymentId: String!, $limit: Int) { deploymentLogs(deploymentId: $deploymentId, limit: $limit) { timestamp message severity } }",
            { deploymentId, limit: half },
          ),
        ]);

        if (buildRes.status === "fulfilled") {
          for (const [idx, row] of (buildRes.value.buildLogs ?? []).entries()) {
            const msg = (row.message ?? "").trim();
            if (!msg) continue;
            out.push({
              id: `rw-build-${deploymentId}-${idx}`,
              timestamp: row.timestamp ?? new Date().toISOString(),
              level: mapSeverity(row.severity),
              serviceName: serviceLabel,
              deploymentId,
              message: `[build] ${msg}`,
            });
          }
        }

        if (runtimeRes.status === "fulfilled") {
          for (const [idx, row] of (runtimeRes.value.deploymentLogs ?? []).entries()) {
            const msg = (row.message ?? "").trim();
            if (!msg) continue;
            out.push({
              id: `rw-run-${deploymentId}-${idx}`,
              timestamp: row.timestamp ?? new Date().toISOString(),
              level: mapSeverity(row.severity),
              serviceName: serviceLabel,
              deploymentId,
              message: `[runtime] ${msg}`,
            });
          }
        }

        return out;
      };

      const isRealDeploymentId = (id?: string | null): id is string =>
        Boolean(id && !id.startsWith("rw-init-") && !id.startsWith("rw-") && !id.startsWith("sf-"));

      try {
        if (isRealDeploymentId(options?.deploymentId)) {
          return await fetchLogsForDeployment(
            options.deploymentId,
            options.resourceId ?? "railway",
          );
        }

        if (options?.resourceId && !options.resourceId.startsWith("draft:")) {
          const depData = await gql<{
            deployments?: {
              edges?: Array<{ node: { id: string; status?: string } }>;
            };
          }>(
            creds.token,
            "query ($serviceId: String!) { deployments(input: { serviceId: $serviceId }, first: 2) { edges { node { id status } } } }",
            { serviceId: options.resourceId },
          );
          const latestDep = depData.deployments?.edges?.[0]?.node;
          if (latestDep?.id) {
            return await fetchLogsForDeployment(latestDep.id, options.resourceId);
          }
          return [];
        }

        // Workspace-wide fallback: fetch latest deployment logs from up to 3 Railway projects
        const { projects } = await discoverProjects(creds.token);
        const allLogs: ConnectorLogEntry[] = [];
        for (const proj of projects.slice(0, 3)) {
          try {
            const data = await gql<{
              project?: {
                deployments?: {
                  edges?: Array<{
                    node: { id: string; serviceId?: string | null };
                  }>;
                };
              };
            }>(
              creds.token,
              "query ($id: String!) { project(id: $id) { deployments(first: 1) { edges { node { id serviceId } } } } }",
              { id: proj.id },
            );
            const firstDep = data.project?.deployments?.edges?.[0]?.node;
            if (firstDep?.id) {
              const svcMatch = proj.services?.edges?.find(
                (e) => e.node.id === firstDep.serviceId,
              )?.node;
              const label = svcMatch ? `${proj.name} / ${svcMatch.name}` : proj.name;
              const batch = await fetchLogsForDeployment(
                firstDep.id,
                label,
              );
              allLogs.push(...batch);
            }
          } catch {
            // Skip unreadable projects cleanly
          }
        }
        return allLogs.slice(-limit);
      } catch {
        return [];
      }
    },

    async getDeploymentStatus(creds, options) {
      const isRealDeploymentId = (id?: string | null): id is string =>
        Boolean(
          id &&
            !id.startsWith("rw-init-") &&
            !id.startsWith("rw-") &&
            !id.startsWith("sf-"),
        );

      try {
        if (isRealDeploymentId(options.deploymentId)) {
          const data = await gql<{
            deployment?: { id: string; status?: string; staticUrl?: string | null };
          }>(
            creds.token,
            "query ($id: String!) { deployment(id: $id) { id status staticUrl } }",
            { id: options.deploymentId },
          );
          if (data.deployment?.id) {
            return {
              deploymentId: data.deployment.id,
              status: mapRailwayStatus(data.deployment.status),
              url: data.deployment.staticUrl ? `https://${data.deployment.staticUrl}` : null,
              rawStatus: data.deployment.status ?? null,
            };
          }
        }

        if (options.resourceId && !options.resourceId.startsWith("draft:")) {
          const depData = await gql<{
            deployments?: {
              edges?: Array<{
                node: { id: string; status?: string; staticUrl?: string | null };
              }>;
            };
          }>(
            creds.token,
            "query ($serviceId: String!) { deployments(input: { serviceId: $serviceId }, first: 1) { edges { node { id status staticUrl } } } }",
            { serviceId: options.resourceId },
          );
          const latest = depData.deployments?.edges?.[0]?.node;
          if (latest?.id) {
            return {
              deploymentId: latest.id,
              status: mapRailwayStatus(latest.status),
              url: latest.staticUrl ? `https://${latest.staticUrl}` : null,
              rawStatus: latest.status ?? null,
            };
          }
        }
        return null;
      } catch {
        return null;
      }
    },

    async dryRun(creds, action, payload) {
      if (action === "deployment:rollback") {
        const targetDeploymentId = String(payload.targetDeploymentId ?? "");
        if (!targetDeploymentId || targetDeploymentId.startsWith("rw-")) {
          return {
            ok: false,
            action,
            summary: "Missing real Railway deploymentId for rollback dry-run.",
            diff: payload,
            warnings: ["Select a completed Railway deployment with a valid deployment ID."],
          };
        }
        try {
          const data = await gql<{
            deployment?: { id: string; status?: string; staticUrl?: string | null };
          }>(
            creds.token,
            "query ($id: String!) { deployment(id: $id) { id status staticUrl } }",
            { id: targetDeploymentId },
          );
          const ready = data.deployment?.status?.toUpperCase() === "SUCCESS";
          return {
            ok: Boolean(data.deployment?.id),
            action,
            summary: data.deployment?.id
              ? `Railway deployment ${targetDeploymentId} is in state ${data.deployment.status ?? "UNKNOWN"}.`
              : `Railway deployment ${targetDeploymentId} was not found.`,
            diff: { targetDeploymentId, status: data.deployment?.status ?? null },
            warnings: ready ? [] : ["Only SUCCESS deployments are safe rollback targets."],
          };
        } catch (err) {
          return {
            ok: false,
            action,
            summary: err instanceof Error ? err.message : "Could not inspect Railway deployment.",
            diff: payload,
            warnings: ["Confirm your Railway connection has project access."],
          };
        }
      }
      return defaultDryRun("Railway", action, payload);
    },

    async syncEnvVars(creds, externalId, vars, metadata) {
      const entries = Object.entries(vars);
      if (entries.length === 0) return { ok: true, syncedCount: 0 };
      let projectId = typeof metadata?.projectId === "string" ? metadata.projectId : "";
      let environmentId =
        typeof metadata?.environmentId === "string" ? metadata.environmentId : "";
      if (!projectId) {
        const { projects } = await discoverProjects(creds.token);
        const ownerProj = projects.find((p) =>
          p.services?.edges?.some((e) => e.node.id === externalId),
        );
        if (ownerProj?.id) projectId = ownerProj.id;
      }
      if (!environmentId && projectId) {
        try {
          const detail = await gql<{
            project?: {
              environments?: { edges?: Array<{ node: { id: string; name: string } }> };
            };
          }>(
            creds.token,
            "query ($id: String!) { project(id: $id) { environments { edges { node { id name } } } } }",
            { id: projectId },
          );
          const envs = detail.project?.environments?.edges?.map((e) => e.node) ?? [];
          environmentId =
            envs.find((e) => e.name.toLowerCase() === "production")?.id ?? envs[0]?.id ?? "";
        } catch {
          // Handled below
        }
      }
      if (!projectId || !environmentId) {
        return {
          ok: false,
          syncedCount: 0,
          message: "Railway env sync requires projectId and environmentId metadata.",
        };
      }
      try {
        await gql(
          creds.token,
          "mutation ($input: VariableCollectionUpsertInput!) { variableCollectionUpsert(input: $input) }",
          {
            input: {
              projectId,
              environmentId,
              serviceId: externalId,
              variables: vars,
            },
          },
        );
        return { ok: true, syncedCount: entries.length };
      } catch (err) {
        return {
          ok: false,
          syncedCount: 0,
          message: err instanceof Error ? err.message : "Railway variable upsert failed.",
        };
      }
    },

    async listEnvVars(creds, externalId, metadata) {
      if (!externalId || externalId.startsWith("draft:")) {
        return { ok: true, items: [] };
      }
      let projectId = typeof metadata?.projectId === "string" ? metadata.projectId : "";
      let environmentId =
        typeof metadata?.environmentId === "string" ? metadata.environmentId : "";

      if (!projectId) {
        const { projects } = await discoverProjects(creds.token);
        const ownerProj = projects.find((p) =>
          p.services?.edges?.some((e) => e.node.id === externalId),
        );
        if (ownerProj?.id) projectId = ownerProj.id;
      }
      if (!environmentId && projectId) {
        try {
          const detail = await gql<{
            project?: {
              environments?: { edges?: Array<{ node: { id: string; name: string } }> };
            };
          }>(
            creds.token,
            "query ($id: String!) { project(id: $id) { environments { edges { node { id name } } } } }",
            { id: projectId },
          );
          const envs = detail.project?.environments?.edges?.map((e) => e.node) ?? [];
          environmentId =
            envs.find((e) => e.name.toLowerCase() === "production")?.id ?? envs[0]?.id ?? "";
        } catch {
          // Handled below
        }
      }

      if (!projectId || !environmentId) {
        return {
          ok: false,
          items: [],
          message: "Could not resolve Railway project or environment for this service.",
        };
      }

      try {
        const data = await gql<{ variables?: Record<string, unknown> }>(
          creds.token,
          "query ($projectId: String!, $environmentId: String!, $serviceId: String) { variables(projectId: $projectId, environmentId: $environmentId, serviceId: $serviceId) }",
          { projectId, environmentId, serviceId: externalId },
        );
        const rawVars = data.variables ?? {};
        const items: ConnectorEnvVar[] = Object.entries(rawVars)
          .filter(([key]) => !isRailwayPlatformVar(key))
          .map(([key, val]) => ({
            key,
            value: typeof val === "string" ? val : val == null ? "" : String(val),
            isSecret: isLikelySecretKey(key),
          }))
          .sort((a, b) => a.key.localeCompare(b.key));
        return { ok: true, items };
      } catch (err) {
        return {
          ok: false,
          items: [],
          message: err instanceof Error ? err.message : "Railway variable lookup failed.",
        };
      }
    },

    async deleteEnvVar(creds, externalId, key, metadata) {
      if (!externalId || externalId.startsWith("draft:")) {
        return { ok: true };
      }
      let projectId = typeof metadata?.projectId === "string" ? metadata.projectId : "";
      let environmentId =
        typeof metadata?.environmentId === "string" ? metadata.environmentId : "";
      if (!projectId) {
        const { projects } = await discoverProjects(creds.token);
        const ownerProj = projects.find((p) =>
          p.services?.edges?.some((e) => e.node.id === externalId),
        );
        if (ownerProj?.id) projectId = ownerProj.id;
      }
      if (!environmentId && projectId) {
        try {
          const detail = await gql<{
            project?: {
              environments?: { edges?: Array<{ node: { id: string; name: string } }> };
            };
          }>(
            creds.token,
            "query ($id: String!) { project(id: $id) { environments { edges { node { id name } } } } }",
            { id: projectId },
          );
          const envs = detail.project?.environments?.edges?.map((e) => e.node) ?? [];
          environmentId =
            envs.find((e) => e.name.toLowerCase() === "production")?.id ?? envs[0]?.id ?? "";
        } catch {
          // Handled below
        }
      }
      if (!projectId || !environmentId) {
        return { ok: false, message: "Could not resolve Railway project/environment to delete variable." };
      }
      try {
        await gql(
          creds.token,
          "mutation ($input: VariableDeleteInput!) { variableDelete(input: $input) }",
          {
            input: {
              projectId,
              environmentId,
              serviceId: externalId,
              name: key,
            },
          },
        );
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : "Railway variable deletion failed.",
        };
      }
    },

    async destroy(creds, externalId) {
      if (!externalId || externalId.startsWith("draft:")) {
        return { ok: true, summary: "Removed draft Railway service." };
      }
      try {
        await gql(
          creds.token,
          "mutation ($id: String!) { serviceDelete(id: $id) }",
          { id: externalId },
        );
        return { ok: true, summary: `Deleted Railway service ${externalId}.` };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Railway service deletion failed.";
        if (/not found/i.test(msg)) {
          return { ok: true, summary: `Railway service ${externalId} was already deleted.` };
        }
        return { ok: false, summary: msg };
      }
    },

    async deploy(creds, input) {
      const projectId =
        typeof input.metadata?.projectId === "string" ? input.metadata.projectId : "";
      let environmentId =
        typeof input.metadata?.environmentId === "string" ? input.metadata.environmentId : "";
      if (!environmentId && projectId) {
        try {
          const detail = await gql<{
            project?: {
              environments?: { edges?: Array<{ node: { id: string; name: string } }> };
            };
          }>(
            creds.token,
            "query ($id: String!) { project(id: $id) { environments { edges { node { id name } } } } }",
            { id: projectId },
          );
          const envs = detail.project?.environments?.edges?.map((e) => e.node) ?? [];
          environmentId =
            envs.find((e) => e.name.toLowerCase() === "production")?.id ?? envs[0]?.id ?? "";
        } catch {
          // Fall through to missing environmentId check below
        }
      }
      if (!environmentId) {
        return {
          ok: false,
          summary:
            "Railway deploy trigger could not resolve environmentId for this service. Re-sync Railway in Connections and retry.",
        };
      }
      if (input.envVars && Object.keys(input.envVars).length > 0 && projectId && this.syncEnvVars) {
        const envRes = await this.syncEnvVars(creds, input.externalId, input.envVars, {
          projectId,
          environmentId,
        });
        if (!envRes.ok) {
          return { ok: false, summary: envRes.message ?? "Railway env sync failed." };
        }
      }
      try {
        const deployRes = await gql<{ serviceInstanceDeployV2?: string | boolean }>(
          creds.token,
          "mutation ($serviceId: String!, $environmentId: String!) { serviceInstanceDeployV2(serviceId: $serviceId, environmentId: $environmentId) }",
          { serviceId: input.externalId, environmentId },
        );
        let realDeploymentId =
          typeof deployRes.serviceInstanceDeployV2 === "string" &&
          deployRes.serviceInstanceDeployV2
            ? deployRes.serviceInstanceDeployV2
            : null;
        if (!realDeploymentId) {
          try {
            const latestDep = await gql<{
              deployments?: { edges?: Array<{ node: { id: string } }> };
            }>(
              creds.token,
              "query ($serviceId: String!, $environmentId: String!) { deployments(input: { serviceId: $serviceId, environmentId: $environmentId }, first: 1) { edges { node { id } } } }",
              { serviceId: input.externalId, environmentId },
            );
            realDeploymentId = latestDep.deployments?.edges?.[0]?.node?.id ?? null;
          } catch {
            // Non-fatal
          }
        }
        return {
          ok: true,
          externalDeploymentId: realDeploymentId ?? `rw-${input.externalId}-${Date.now()}`,
          status: "building",
          summary: `Triggered Railway deploy for ${input.name}.`,
          metadata: {
            ...(projectId ? { projectId } : {}),
            environmentId,
          },
        };
      } catch (err) {
        return {
          ok: false,
          summary: err instanceof Error ? err.message : "Railway deploy trigger failed.",
        };
      }
    },

    async provision(creds, input) {
      const dockerImage =
        input.dockerImage?.trim() ||
        (typeof input.extra?.dockerImage === "string" ? input.extra.dockerImage.trim() : "");

      try {
        // 1. Resolve authorized workspaceId for Railway OAuth / workspace-scoped tokens.
        // Calling projectCreate without workspaceId returns "Not Authorized" on OAuth grants.
        let workspaceId = creds.teamId?.trim() || undefined;
        let workspaceName: string | undefined;
        let hasWorkspaceScope = Boolean(workspaceId);
        let externalProjects: Array<{ id: string; name: string; workspaceId: string }> = [];

        if (!workspaceId) {
          try {
            const meWs = await gql<{
              me?: { workspaces?: Array<{ id: string; name?: string }> };
            }>(creds.token, "query { me { workspaces { id name } } }");
            const firstWs = meWs.me?.workspaces?.[0];
            if (firstWs?.id) {
              workspaceId = firstWs.id;
              workspaceName = firstWs.name;
              hasWorkspaceScope = true;
            }
          } catch {
            // Fall through to externalWorkspaces lookup.
          }
        }

        if (!workspaceId) {
          try {
            const extWs = await gql<{
              externalWorkspaces?: Array<{
                id: string;
                name?: string;
                projects?: Array<{ id: string; name: string }>;
              }>;
            }>(creds.token, "query { externalWorkspaces { id name projects { id name } } }");
            for (const ws of extWs.externalWorkspaces ?? []) {
              if (!workspaceId && ws.id) {
                workspaceId = ws.id;
                workspaceName = ws.name;
              }
              for (const p of ws.projects ?? []) {
                externalProjects.push({ id: p.id, name: p.name, workspaceId: ws.id });
              }
            }
          } catch {
            // Legacy personal API tokens may still succeed without explicit workspaceId.
          }
        }

        // 2. Create or reuse an existing Railway project inside the authorized workspace.
        type RailwayProjectDetail = {
          id: string;
          name: string;
          environments?: { edges?: Array<{ node: { id: string; name: string } }> };
          services?: { edges?: Array<{ node: { id: string; name: string } }> };
        };

        const loadProjectDetail = async (projectId: string): Promise<RailwayProjectDetail | undefined> => {
          try {
            const detail = await gql<{ project?: RailwayProjectDetail }>(
              creds.token,
              "query ($id: String!) { project(id: $id) { id name environments { edges { node { id name } } } services(first: 30) { edges { node { id name } } } } }",
              { id: projectId },
            );
            return detail.project;
          } catch {
            return undefined;
          }
        };

        let project: RailwayProjectDetail | undefined;

        // First: if a sibling service in this Stepfield project already lives in a Railway project,
        // reuse that same Railway project (keeps related services together & preserves Free-plan project slots).
        const preferredProjectId =
          typeof input.extra?.railwayProjectId === "string"
            ? input.extra.railwayProjectId.trim()
            : "";
        if (preferredProjectId) {
          project = await loadProjectDetail(preferredProjectId);
        }

        // Second: check if an existing Railway project already matches the Stepfield project or service name.
        const desiredProjectName =
          (typeof input.extra?.projectName === "string" && input.extra.projectName.trim()) ||
          input.name;
        if (!project) {
          const { projects: discovered } = await discoverProjects(creds.token);
          for (const dp of discovered) {
            if (!externalProjects.some((p) => p.id === dp.id)) {
              externalProjects.push({ id: dp.id, name: dp.name, workspaceId: workspaceId ?? "" });
            }
          }
          const exactMatch = externalProjects.find(
            (p) =>
              p.name.toLowerCase() === desiredProjectName.toLowerCase() ||
              p.name.toLowerCase() === input.name.toLowerCase(),
          );
          if (exactMatch) {
            project = await loadProjectDetail(exactMatch.id);
          }
        }

        const createProject = (wsId?: string) =>
          gql<{ projectCreate?: RailwayProjectDetail }>(
            creds.token,
            "mutation ($input: ProjectCreateInput!) { projectCreate(input: $input) { id name environments { edges { node { id name } } } services(first: 30) { edges { node { id name } } } } }",
            {
              input: {
                name: desiredProjectName,
                ...(wsId ? { workspaceId: wsId } : {}),
              },
            },
          );

        if (!project) {
          try {
            const projRes = await createProject(workspaceId);
            project = projRes.projectCreate;
          } catch (projErr) {
            const projMsg = projErr instanceof Error ? projErr.message : String(projErr);
            const isAuthErr = /not authorized|unauthorized|forbidden/i.test(projMsg);
            const isPlanLimitErr = /limit exceeded|free plan|upgrade/i.test(projMsg);

            // Some personal API tokens reject an inferred external workspaceId; retry once without it.
            if (workspaceId && isAuthErr) {
              try {
                const retryRes = await createProject(undefined);
                project = retryRes.projectCreate;
              } catch {
                // Keep original auth error handling below.
              }
            }

            // If Railway's Free plan rejected creating a brand-new project, reuse an existing
            // project in the workspace instead of failing outright.
            if (!project && isPlanLimitErr && externalProjects.length > 0) {
              for (const candidate of externalProjects) {
                const loaded = await loadProjectDetail(candidate.id);
                if (loaded?.id) {
                  project = loaded;
                  break;
                }
              }
            }

            if (!project) {
              if (isAuthErr) {
                const detail = !hasWorkspaceScope
                  ? "Your Railway OAuth connection only has project-level access, so it cannot create new Railway projects. Reconnect Railway in Connections and grant Workspace access, or connect with a Railway Account/Workspace token (https://railway.com/account/tokens)."
                  : `Railway denied creating a project in ${workspaceName ? `workspace "${workspaceName}"` : "your workspace"} (Not Authorized). Reconnect Railway in Connections with Workspace deploy access, or paste a Railway Account/Workspace token (https://railway.com/account/tokens).`;
                return { ok: false, message: detail };
              }
              if (isPlanLimitErr) {
                return {
                  ok: false,
                  message: `Railway Free plan resource limit reached (${projMsg}). Delete unused Railway projects/services or upgrade at https://railway.com/account/plans.`,
                };
              }
              return { ok: false, message: `Railway project creation failed: ${projMsg}` };
            }
          }
        }

        if (!project?.id) {
          return { ok: false, message: "Railway projectCreate did not return a project id." };
        }
        const envId = project.environments?.edges?.[0]?.node?.id ?? "";

        // 3. Adopt matching service inside this Railway project if present, or create a new one.
        const isManagedPostgres = input.kind === "database";
        const isManagedRedis = input.kind === "cache";
        const effectiveImage =
          dockerImage ||
          (isManagedPostgres
            ? "ghcr.io/railwayapp-templates/postgres-ssl:16"
            : isManagedRedis
              ? "redis:7-alpine"
              : "");

        let svc: { id: string; name: string } | undefined =
          project.services?.edges?.find(
            (e) => e.node.name.toLowerCase() === input.name.toLowerCase(),
          )?.node;

        if (!svc) {
          const serviceInput: Record<string, unknown> = {
            projectId: project.id,
            name: input.name,
          };
          if (effectiveImage) {
            serviceInput.source = { image: effectiveImage };
          } else if (input.repoFullName) {
            serviceInput.source = { repo: input.repoFullName };
            serviceInput.branch = input.branch || "main";
          }

          try {
            const svcRes = await gql<{ serviceCreate?: { id: string; name: string } }>(
              creds.token,
              "mutation ($input: ServiceCreateInput!) { serviceCreate(input: $input) { id name } }",
              { input: serviceInput },
            );
            svc = svcRes.serviceCreate;
          } catch (svcErr) {
            const svcMsg = svcErr instanceof Error ? svcErr.message : String(svcErr);
            if (/limit exceeded|free plan|upgrade/i.test(svcMsg)) {
              return {
                ok: false,
                message: `Railway Free plan service limit reached (${svcMsg}). Remove an unused service in Railway or upgrade at https://railway.com/account/plans.`,
              };
            }
            if (
              !effectiveImage &&
              input.repoFullName &&
              /not authorized|unauthorized|forbidden|repo|github/i.test(svcMsg)
            ) {
              return {
                ok: false,
                message: `Railway cannot access GitHub repository ${input.repoFullName} (${svcMsg}). Grant the Railway GitHub App access to this repository at https://github.com/settings/installations, or deploy via a Docker image.`,
              };
            }
            return { ok: false, message: `Railway service creation failed: ${svcMsg}` };
          }
        }

        if (!svc?.id) {
          return { ok: false, message: "Railway serviceCreate did not return a service id." };
        }

        // 3b. Managed Postgres or Redis inside the shared Railway project:
        // attach persistent volume, configure credentials, open TCP proxy, and capture connection outputs.
        if (isManagedPostgres || isManagedRedis) {
          const secretPassword = randomBytes(20).toString("hex");
          const internalHost = `${svc.name.toLowerCase().replace(/[^a-z0-9-]+/g, "-")}.railway.internal`;
          const managedVars: Record<string, string> = isManagedPostgres
            ? {
                POSTGRES_USER: "postgres",
                POSTGRES_PASSWORD: secretPassword,
                POSTGRES_DB: "railway",
                PGUSER: "postgres",
                PGPASSWORD: secretPassword,
                PGDATABASE: "railway",
                PGPORT: "5432",
                PGDATA: "/var/lib/postgresql/data/pgdata",
                RAILWAY_TCP_APPLICATION_PORT: "5432",
                DATABASE_URL: `postgresql://postgres:${secretPassword}@${internalHost}:5432/railway`,
                ...(input.envVars ?? {}),
              }
            : {
                REDISUSER: "default",
                REDISPASSWORD: secretPassword,
                REDISPORT: "6379",
                RAILWAY_TCP_APPLICATION_PORT: "6379",
                REDIS_URL: `redis://default:${secretPassword}@${internalHost}:6379`,
                ...(input.envVars ?? {}),
              };

          if (envId && this.syncEnvVars) {
            await this.syncEnvVars(creds, svc.id, managedVars, {
              projectId: project.id,
              environmentId: envId,
            });
          }

          if (envId) {
            // Attach persistent volume (non-fatal if volume already exists on adopted service)
            try {
              await gql(
                creds.token,
                "mutation ($input: VolumeCreateInput!) { volumeCreate(input: $input) { id } }",
                {
                  input: {
                    projectId: project.id,
                    environmentId: envId,
                    serviceId: svc.id,
                    mountPath: isManagedPostgres ? "/var/lib/postgresql/data" : "/data",
                  },
                },
              );
            } catch {
              // Non-fatal
            }

            // Configure Redis authenticated start command so password protection is active
            if (isManagedRedis) {
              try {
                await gql(
                  creds.token,
                  "mutation ($serviceId: String!, $environmentId: String!, $input: ServiceInstanceUpdateInput!) { serviceInstanceUpdate(serviceId: $serviceId, environmentId: $environmentId, input: $input) }",
                  {
                    serviceId: svc.id,
                    environmentId: envId,
                    input: {
                      startCommand:
                        "redis-server --requirepass $REDISPASSWORD --appendonly yes",
                    },
                  },
                );
              } catch {
                // Non-fatal
              }
            }
          }

          // Provision TCP proxy so external hosts (e.g., Vercel / Render) can reach this Railway DB/Redis
          let publicTcpUrl: string | null = null;
          if (envId) {
            try {
              const tcpRes = await gql<{
                tcpProxyCreate?: { domain?: string; proxyPort?: number };
              }>(
                creds.token,
                "mutation ($input: TCPProxyCreateInput!) { tcpProxyCreate(input: $input) { domain proxyPort } }",
                {
                  input: {
                    environmentId: envId,
                    serviceId: svc.id,
                    applicationPort: isManagedPostgres ? 5432 : 6379,
                  },
                },
              );
              const tcpDomain = tcpRes.tcpProxyCreate?.domain;
              const tcpPort = tcpRes.tcpProxyCreate?.proxyPort;
              if (tcpDomain && tcpPort) {
                publicTcpUrl = isManagedPostgres
                  ? `postgresql://postgres:${secretPassword}@${tcpDomain}:${tcpPort}/railway`
                  : `redis://default:${secretPassword}@${tcpDomain}:${tcpPort}`;
                if (this.syncEnvVars) {
                  await this.syncEnvVars(
                    creds,
                    svc.id,
                    isManagedPostgres
                      ? { DATABASE_PUBLIC_URL: publicTcpUrl }
                      : { REDIS_PUBLIC_URL: publicTcpUrl },
                    { projectId: project.id, environmentId: envId },
                  );
                }
              }
            } catch {
              // Non-fatal: internal Railway private networking still works seamlessly
            }

            try {
              await gql(
                creds.token,
                "mutation ($serviceId: String!, $environmentId: String!) { serviceInstanceDeployV2(serviceId: $serviceId, environmentId: $environmentId) }",
                { serviceId: svc.id, environmentId: envId },
              );
            } catch {
              // Auto-deploy may already have started on serviceCreate
            }
          }

          const resolvedUrl =
            publicTcpUrl ??
            (isManagedPostgres ? managedVars.DATABASE_URL! : managedVars.REDIS_URL!);
          const outputs: Record<string, string> = isManagedPostgres
            ? {
                DATABASE_URL: resolvedUrl,
                DIRECT_URL: resolvedUrl,
                RAILWAY_DATABASE_REF: `\${{${svc.name}.DATABASE_URL}}`,
              }
            : {
                REDIS_URL: resolvedUrl,
                RAILWAY_REDIS_REF: `\${{${svc.name}.REDIS_URL}}`,
              };

          return {
            ok: true,
            externalId: svc.id,
            name: `${project.name} / ${svc.name}`,
            url: `https://railway.com/project/${project.id}`,
            region: input.region ?? "us-west1",
            outputs,
            metadata: {
              projectId: project.id,
              projectName: project.name,
              environmentId: envId,
              serviceName: svc.name,
              dockerImage: effectiveImage,
              managedDatastore: isManagedPostgres ? "postgres" : "redis",
              ...(workspaceId ? { workspaceId } : {}),
            },
          };
        }

        // 4. Apply optional monorepo rootDirectory / build / start commands.
        const cleanRootDir =
          input.rootDirectory?.trim() && input.rootDirectory.trim() !== "."
            ? input.rootDirectory.trim()
            : undefined;
        if (
          envId &&
          (cleanRootDir || input.buildCommand?.trim() || input.startCommand?.trim())
        ) {
          const instanceInput: Record<string, unknown> = {};
          if (cleanRootDir) {
            instanceInput.rootDirectory = cleanRootDir;
          }
          if (input.buildCommand?.trim()) {
            instanceInput.buildCommand = input.buildCommand.trim();
          }
          if (input.startCommand?.trim()) {
            instanceInput.startCommand = input.startCommand.trim();
          }
          try {
            await gql(
              creds.token,
              "mutation ($serviceId: String!, $environmentId: String!, $input: ServiceInstanceUpdateInput!) { serviceInstanceUpdate(serviceId: $serviceId, environmentId: $environmentId, input: $input) }",
              { serviceId: svc.id, environmentId: envId, input: instanceInput },
            );
          } catch {
            // Non-fatal; build settings can still be adjusted in Railway dashboard.
          }
        }

        if (input.envVars && Object.keys(input.envVars).length > 0 && envId && this.syncEnvVars) {
          await this.syncEnvVars(creds, svc.id, input.envVars, {
            projectId: project.id,
            environmentId: envId,
          });
        }

        let domainUrl: string | null = null;
        let realDeploymentId: string | null = null;
        if (envId) {
          if (input.kind !== "worker" && input.kind !== "queue") {
            try {
              const domRes = await gql<{ serviceDomainCreate?: { domain?: string } }>(
                creds.token,
                "mutation ($input: ServiceDomainCreateInput!) { serviceDomainCreate(input: $input) { domain } }",
                { input: { serviceId: svc.id, environmentId: envId } },
              );
              if (domRes.serviceDomainCreate?.domain) {
                domainUrl = `https://${domRes.serviceDomainCreate.domain}`;
              }
            } catch {
              // Non-fatal; domain may already exist or not be needed for workers
            }
          }
          try {
            const deployRes = await gql<{ serviceInstanceDeployV2?: string | boolean }>(
              creds.token,
              "mutation ($serviceId: String!, $environmentId: String!) { serviceInstanceDeployV2(serviceId: $serviceId, environmentId: $environmentId) }",
              { serviceId: svc.id, environmentId: envId },
            );
            if (typeof deployRes.serviceInstanceDeployV2 === "string" && deployRes.serviceInstanceDeployV2) {
              realDeploymentId = deployRes.serviceInstanceDeployV2;
            }
          } catch {
            // Deploy may already auto-trigger on serviceCreate with source repo/image
          }
          if (!realDeploymentId) {
            try {
              const latestDep = await gql<{
                deployments?: { edges?: Array<{ node: { id: string } }> };
              }>(
                creds.token,
                "query ($serviceId: String!, $environmentId: String!) { deployments(input: { serviceId: $serviceId, environmentId: $environmentId }, first: 1) { edges { node { id } } } }",
                { serviceId: svc.id, environmentId: envId },
              );
              realDeploymentId = latestDep.deployments?.edges?.[0]?.node?.id ?? null;
            } catch {
              // Non-fatal
            }
          }
        }

        const liveUrl = domainUrl ?? `https://railway.com/project/${project.id}`;
        return {
          ok: true,
          externalId: svc.id,
          name: `${project.name} / ${svc.name}`,
          url: liveUrl,
          region: input.region ?? "us-west1",
          outputs: {
            PUBLIC_URL: liveUrl,
            API_URL: liveUrl,
          },
          deployment: {
            externalDeploymentId: realDeploymentId ?? `rw-init-${svc.id}`,
            serviceExternalId: svc.id,
            commitSha: null,
            commitMessage: dockerImage
              ? `Deployed ${dockerImage} on Railway`
              : `Provisioned & deployed ${svc.name} on Railway`,
            branch: input.branch || "main",
            environment: "production",
            status: "building",
            url: liveUrl,
            preview: false,
            startedAt: new Date(),
            finishedAt: null,
            metadata: { projectId: project.id, environmentId: envId },
          },
          metadata: {
            projectId: project.id,
            projectName: project.name,
            environmentId: envId,
            serviceName: svc.name,
            ...(workspaceId ? { workspaceId } : {}),
            repo: dockerImage ? null : (input.repoFullName ?? null),
            ...(dockerImage ? { dockerImage } : {}),
          },
        };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : "Railway provisioning failed.",
        };
      }
    },

    async execute(creds, action, payload) {
      if (action === "deployment:rollback") {
        const depId = String(payload.targetDeploymentId ?? "");
        if (!depId) return { ok: false, summary: "Missing targetDeploymentId for Railway rollback." };
        try {
          await gql(
            creds.token,
            "mutation ($id: String!) { deploymentRollback(id: $id) }",
            { id: depId },
          );
          return {
            ok: true,
            summary: `Rolled back Railway deployment to ${depId}.`,
            externalActionId: depId,
          };
        } catch (err) {
          return {
            ok: false,
            summary: err instanceof Error ? err.message : "Railway rollback failed.",
          };
        }
      }
      return defaultExecute("Railway", action);
    },

    verifyWebhook() {
      return false;
    },
  };
}

export function createFlyConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  function flyAuthHeader(token: string): Record<string, string> {
    const trimmed = token.trim();
    const authValue = trimmed.startsWith("FlyV1 ") ? trimmed : `Bearer ${trimmed}`;
    return {
      Accept: "application/json",
      Authorization: authValue,
      "User-Agent": "stepfield-control-plane/1.0",
    };
  }

  return {
    provider: "fly",
    fetchImpl,

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      const orgSlug = creds.orgSlug?.trim() || "personal";
      const res = await providerFetch(
        fetchImpl,
        `${FLY_API}/apps?org_slug=${encodeURIComponent(orgSlug)}&limit=5`,
        { headers: flyAuthHeader(creds.token) },
      );
      if (!res.ok) {
        return { ok: false, message: `Fly.io Machines API returned ${res.status}` };
      }
      const data = (await res.json()) as {
        total_apps?: number;
        apps?: Array<{ name?: string }>;
      };
      // Never use "fly:personal" as a unique ID because every Fly.io account has a personal org.
      let externalAccountId: string | undefined;
      let label: string | undefined;
      try {
        const gqlRes = await providerFetch(fetchImpl, "https://api.fly.io/graphql", {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            Authorization: flyAuthHeader(creds.token).Authorization!,
          },
          body: JSON.stringify({
            query: "query { viewer { id email } organizations { nodes { id slug name } } }",
          }),
        });
        if (gqlRes.ok) {
          const gqlJson = (await gqlRes.json()) as {
            data?: {
              viewer?: { id?: string; email?: string };
              organizations?: { nodes?: Array<{ id?: string; slug?: string; name?: string }> };
            };
          };
          const orgNode = gqlJson.data?.organizations?.nodes?.find((o) => o.slug === orgSlug);
          if (orgNode?.id) {
            externalAccountId = `fly:org:${orgNode.id}`;
            label = orgNode.name ?? orgNode.slug;
          } else if (gqlJson.data?.viewer?.id) {
            externalAccountId = `fly:user:${gqlJson.data.viewer.id}`;
            label = gqlJson.data.viewer.email;
          }
        }
      } catch {
        // Machines-only macaroon tokens may not be permitted to query GraphQL.
      }
      return {
        ok: true,
        externalAccountId,
        accountLabel: label ?? `${orgSlug} (${data.total_apps ?? data.apps?.length ?? 0} apps)`,
      };
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      const orgSlug = creds.orgSlug?.trim() || "personal";
      const res = await providerFetch(
        fetchImpl,
        `${FLY_API}/apps?org_slug=${encodeURIComponent(orgSlug)}&limit=50`,
        { headers: flyAuthHeader(creds.token) },
      );
      if (!res.ok) throw new Error(`Fly.io listResources failed (${res.status})`);
      const data = (await res.json()) as {
        apps?: Array<{
          id?: string;
          name: string;
          machine_count?: number;
          network?: string;
        }>;
      };
      return (data.apps ?? []).map((app) => ({
        externalId: app.id ?? app.name,
        name: app.name,
        kind: "api",
        url: `https://${app.name}.fly.dev`,
        region: null,
        status: (app.machine_count ?? 1) > 0 ? "healthy" : "unknown",
        metadata: {
          orgSlug,
          machineCount: app.machine_count ?? null,
          network: app.network ?? null,
        },
      }));
    },

    async listDeployments() {
      return [];
    },

    async tailLogs() {
      return [];
    },

    async dryRun(_creds, action, payload) {
      return defaultDryRun("Fly.io", action, payload);
    },

    async execute(_creds, action) {
      return defaultExecute("Fly.io", action);
    },

    async destroy(creds, externalId) {
      if (!externalId || externalId.startsWith("draft:")) {
        return { ok: true, summary: "Removed draft Fly.io app." };
      }
      const res = await providerFetch(
        fetchImpl,
        `${FLY_API}/apps/${encodeURIComponent(externalId)}`,
        {
          method: "DELETE",
          headers: flyAuthHeader(creds.token),
        },
      );
      if (!res.ok && res.status !== 404) {
        const text = await res.text().catch(() => "");
        return {
          ok: false,
          summary: `Fly.io app deletion failed (${res.status}): ${text.slice(0, 180)}`,
        };
      }
      return { ok: true, summary: `Deleted Fly.io app ${externalId}.` };
    },

    verifyWebhook() {
      return false;
    },
  };
}

export function createNetlifyConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  return {
    provider: "netlify",
    fetchImpl,

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      const res = await providerFetch(fetchImpl, `${NETLIFY_API}/user`, {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) {
        return { ok: false, message: `Netlify API returned ${res.status}` };
      }
      const user = (await res.json()) as {
        id?: string;
        full_name?: string;
        email?: string;
        slug?: string;
      };
      return {
        ok: true,
        externalAccountId: user.id ?? user.slug ?? undefined,
        accountLabel: user.full_name ?? user.email ?? user.slug,
      };
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      const res = await providerFetch(fetchImpl, `${NETLIFY_API}/sites?per_page=50`, {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) throw new Error(`Netlify listResources failed (${res.status})`);
      const sites = (await res.json()) as Array<{
        id: string;
        name: string;
        ssl_url?: string;
        url?: string;
        state?: string;
        build_settings?: { repo_path?: string };
      }>;
      return sites.map((site) => ({
        externalId: site.id,
        name: site.name,
        kind: "frontend",
        url: site.ssl_url ?? site.url ?? null,
        region: "global-edge",
        status: site.state === "current" ? "healthy" : "unknown",
        metadata: {
          repo: site.build_settings?.repo_path ?? null,
        },
      }));
    },

    async listDeployments(
      creds: ConnectorCredentials,
      options,
    ): Promise<SyncedDeployment[]> {
      const limit = Math.min(options?.limit ?? 15, 50);
      const siteId = options?.resourceId;
      if (!siteId) {
        const sites = await this.listResources(creds);
        const first = sites[0];
        if (!first) return [];
        return this.listDeployments(creds, { resourceId: first.externalId, limit });
      }
      const res = await providerFetch(
        fetchImpl,
        `${NETLIFY_API}/sites/${encodeURIComponent(siteId)}/deploys?per_page=${limit}`,
        { headers: bearerHeaders(creds.token) },
      );
      if (!res.ok) return [];
      const deploys = (await res.json()) as Array<{
        id: string;
        state?: string;
        commit_ref?: string;
        title?: string;
        branch?: string;
        context?: string;
        deploy_ssl_url?: string;
        created_at?: string;
        published_at?: string;
      }>;

      return deploys.map((d) => ({
        externalDeploymentId: d.id,
        serviceExternalId: siteId,
        commitSha: d.commit_ref ?? null,
        commitMessage: d.title ?? null,
        branch: d.branch ?? null,
        environment: d.context === "production" ? "production" : "preview",
        status: mapNetlifyState(d.state),
        url: d.deploy_ssl_url ?? null,
        preview: d.context !== "production",
        startedAt: safeIsoDate(d.created_at),
        finishedAt: d.published_at ? safeIsoDate(d.published_at) : null,
        metadata: { context: d.context ?? null },
      }));
    },

    async tailLogs() {
      return [];
    },

    async dryRun(_creds, action, payload) {
      return defaultDryRun("Netlify", action, payload);
    },

    async execute(_creds, action) {
      return defaultExecute("Netlify", action);
    },

    async destroy(creds, externalId) {
      if (!externalId || externalId.startsWith("draft:")) {
        return { ok: true, summary: "Removed draft Netlify site." };
      }
      const res = await providerFetch(
        fetchImpl,
        `${NETLIFY_API}/sites/${encodeURIComponent(externalId)}`,
        {
          method: "DELETE",
          headers: bearerHeaders(creds.token),
        },
      );
      if (!res.ok && res.status !== 404) {
        const text = await res.text().catch(() => "");
        return {
          ok: false,
          summary: `Netlify site deletion failed (${res.status}): ${text.slice(0, 180)}`,
        };
      }
      return { ok: true, summary: `Deleted Netlify site ${externalId}.` };
    },

    verifyWebhook() {
      return false;
    },
  };
}
