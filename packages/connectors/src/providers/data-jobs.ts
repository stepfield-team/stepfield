import { basicAuthHeaders, bearerHeaders, providerFetch, safeIsoDate } from "../http";
import type {
  ConnectorCredentials,
  ConnectorDryRunResult,
  ConnectorExecuteResult,
  ConnectorVerifyResult,
  ProviderConnector,
  SyncedDeployment,
  SyncedService,
} from "../types";

const SUPABASE_API = "https://api.supabase.com/v1";
const NEON_API = "https://console.neon.tech/api/v2";
const UPSTASH_API = "https://api.upstash.com/v2";
const INNGEST_API = "https://api.inngest.com/v2";
const TRIGGER_API = "https://api.trigger.dev/api/v1";

function dryRunStub(
  providerName: string,
  action: string,
  payload: Record<string, unknown>,
): ConnectorDryRunResult {
  return {
    ok: true,
    action,
    summary: `Dry-run validated for ${providerName} action "${action}".`,
    diff: payload,
    warnings: [`Human approval required before modifying ${providerName} state.`],
  };
}

function executeStub(providerName: string, action: string): ConnectorExecuteResult {
  return {
    ok: false,
    summary: `Automated "${action}" execution on ${providerName} is pending rollout.`,
  };
}

export function createSupabaseConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  return {
    provider: "supabase",
    fetchImpl,

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      const res = await providerFetch(fetchImpl, `${SUPABASE_API}/projects`, {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) {
        return { ok: false, message: `Supabase Management API returned ${res.status}` };
      }
      const projects = (await res.json()) as Array<{
        id?: string;
        name?: string;
        organization_id?: string;
      }>;
      const first = projects[0];
      let externalAccountId = first?.organization_id ?? first?.id;
      let label = `${projects.length} project${projects.length === 1 ? "" : "s"}`;
      if (!externalAccountId) {
        try {
          const orgRes = await providerFetch(fetchImpl, `${SUPABASE_API}/organizations`, {
            headers: bearerHeaders(creds.token),
          });
          if (orgRes.ok) {
            const orgs = (await orgRes.json()) as Array<{ id?: string; slug?: string; name?: string }>;
            const firstOrg = orgs[0];
            externalAccountId = firstOrg?.id ?? firstOrg?.slug;
            if (firstOrg?.name) label = firstOrg.name;
          }
        } catch {
          // Leave undefined rather than emitting a shared placeholder ID.
        }
      }
      return {
        ok: true,
        externalAccountId: externalAccountId ?? undefined,
        accountLabel: label,
      };
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      const res = await providerFetch(fetchImpl, `${SUPABASE_API}/projects`, {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) throw new Error(`Supabase listResources failed (${res.status})`);
      const projects = (await res.json()) as Array<{
        id: string;
        name: string;
        region?: string;
        status?: string;
        organization_id?: string;
        database?: { version?: string };
      }>;
      return projects.map((proj) => ({
        externalId: proj.id,
        name: proj.name,
        kind: "database",
        url: `https://supabase.com/dashboard/project/${proj.id}`,
        region: proj.region ?? null,
        status:
          proj.status === "ACTIVE_HEALTHY"
            ? "healthy"
            : proj.status === "INACTIVE" || proj.status === "PAUSED"
              ? "degraded"
              : "unknown",
        metadata: {
          status: proj.status ?? null,
          organizationId: proj.organization_id ?? null,
          pgVersion: proj.database?.version ?? null,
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
      return dryRunStub("Supabase", action, payload);
    },
    async execute(_creds, action) {
      return executeStub("Supabase", action);
    },
    verifyWebhook() {
      return false;
    },
  };
}

export function createNeonConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  function neonUrl(path: string, creds: ConnectorCredentials): string {
    const orgId = creds.orgSlug ?? creds.teamId;
    if (!orgId) return `${NEON_API}${path}`;
    const sep = path.includes("?") ? "&" : "?";
    return `${NEON_API}${path}${sep}org_id=${encodeURIComponent(orgId)}`;
  }

  return {
    provider: "neon",
    fetchImpl,

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      const res = await providerFetch(fetchImpl, neonUrl("/projects?limit=5", creds), {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) {
        return { ok: false, message: `Neon API returned ${res.status}` };
      }
      const data = (await res.json()) as {
        projects?: Array<{ id?: string; name?: string; org_id?: string }>;
      };
      const first = data.projects?.[0];
      let externalAccountId = creds.orgSlug ?? first?.org_id ?? first?.id;
      let label = first?.name
        ? `${first.name} (+${Math.max(0, (data.projects?.length ?? 1) - 1)})`
        : "Neon workspace";
      if (!externalAccountId) {
        try {
          const meRes = await providerFetch(fetchImpl, `${NEON_API}/users/me`, {
            headers: bearerHeaders(creds.token),
          });
          if (meRes.ok) {
            const me = (await meRes.json()) as { id?: string; name?: string; email?: string };
            externalAccountId = me.id;
            label = me.name ?? me.email ?? label;
          }
        } catch {
          // Leave undefined rather than emitting a shared placeholder ID.
        }
      }
      return {
        ok: true,
        externalAccountId: externalAccountId ?? undefined,
        accountLabel: label,
      };
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      const res = await providerFetch(fetchImpl, neonUrl("/projects?limit=50", creds), {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) throw new Error(`Neon listResources failed (${res.status})`);
      const data = (await res.json()) as {
        projects?: Array<{
          id: string;
          name: string;
          region_id?: string;
          pg_version?: number;
          platform_id?: string;
        }>;
      };
      return (data.projects ?? []).map((proj) => ({
        externalId: proj.id,
        name: proj.name,
        kind: "database",
        url: `https://console.neon.tech/app/projects/${proj.id}`,
        region: proj.region_id ?? null,
        status: "healthy",
        metadata: {
          pgVersion: proj.pg_version ?? null,
          platform: proj.platform_id ?? null,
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
      return dryRunStub("Neon", action, payload);
    },
    async execute(_creds, action) {
      return executeStub("Neon", action);
    },
    verifyWebhook() {
      return false;
    },
  };
}

export function createUpstashConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  return {
    provider: "upstash",
    fetchImpl,

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      if (!creds.email?.trim()) {
        return {
          ok: false,
          message: "Upstash Developer API requires your account email alongside the API key.",
        };
      }
      const res = await providerFetch(fetchImpl, `${UPSTASH_API}/redis/databases`, {
        headers: basicAuthHeaders(creds.email.trim(), creds.token),
      });
      if (!res.ok) {
        return { ok: false, message: `Upstash API returned ${res.status}` };
      }
      const dbs = (await res.json()) as Array<{ database_id?: string; database_name?: string }>;
      return {
        ok: true,
        externalAccountId: creds.email.trim().toLowerCase(),
        accountLabel: `${dbs.length} Redis database${dbs.length === 1 ? "" : "s"}`,
      };
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      if (!creds.email?.trim()) {
        throw new Error("Upstash credentials missing account email.");
      }
      const res = await providerFetch(fetchImpl, `${UPSTASH_API}/redis/databases`, {
        headers: basicAuthHeaders(creds.email.trim(), creds.token),
      });
      if (!res.ok) throw new Error(`Upstash listResources failed (${res.status})`);
      const dbs = (await res.json()) as Array<{
        database_id: string;
        database_name: string;
        region?: string;
        endpoint?: string;
        state?: string;
      }>;
      return dbs.map((db) => ({
        externalId: db.database_id,
        name: db.database_name,
        kind: "cache",
        url: db.endpoint ? `https://${db.endpoint}` : null,
        region: db.region ?? null,
        status: db.state === "active" || !db.state ? "healthy" : "degraded",
        metadata: { state: db.state ?? "active" },
      }));
    },

    async listDeployments() {
      return [];
    },
    async tailLogs() {
      return [];
    },
    async dryRun(_creds, action, payload) {
      return dryRunStub("Upstash", action, payload);
    },
    async execute(_creds, action) {
      return executeStub("Upstash", action);
    },
    verifyWebhook() {
      return false;
    },
  };
}

function mapJobStatus(raw: string | undefined): SyncedDeployment["status"] {
  switch ((raw ?? "").toUpperCase()) {
    case "COMPLETED":
    case "SUCCEEDED":
      return "ready";
    case "FAILED":
    case "CRASHED":
    case "TIMED_OUT":
    case "SYSTEM_FAILURE":
      return "error";
    case "EXECUTING":
    case "RUNNING":
      return "building";
    case "CANCELED":
    case "CANCELLED":
      return "canceled";
    default:
      return "queued";
  }
}

export function createInngestConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  return {
    provider: "inngest",
    fetchImpl,

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      const res = await providerFetch(fetchImpl, `${INNGEST_API}/apps`, {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) {
        return { ok: false, message: `Inngest API v2 returned ${res.status}` };
      }
      const payload = (await res.json()) as {
        data?: Array<{ id?: string; name?: string }>;
      };
      const apps = [...(payload.data ?? [])].sort((a, b) =>
        (a.id ?? "").localeCompare(b.id ?? ""),
      );
      return {
        ok: true,
        externalAccountId: apps[0]?.id ?? undefined,
        accountLabel: `${apps.length} app${apps.length === 1 ? "" : "s"}`,
      };
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      const res = await providerFetch(fetchImpl, `${INNGEST_API}/apps`, {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) throw new Error(`Inngest listResources failed (${res.status})`);
      const payload = (await res.json()) as {
        data?: Array<{
          id: string;
          name: string;
          url?: string;
          is_archived?: boolean;
          sdk_language?: string;
        }>;
      };
      return (payload.data ?? []).map((app) => ({
        externalId: app.id,
        name: app.name,
        kind: "queue",
        url: app.url ?? null,
        region: null,
        status: app.is_archived ? "unknown" : "healthy",
        metadata: { sdkLanguage: app.sdk_language ?? null },
      }));
    },

    async listDeployments(
      creds: ConnectorCredentials,
      options,
    ): Promise<SyncedDeployment[]> {
      const limit = Math.min(options?.limit ?? 20, 50);
      const res = await providerFetch(fetchImpl, `${INNGEST_API}/runs?limit=${limit}`, {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) return [];
      const payload = (await res.json()) as {
        data?: Array<{
          run_id?: string;
          id?: string;
          function_id?: string;
          status?: string;
          run_started_at?: string;
          ended_at?: string;
        }>;
      };
      return (payload.data ?? []).map((run) => ({
        externalDeploymentId: run.run_id ?? run.id ?? "run",
        serviceExternalId: run.function_id,
        commitSha: null,
        commitMessage: run.function_id ? `Run ${run.function_id}` : "Inngest run",
        branch: null,
        environment: "production",
        status: mapJobStatus(run.status),
        url: null,
        preview: false,
        startedAt: safeIsoDate(run.run_started_at),
        finishedAt: run.ended_at ? safeIsoDate(run.ended_at) : null,
        metadata: { rawStatus: run.status ?? null },
      }));
    },

    async tailLogs() {
      return [];
    },
    async dryRun(_creds, action, payload) {
      return dryRunStub("Inngest", action, payload);
    },
    async execute(_creds, action) {
      return executeStub("Inngest", action);
    },
    verifyWebhook() {
      return false;
    },
  };
}

export function createTriggerDevConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  function runsPath(creds: ConnectorCredentials, limit: number): string {
    const params = new URLSearchParams({ "page[size]": String(limit) });
    if (creds.projectRef?.trim()) {
      params.set("filter[projectRef]", creds.projectRef.trim());
    }
    return `${TRIGGER_API}/runs?${params.toString()}`;
  }

  return {
    provider: "trigger_dev",
    fetchImpl,

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      const res = await providerFetch(fetchImpl, runsPath(creds, 1), {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) {
        return { ok: false, message: `Trigger.dev API returned ${res.status}` };
      }
      return {
        ok: true,
        externalAccountId: creds.projectRef?.trim() || undefined,
        accountLabel: creds.projectRef?.trim() || "Trigger.dev project",
      };
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      const ref = creds.projectRef?.trim() || "default";
      return [
        {
          externalId: `trigger:${ref}`,
          name: `Trigger.dev (${ref})`,
          kind: "worker",
          url: "https://cloud.trigger.dev/",
          region: null,
          status: "healthy",
          metadata: { projectRef: ref },
        },
      ];
    },

    async listDeployments(
      creds: ConnectorCredentials,
      options,
    ): Promise<SyncedDeployment[]> {
      const limit = Math.min(options?.limit ?? 20, 50);
      const res = await providerFetch(fetchImpl, runsPath(creds, limit), {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) return [];
      const payload = (await res.json()) as {
        data?: Array<{
          id: string;
          taskIdentifier?: string;
          status?: string;
          createdAt?: string;
          finishedAt?: string;
          env?: { type?: string };
        }>;
      };
      return (payload.data ?? []).map((run) => ({
        externalDeploymentId: run.id,
        serviceExternalId: `trigger:${creds.projectRef?.trim() || "default"}`,
        commitSha: null,
        commitMessage: run.taskIdentifier ?? "Trigger.dev run",
        branch: null,
        environment: (run.env?.type ?? "production").toLowerCase(),
        status: mapJobStatus(run.status),
        url: null,
        preview: false,
        startedAt: safeIsoDate(run.createdAt),
        finishedAt: run.finishedAt ? safeIsoDate(run.finishedAt) : null,
        metadata: { rawStatus: run.status ?? null },
      }));
    },

    async tailLogs() {
      return [];
    },
    async dryRun(_creds, action, payload) {
      return dryRunStub("Trigger.dev", action, payload);
    },
    async execute(_creds, action) {
      return executeStub("Trigger.dev", action);
    },
    verifyWebhook() {
      return false;
    },
  };
}
