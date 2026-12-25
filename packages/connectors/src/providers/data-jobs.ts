import { randomBytes } from "node:crypto";
import { basicAuthHeaders, bearerHeaders, providerFetch, safeIsoDate } from "../http";
import type {
  ConnectorAnalyticsSample,
  ConnectorCredentials,
  ConnectorDryRunResult,
  ConnectorExecuteResult,
  ConnectorSpendSample,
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
    capabilities: {
      canProvision: true,
      canDeploy: false,
      canSyncEnv: false,
      canDestroy: true,
      canRollback: false,
      canFetchAnalytics: false,
      canFetchSpend: false,
    },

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
      try {
        const orgRes = await providerFetch(fetchImpl, `${SUPABASE_API}/organizations`, {
          headers: bearerHeaders(creds.token),
        });
        if (orgRes.ok) {
          const orgs = (await orgRes.json()) as Array<{ id?: string; slug?: string; name?: string }>;
          const matchedOrg =
            (first?.organization_id
              ? orgs.find((o) => o.id === first.organization_id || o.slug === first.organization_id)
              : undefined) ?? orgs[0];
          if (!externalAccountId) {
            externalAccountId = matchedOrg?.id ?? matchedOrg?.slug;
          }
          if (matchedOrg?.name?.trim()) {
            label = matchedOrg.name.trim();
          }
        }
      } catch {
        // Non-fatal: keep project count label if /organizations scope isn't granted.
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
    async provision(creds, input) {
      let orgId = typeof input.extra?.organizationId === "string" ? input.extra.organizationId : "";
      if (!orgId) {
        const orgRes = await providerFetch(fetchImpl, `${SUPABASE_API}/organizations`, {
          headers: bearerHeaders(creds.token),
        });
        if (!orgRes.ok) {
          return {
            ok: false,
            message: `Supabase organization lookup failed (${orgRes.status}).`,
          };
        }
        const orgs = (await orgRes.json()) as Array<{ id?: string }>;
        orgId = orgs[0]?.id ?? "";
      }
      if (!orgId) {
        return {
          ok: false,
          message: "No Supabase organization found for this token.",
        };
      }

      const dbPass = randomBytes(18).toString("base64url");
      const region = input.region || "us-east-1";
      const res = await providerFetch(fetchImpl, `${SUPABASE_API}/projects`, {
        method: "POST",
        headers: bearerHeaders(creds.token, { "Content-Type": "application/json" }),
        body: JSON.stringify({
          name: input.name,
          organization_id: orgId,
          region,
          db_pass: dbPass,
          plan: "free",
        }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return {
          ok: false,
          message: `Supabase project creation failed (${res.status}): ${text.slice(0, 200)}`,
        };
      }
      const proj = (await res.json()) as { id: string; name: string; region?: string };
      const supabaseUrl = `https://${proj.id}.supabase.co`;
      const dbUrl = `postgresql://postgres:${encodeURIComponent(dbPass)}@db.${proj.id}.supabase.co:5432/postgres`;

      const outputs: Record<string, string> = {
        DATABASE_URL: dbUrl,
        DIRECT_URL: dbUrl,
        SUPABASE_URL: supabaseUrl,
        NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
      };

      // Best-effort fetch of project API keys if immediately available
      try {
        const keysRes = await providerFetch(
          fetchImpl,
          `${SUPABASE_API}/projects/${encodeURIComponent(proj.id)}/api-keys`,
          { headers: bearerHeaders(creds.token) },
        );
        if (keysRes.ok) {
          const keys = (await keysRes.json()) as Array<{ name?: string; api_key?: string }>;
          const anon = keys.find((k) => k.name === "anon")?.api_key;
          const serviceRole = keys.find((k) => k.name === "service_role")?.api_key;
          if (anon) {
            outputs.SUPABASE_ANON_KEY = anon;
            outputs.NEXT_PUBLIC_SUPABASE_ANON_KEY = anon;
          }
          if (serviceRole) outputs.SUPABASE_SERVICE_ROLE_KEY = serviceRole;
        }
      } catch {
        // Keys can still be fetched once Supabase finishes booting
      }

      return {
        ok: true,
        externalId: proj.id,
        name: proj.name,
        url: `https://supabase.com/dashboard/project/${proj.id}`,
        region: proj.region ?? region,
        outputs,
        metadata: { organizationId: orgId, supabaseUrl },
      };
    },

    async execute(_creds, action) {
      return executeStub("Supabase", action);
    },
    async destroy(creds, externalId) {
      if (!externalId || externalId.startsWith("draft:")) {
        return { ok: true, summary: "Removed draft Supabase database." };
      }
      const res = await providerFetch(
        fetchImpl,
        `${SUPABASE_API}/projects/${encodeURIComponent(externalId)}`,
        {
          method: "DELETE",
          headers: bearerHeaders(creds.token),
        },
      );
      if (!res.ok && res.status !== 404) {
        const text = await res.text().catch(() => "");
        return {
          ok: false,
          summary: `Supabase project deletion failed (${res.status}): ${text.slice(0, 180)}`,
        };
      }
      return { ok: true, summary: `Deleted Supabase project ${externalId}.` };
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
    capabilities: {
      canProvision: true,
      canDeploy: false,
      canSyncEnv: false,
      canDestroy: true,
      canRollback: false,
      canFetchAnalytics: true,
      canFetchSpend: true,
    },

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
      try {
        const meRes = await providerFetch(fetchImpl, `${NEON_API}/users/me`, {
          headers: bearerHeaders(creds.token),
        });
        if (meRes.ok) {
          const me = (await meRes.json()) as {
            id?: string;
            name?: string;
            email?: string;
            login?: string;
          };
          if (!externalAccountId && me.id) externalAccountId = me.id;
          const fullName = me.name?.trim() || me.login?.trim() || me.email?.trim();
          if (fullName) label = fullName;
        }
      } catch {
        // Non-fatal: fall back to project name label.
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
    async provision(creds, input) {
      const regionId = input.region || "aws-us-east-2";
      const body: Record<string, unknown> = {
        project: {
          name: input.name,
          region_id: regionId,
          pg_version: 16,
        },
      };
      const res = await providerFetch(fetchImpl, neonUrl("/projects", creds), {
        method: "POST",
        headers: bearerHeaders(creds.token, { "Content-Type": "application/json" }),
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return {
          ok: false,
          message: `Neon database creation failed (${res.status}): ${text.slice(0, 200)}`,
        };
      }
      const data = (await res.json()) as {
        project?: { id: string; name: string; region_id?: string; pg_version?: number };
        connection_uris?: Array<{ connection_uri?: string }>;
        branch?: { id?: string; name?: string };
      };
      const proj = data.project;
      if (!proj?.id) {
        return { ok: false, message: "Neon API returned an unexpected project payload." };
      }
      const uri = data.connection_uris?.[0]?.connection_uri;
      const outputs: Record<string, string> = {};
      if (uri) {
        outputs.DATABASE_URL = uri;
        outputs.DIRECT_URL = uri;
      }
      return {
        ok: true,
        externalId: proj.id,
        name: proj.name,
        url: `https://console.neon.tech/app/projects/${proj.id}`,
        region: proj.region_id ?? regionId,
        outputs,
        metadata: {
          pgVersion: proj.pg_version ?? 16,
          branch: data.branch?.name ?? "main",
        },
      };
    },

    async fetchAnalytics(creds, options): Promise<ConnectorAnalyticsSample[]> {
      const params = new URLSearchParams({
        from: options.since.toISOString(),
        to: options.until.toISOString(),
        granularity: "daily",
      });
      const res = await providerFetch(
        fetchImpl,
        neonUrl(`/consumption_history/projects?${params.toString()}`, creds),
        { headers: bearerHeaders(creds.token) },
      );
      if (!res.ok) return [];
      const data = (await res.json()) as {
        projects?: Array<{
          project_id: string;
          periods?: Array<{
            consumption?: Array<{
              timeframe_start?: string;
              timeframe_end?: string;
              compute_time_seconds?: number;
              synthetic_storage_size_bytes?: number;
            }>;
          }>;
        }>;
      };
      const out: ConnectorAnalyticsSample[] = [];
      for (const p of data.projects ?? []) {
        if (options.resourceIds?.length && !options.resourceIds.includes(p.project_id)) {
          continue;
        }
        for (const period of p.periods ?? []) {
          for (const c of period.consumption ?? []) {
            if (!c.timeframe_start) continue;
            const start = safeIsoDate(c.timeframe_start);
            const end = c.timeframe_end
              ? safeIsoDate(c.timeframe_end)
              : new Date(start.getTime() + 24 * 60 * 60 * 1000);
            out.push({
              serviceExternalId: p.project_id,
              category: "database",
              bucketStart: start,
              bucketEnd: end,
              metrics: {
                computeSeconds: c.compute_time_seconds ?? 0,
                storageMb: Math.round((c.synthetic_storage_size_bytes ?? 0) / (1024 * 1024)),
              },
            });
          }
        }
      }
      return out;
    },

    async fetchSpend(creds, options): Promise<ConnectorSpendSample[]> {
      const samples = this.fetchAnalytics ? await this.fetchAnalytics(creds, options) : [];
      if (samples.length === 0) return [];
      const computeHours = samples.reduce(
        (sum, s) => sum + (s.metrics.computeSeconds ?? 0) / 3600,
        0,
      );
      // Estimate Neon compute rate ($0.16 / CU-hr) only when real consumption is reported
      const cents = Math.round(computeHours * 16);
      return [
        {
          serviceExternalId: samples[0]?.serviceExternalId ?? null,
          periodStart: options.since,
          periodEnd: options.until,
          currency: "USD",
          amountCents: cents,
          breakdown: { computeHours: Number(computeHours.toFixed(2)) },
        },
      ];
    },

    async execute(_creds, action) {
      return executeStub("Neon", action);
    },
    async destroy(creds, externalId) {
      if (!externalId || externalId.startsWith("draft:")) {
        return { ok: true, summary: "Removed draft Neon database." };
      }
      const res = await providerFetch(
        fetchImpl,
        neonUrl(`/projects/${encodeURIComponent(externalId)}`, creds),
        {
          method: "DELETE",
          headers: bearerHeaders(creds.token),
        },
      );
      if (!res.ok && res.status !== 404) {
        const text = await res.text().catch(() => "");
        return {
          ok: false,
          summary: `Neon project deletion failed (${res.status}): ${text.slice(0, 180)}`,
        };
      }
      return { ok: true, summary: `Deleted Neon Postgres project ${externalId}.` };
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
    capabilities: {
      canProvision: true,
      canDeploy: false,
      canSyncEnv: false,
      canDestroy: true,
      canRollback: false,
      canFetchAnalytics: true,
      canFetchSpend: true,
    },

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
    async provision(creds, input) {
      if (!creds.email?.trim()) {
        return {
          ok: false,
          message: "Upstash provisioning requires your Upstash account email alongside the API key.",
        };
      }
      const region = input.region || "us-east-1";
      const res = await providerFetch(fetchImpl, `${UPSTASH_API}/redis/database`, {
        method: "POST",
        headers: {
          ...basicAuthHeaders(creds.email.trim(), creds.token),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: input.name,
          region: "global",
          primary_region: region,
          tls: true,
        }),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return {
          ok: false,
          message: `Upstash Redis creation failed (${res.status}): ${text.slice(0, 200)}`,
        };
      }
      const db = (await res.json()) as {
        database_id: string;
        database_name: string;
        endpoint?: string;
        port?: number;
        password?: string;
        rest_token?: string;
        region?: string;
      };
      const restUrl = db.endpoint ? `https://${db.endpoint}` : "";
      const redisUrl =
        db.endpoint && db.password
          ? `rediss://default:${encodeURIComponent(db.password)}@${db.endpoint}:${db.port ?? 6379}`
          : "";
      const outputs: Record<string, string> = {};
      if (redisUrl) outputs.REDIS_URL = redisUrl;
      if (restUrl) outputs.UPSTASH_REDIS_REST_URL = restUrl;
      if (db.rest_token) outputs.UPSTASH_REDIS_REST_TOKEN = db.rest_token;

      return {
        ok: true,
        externalId: db.database_id,
        name: db.database_name,
        url: restUrl || null,
        region: db.region ?? region,
        outputs,
        metadata: { endpoint: db.endpoint ?? null, state: "active" },
      };
    },

    async fetchAnalytics(creds, options): Promise<ConnectorAnalyticsSample[]> {
      if (!creds.email?.trim()) return [];
      const ids = options.resourceIds ?? [];
      const out: ConnectorAnalyticsSample[] = [];
      for (const dbId of ids.slice(0, 10)) {
        const res = await providerFetch(
          fetchImpl,
          `${UPSTASH_API}/redis/stats/${encodeURIComponent(dbId)}`,
          { headers: basicAuthHeaders(creds.email.trim(), creds.token) },
        );
        if (!res.ok) continue;
        const stats = (await res.json()) as {
          total_monthly_requests?: number;
          total_monthly_storage?: number;
          current_memory?: number;
          daily_net_commands?: Array<{ x?: string; y?: number }>;
        };
        const now = new Date();
        const dayStart = new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
        );
        out.push({
          serviceExternalId: dbId,
          category: "cache",
          bucketStart: dayStart,
          bucketEnd: new Date(dayStart.getTime() + 24 * 60 * 60 * 1000),
          metrics: {
            monthlyRequests: stats.total_monthly_requests ?? 0,
            memoryBytes: stats.current_memory ?? 0,
          },
        });
      }
      return out;
    },

    async fetchSpend(creds, options): Promise<ConnectorSpendSample[]> {
      if (!creds.email?.trim()) return [];
      const res = await providerFetch(fetchImpl, `${UPSTASH_API}/redis/databases`, {
        headers: basicAuthHeaders(creds.email.trim(), creds.token),
      });
      if (!res.ok) return [];
      const dbs = (await res.json()) as Array<{
        database_id?: string;
        database_name?: string;
        monthly_billing?: number;
      }>;
      const samples: ConnectorSpendSample[] = [];
      for (const db of dbs) {
        if (typeof db.monthly_billing === "number") {
          samples.push({
            serviceExternalId: db.database_id ?? null,
            periodStart: options.since,
            periodEnd: options.until,
            currency: "USD",
            amountCents: Math.round(db.monthly_billing * 100),
            breakdown: { databaseName: db.database_name ?? null },
          });
        }
      }
      return samples;
    },

    async execute(_creds, action) {
      return executeStub("Upstash", action);
    },
    async destroy(creds, externalId) {
      if (!externalId || externalId.startsWith("draft:")) {
        return { ok: true, summary: "Removed draft Upstash Redis database." };
      }
      if (!creds.email?.trim()) {
        return {
          ok: false,
          summary: "Upstash deletion requires your Upstash account email alongside the API key.",
        };
      }
      const res = await providerFetch(
        fetchImpl,
        `${UPSTASH_API}/redis/database/${encodeURIComponent(externalId)}`,
        {
          method: "DELETE",
          headers: basicAuthHeaders(creds.email.trim(), creds.token),
        },
      );
      if (!res.ok && res.status !== 404) {
        const text = await res.text().catch(() => "");
        return {
          ok: false,
          summary: `Upstash Redis deletion failed (${res.status}): ${text.slice(0, 180)}`,
        };
      }
      return { ok: true, summary: `Deleted Upstash Redis database ${externalId}.` };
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
