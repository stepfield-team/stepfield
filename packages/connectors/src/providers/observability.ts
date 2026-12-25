import { bearerHeaders, normalizeBaseUrl, providerFetch } from "../http";
import type {
  ConnectorAnalyticsSample,
  ConnectorCredentials,
  ConnectorDryRunResult,
  ConnectorExecuteResult,
  ConnectorVerifyResult,
  ProviderConnector,
  SyncedService,
} from "../types";

const BETTER_STACK_MONITORS_URL = "https://uptime.betterstack.com/api/v2/monitors";
const BETTER_STACK_MONITORS_V3_URL = "https://incidents.betterstack.com/api/v3/monitors";
const GA_ADMIN_API = "https://analyticsadmin.googleapis.com/v1beta";
const RESEND_API = "https://api.resend.com";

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
    warnings: [`${providerName} connector operates in read/observe mode.`],
  };
}

function executeStub(providerName: string, action: string): ConnectorExecuteResult {
  return {
    ok: false,
    summary: `Automated "${action}" execution on ${providerName} is disabled in Monitor mode.`,
  };
}

export function createSentryConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  return {
    provider: "sentry",
    fetchImpl,
    capabilities: {
      canProvision: false,
      canDeploy: false,
      canSyncEnv: false,
      canRollback: false,
      canFetchAnalytics: true,
      canFetchSpend: false,
    },

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      const base = normalizeBaseUrl(creds.regionUrl, "https://sentry.io");
      const res = await providerFetch(fetchImpl, `${base}/api/0/organizations/`, {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) {
        return { ok: false, message: `Sentry API returned ${res.status}` };
      }
      const orgs = (await res.json()) as Array<{ id?: string; slug?: string; name?: string }>;
      const first = orgs[0];
      return {
        ok: true,
        externalAccountId: first?.id ?? creds.orgSlug ?? first?.slug ?? undefined,
        accountLabel: first?.name ?? first?.slug ?? "Sentry",
      };
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      const base = normalizeBaseUrl(creds.regionUrl, "https://sentry.io");
      let orgSlug = creds.orgSlug?.trim();
      if (!orgSlug) {
        const orgRes = await providerFetch(fetchImpl, `${base}/api/0/organizations/`, {
          headers: bearerHeaders(creds.token),
        });
        if (!orgRes.ok) throw new Error(`Sentry listOrganizations failed (${orgRes.status})`);
        const orgs = (await orgRes.json()) as Array<{ slug?: string }>;
        orgSlug = orgs[0]?.slug;
      }
      if (!orgSlug) return [];

      const res = await providerFetch(
        fetchImpl,
        `${base}/api/0/organizations/${encodeURIComponent(orgSlug)}/projects/`,
        { headers: bearerHeaders(creds.token) },
      );
      if (!res.ok) throw new Error(`Sentry listResources failed (${res.status})`);
      const projects = (await res.json()) as Array<{
        id: string;
        slug: string;
        name: string;
        platform?: string | null;
        status?: string;
      }>;
      return projects.map((proj) => ({
        externalId: proj.id,
        name: proj.name,
        kind: "observability",
        url: `${base}/organizations/${orgSlug}/projects/${proj.slug}/`,
        region: null,
        status: proj.status === "disabled" ? "unknown" : "healthy",
        metadata: { orgSlug, slug: proj.slug, platform: proj.platform ?? null },
      }));
    },

    async listDeployments() {
      return [];
    },
    async tailLogs() {
      return [];
    },
    async dryRun(_creds, action, payload) {
      return dryRunStub("Sentry", action, payload);
    },
    async fetchAnalytics(creds, options): Promise<ConnectorAnalyticsSample[]> {
      const base = normalizeBaseUrl(creds.regionUrl, "https://sentry.io");
      let orgSlug = creds.orgSlug?.trim();
      if (!orgSlug) {
        const orgRes = await providerFetch(fetchImpl, `${base}/api/0/organizations/`, {
          headers: bearerHeaders(creds.token),
        });
        if (!orgRes.ok) return [];
        const orgs = (await orgRes.json()) as Array<{ slug?: string }>;
        orgSlug = orgs[0]?.slug;
      }
      if (!orgSlug) return [];

      const params = new URLSearchParams({
        field: "sum(quantity)",
        category: "error",
        interval: "1d",
        start: options.since.toISOString(),
        end: options.until.toISOString(),
      });
      for (const projId of options.resourceIds ?? []) {
        params.append("project", projId);
      }

      const res = await providerFetch(
        fetchImpl,
        `${base}/api/0/organizations/${encodeURIComponent(orgSlug)}/stats_v2/?${params.toString()}`,
        { headers: bearerHeaders(creds.token) },
      );
      if (!res.ok) return [];
      const payload = (await res.json()) as {
        intervals?: string[];
        groups?: Array<{
          by?: { project?: number };
          series?: { "sum(quantity)"?: number[] };
        }>;
      };
      const intervals = payload.intervals ?? [];
      const out: ConnectorAnalyticsSample[] = [];
      const groups = payload.groups ?? [];
      for (let i = 0; i < intervals.length; i++) {
        const start = new Date(intervals[i]!);
        if (Number.isNaN(start.getTime())) continue;
        const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
        const total = groups.reduce(
          (sum, g) => sum + Number(g.series?.["sum(quantity)"]?.[i] ?? 0),
          0,
        );
        out.push({
          serviceExternalId: options.resourceIds?.[0] ?? null,
          category: "errors",
          bucketStart: start,
          bucketEnd: end,
          metrics: { errorCount: total },
        });
      }
      return out;
    },

    async execute(_creds, action) {
      return executeStub("Sentry", action);
    },
    verifyWebhook() {
      return false;
    },
  };
}

export function createBetterStackConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  function withTeam(url: string, teamId?: string): string {
    if (!teamId?.trim()) return url;
    const sep = url.includes("?") ? "&" : "?";
    return `${url}${sep}team_id=${encodeURIComponent(teamId.trim())}`;
  }

  async function fetchMonitors(creds: ConnectorCredentials, perPage: number) {
    const primary = await providerFetch(
      fetchImpl,
      withTeam(`${BETTER_STACK_MONITORS_V3_URL}?per_page=${perPage}`, creds.teamId),
      { headers: bearerHeaders(creds.token) },
    );
    if (primary.ok) return primary;
    return providerFetch(
      fetchImpl,
      withTeam(`${BETTER_STACK_MONITORS_URL}?per_page=${perPage}`, creds.teamId),
      { headers: bearerHeaders(creds.token) },
    );
  }

  return {
    provider: "better_stack",
    fetchImpl,
    capabilities: {
      canProvision: false,
      canDeploy: false,
      canSyncEnv: false,
      canRollback: false,
      canFetchAnalytics: true,
      canFetchSpend: false,
    },

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      const res = await fetchMonitors(creds, 1);
      if (!res.ok) {
        return { ok: false, message: `Better Stack API returned ${res.status}` };
      }
      const rawTeam = creds.teamId?.trim();
      const readableTeam = rawTeam && !/^\d+$/.test(rawTeam) ? rawTeam : undefined;
      return {
        ok: true,
        externalAccountId: rawTeam || undefined,
        accountLabel: readableTeam ?? "Better Stack",
      };
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      const res = await fetchMonitors(creds, 50);
      if (!res.ok) throw new Error(`Better Stack listResources failed (${res.status})`);
      const payload = (await res.json()) as {
        data?: Array<{
          id: string;
          attributes?: {
            pronounceable_name?: string;
            url?: string;
            status?: string;
            paused?: boolean;
          };
        }>;
      };
      return (payload.data ?? []).map((item) => {
        const attr = item.attributes;
        return {
          externalId: item.id,
          name: attr?.pronounceable_name ?? attr?.url ?? item.id,
          kind: "observability",
          url: attr?.url ?? null,
          region: null,
          status:
            attr?.status === "up"
              ? "healthy"
              : attr?.status === "down"
                ? "down"
                : attr?.paused
                  ? "unknown"
                  : "degraded",
          metadata: { status: attr?.status ?? null, paused: Boolean(attr?.paused) },
        };
      });
    },

    async listDeployments() {
      return [];
    },
    async tailLogs() {
      return [];
    },
    async dryRun(_creds, action, payload) {
      return dryRunStub("Better Stack", action, payload);
    },
    async fetchAnalytics(creds, options): Promise<ConnectorAnalyticsSample[]> {
      const ids = options.resourceIds ?? [];
      const fromStr = options.since.toISOString().slice(0, 10);
      const toStr = options.until.toISOString().slice(0, 10);
      const out: ConnectorAnalyticsSample[] = [];
      for (const monitorId of ids.slice(0, 15)) {
        const res = await providerFetch(
          fetchImpl,
          withTeam(
            `https://uptime.betterstack.com/api/v2/monitors/${encodeURIComponent(monitorId)}/sla?from=${fromStr}&to=${toStr}`,
            creds.teamId,
          ),
          { headers: bearerHeaders(creds.token) },
        );
        if (!res.ok) continue;
        const body = (await res.json()) as {
          data?: {
            attributes?: {
              availability?: number;
              number_of_incidents?: number;
              total_downtime?: number;
            };
          };
        };
        const attr = body.data?.attributes;
        if (typeof attr?.availability !== "number") continue;
        const now = new Date();
        const dayStart = new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
        );
        out.push({
          serviceExternalId: monitorId,
          category: "uptime",
          bucketStart: dayStart,
          bucketEnd: new Date(dayStart.getTime() + 24 * 60 * 60 * 1000),
          metrics: {
            uptimePct: Number(attr.availability.toFixed(3)),
            incidents: attr.number_of_incidents ?? 0,
            downtimeSeconds: attr.total_downtime ?? 0,
          },
        });
      }
      return out;
    },

    async execute(_creds, action) {
      return executeStub("Better Stack", action);
    },
    verifyWebhook() {
      return false;
    },
  };
}

export function createPostHogConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  return {
    provider: "posthog",
    fetchImpl,
    capabilities: {
      canProvision: false,
      canDeploy: false,
      canSyncEnv: false,
      canRollback: false,
      canFetchAnalytics: true,
      canFetchSpend: false,
    },

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      const base = normalizeBaseUrl(creds.regionUrl, "https://us.posthog.com");
      const res = await providerFetch(fetchImpl, `${base}/api/organizations/`, {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) {
        if (res.status === 403 || res.status === 404) {
          // Project-scoped tokens may lack `organization:read`; fall back to /api/users/@me/.
          const meRes = await providerFetch(fetchImpl, `${base}/api/users/@me/`, {
            headers: bearerHeaders(creds.token),
          });
          if (meRes.ok) {
            const me = (await meRes.json()) as { uuid?: string; email?: string };
            return {
              ok: true,
              externalAccountId: me.uuid ?? undefined,
              accountLabel: me.email ?? "PostHog",
            };
          }
        }
        return { ok: false, message: `PostHog API returned ${res.status}` };
      }
      const data = (await res.json()) as {
        results?: Array<{ id?: string; name?: string }>;
      };
      const first = data.results?.[0];
      let externalAccountId = first?.id;
      let label = first?.name ?? "PostHog";
      if (!externalAccountId) {
        try {
          const meRes = await providerFetch(fetchImpl, `${base}/api/users/@me/`, {
            headers: bearerHeaders(creds.token),
          });
          if (meRes.ok) {
            const me = (await meRes.json()) as { uuid?: string; email?: string };
            externalAccountId = me.uuid;
            if (me.email) label = me.email;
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
      const base = normalizeBaseUrl(creds.regionUrl, "https://us.posthog.com");
      const orgRes = await providerFetch(fetchImpl, `${base}/api/organizations/`, {
        headers: bearerHeaders(creds.token),
      });
      let projectsUrl = `${base}/api/projects/`;
      let orgId: string | undefined;
      if (orgRes.ok) {
        const orgData = (await orgRes.json()) as { results?: Array<{ id: string }> };
        orgId = orgData.results?.[0]?.id;
        if (orgId) {
          projectsUrl = `${base}/api/organizations/${encodeURIComponent(orgId)}/projects/`;
        }
      } else if (orgRes.status !== 403 && orgRes.status !== 404) {
        throw new Error(`PostHog listOrganizations failed (${orgRes.status})`);
      }

      const res = await providerFetch(fetchImpl, projectsUrl, {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) throw new Error(`PostHog listResources failed (${res.status})`);
      const data = (await res.json()) as {
        results?: Array<{ id: number; name: string; timezone?: string }>;
      };
      return (data.results ?? []).map((proj) => ({
        externalId: String(proj.id),
        name: proj.name,
        kind: "observability",
        url: `${base}/project/${proj.id}`,
        region: base.includes("eu.posthog.com") ? "eu" : "us",
        status: "healthy",
        metadata: { timezone: proj.timezone ?? null, organizationId: orgId ?? null },
      }));
    },

    async listDeployments() {
      return [];
    },
    async tailLogs() {
      return [];
    },
    async dryRun(_creds, action, payload) {
      return dryRunStub("PostHog", action, payload);
    },
    async fetchAnalytics(creds, options): Promise<ConnectorAnalyticsSample[]> {
      const base = normalizeBaseUrl(creds.regionUrl, "https://us.posthog.com");
      const ids = options.resourceIds ?? [];
      const days = Math.max(
        1,
        Math.min(30, Math.ceil((options.until.getTime() - options.since.getTime()) / 86_400_000)),
      );
      const out: ConnectorAnalyticsSample[] = [];
      for (const projectId of ids.slice(0, 8)) {
        const res = await providerFetch(
          fetchImpl,
          `${base}/api/projects/${encodeURIComponent(projectId)}/query/`,
          {
            method: "POST",
            headers: bearerHeaders(creds.token, { "Content-Type": "application/json" }),
            body: JSON.stringify({
              query: {
                kind: "HogQLQuery",
                query: `SELECT toStartOfDay(timestamp) AS day, count() AS pageviews, count(DISTINCT person_id) AS visitors FROM events WHERE event = '$pageview' AND timestamp >= now() - INTERVAL ${days} DAY GROUP BY day ORDER BY day ASC`,
              },
            }),
          },
        );
        if (!res.ok) continue;
        const payload = (await res.json()) as {
          results?: Array<[string, number, number]>;
        };
        for (const row of payload.results ?? []) {
          const start = new Date(row[0]);
          if (Number.isNaN(start.getTime())) continue;
          out.push({
            serviceExternalId: projectId,
            category: "traffic",
            bucketStart: start,
            bucketEnd: new Date(start.getTime() + 24 * 60 * 60 * 1000),
            metrics: {
              pageviews: Number(row[1] ?? 0),
              visitors: Number(row[2] ?? 0),
              sessions: Number(row[2] ?? 0),
            },
          });
        }
      }
      return out;
    },

    async execute(_creds, action) {
      return executeStub("PostHog", action);
    },
    verifyWebhook() {
      return false;
    },
  };
}

export function createGoogleAnalyticsConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  return {
    provider: "google_analytics",
    fetchImpl,
    capabilities: {
      canProvision: false,
      canDeploy: false,
      canSyncEnv: false,
      canRollback: false,
      canFetchAnalytics: true,
      canFetchSpend: false,
    },

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      const res = await providerFetch(
        fetchImpl,
        `${GA_ADMIN_API}/accountSummaries?pageSize=5`,
        { headers: bearerHeaders(creds.token) },
      );
      if (!res.ok) {
        return { ok: false, message: `Google Analytics Admin API returned ${res.status}` };
      }
      const data = (await res.json()) as {
        accountSummaries?: Array<{ account?: string; displayName?: string }>;
      };
      const first = data.accountSummaries?.[0];
      let externalAccountId = first?.account;
      let label = first?.displayName ?? "Google Analytics 4";
      if (!externalAccountId) {
        try {
          const meRes = await providerFetch(
            fetchImpl,
            "https://openidconnect.googleapis.com/v1/userinfo",
            { headers: bearerHeaders(creds.token) },
          );
          if (meRes.ok) {
            const me = (await meRes.json()) as { sub?: string; email?: string };
            externalAccountId = me.sub ? `ga:sub:${me.sub}` : undefined;
            if (me.email) label = me.email;
          }
        } catch {
          // Leave undefined when token only carries analytics.readonly scope.
        }
      }
      return {
        ok: true,
        externalAccountId: externalAccountId ?? undefined,
        accountLabel: label,
      };
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      const res = await providerFetch(
        fetchImpl,
        `${GA_ADMIN_API}/accountSummaries?pageSize=50`,
        { headers: bearerHeaders(creds.token) },
      );
      if (!res.ok) throw new Error(`GA4 listResources failed (${res.status})`);
      const data = (await res.json()) as {
        accountSummaries?: Array<{
          account: string;
          displayName?: string;
          propertySummaries?: Array<{
            property: string;
            displayName?: string;
            propertyType?: string;
          }>;
        }>;
      };
      const out: SyncedService[] = [];
      for (const acc of data.accountSummaries ?? []) {
        for (const prop of acc.propertySummaries ?? []) {
          out.push({
            externalId: prop.property,
            name: prop.displayName ?? prop.property,
            kind: "observability",
            url: `https://analytics.google.com/analytics/web/`,
            region: null,
            status: "healthy",
            metadata: {
              account: acc.account,
              accountName: acc.displayName ?? null,
              propertyType: prop.propertyType ?? null,
            },
          });
        }
      }
      return out;
    },

    async listDeployments() {
      return [];
    },
    async tailLogs() {
      return [];
    },
    async dryRun(_creds, action, payload) {
      return dryRunStub("Google Analytics", action, payload);
    },
    async fetchAnalytics(creds, options): Promise<ConnectorAnalyticsSample[]> {
      const ids = options.resourceIds ?? [];
      const startDate = options.since.toISOString().slice(0, 10);
      const endDate = options.until.toISOString().slice(0, 10);
      const out: ConnectorAnalyticsSample[] = [];
      for (const propertyName of ids.slice(0, 8)) {
        const cleanProp = propertyName.startsWith("properties/")
          ? propertyName
          : `properties/${propertyName}`;
        const res = await providerFetch(
          fetchImpl,
          `https://analyticsdata.googleapis.com/v1beta/${cleanProp}:runReport`,
          {
            method: "POST",
            headers: bearerHeaders(creds.token, { "Content-Type": "application/json" }),
            body: JSON.stringify({
              dateRanges: [{ startDate, endDate }],
              dimensions: [{ name: "date" }],
              metrics: [
                { name: "screenPageViews" },
                { name: "activeUsers" },
                { name: "sessions" },
              ],
            }),
          },
        );
        if (!res.ok) continue;
        const report = (await res.json()) as {
          rows?: Array<{
            dimensionValues?: Array<{ value?: string }>;
            metricValues?: Array<{ value?: string }>;
          }>;
        };
        for (const r of report.rows ?? []) {
          const ymd = r.dimensionValues?.[0]?.value ?? "";
          if (ymd.length !== 8) continue;
          const iso = `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}T00:00:00.000Z`;
          const start = new Date(iso);
          out.push({
            serviceExternalId: propertyName,
            category: "traffic",
            bucketStart: start,
            bucketEnd: new Date(start.getTime() + 24 * 60 * 60 * 1000),
            metrics: {
              pageviews: Number(r.metricValues?.[0]?.value ?? 0),
              visitors: Number(r.metricValues?.[1]?.value ?? 0),
              sessions: Number(r.metricValues?.[2]?.value ?? 0),
            },
          });
        }
      }
      return out;
    },

    async execute(_creds, action) {
      return executeStub("Google Analytics", action);
    },
    verifyWebhook() {
      return false;
    },
  };
}

export function createResendConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  return {
    provider: "resend",
    fetchImpl,
    capabilities: {
      canProvision: false,
      canDeploy: false,
      canSyncEnv: false,
      canRollback: false,
      canFetchAnalytics: true,
      canFetchSpend: false,
    },

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      const res = await providerFetch(fetchImpl, `${RESEND_API}/domains?limit=5`, {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) {
        return { ok: false, message: `Resend API returned ${res.status}` };
      }
      const data = (await res.json()) as { data?: Array<{ id?: string; name?: string }> };
      const domains = [...(data.data ?? [])].sort((a, b) =>
        (a.id ?? "").localeCompare(b.id ?? ""),
      );
      const first = domains[0];
      return {
        ok: true,
        externalAccountId: first?.id ?? undefined,
        accountLabel: first?.name ?? `${domains.length} domains`,
      };
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      const res = await providerFetch(fetchImpl, `${RESEND_API}/domains?limit=50`, {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) throw new Error(`Resend listResources failed (${res.status})`);
      const data = (await res.json()) as {
        data?: Array<{
          id: string;
          name: string;
          status?: string;
          region?: string;
        }>;
      };
      return (data.data ?? []).map((dom) => ({
        externalId: dom.id,
        name: dom.name,
        kind: "observability",
        url: `https://resend.com/domains/${dom.id}`,
        region: dom.region ?? null,
        status: dom.status === "verified" ? "healthy" : "degraded",
        metadata: { domainStatus: dom.status ?? null },
      }));
    },

    async listDeployments() {
      return [];
    },
    async tailLogs() {
      return [];
    },
    async dryRun(_creds, action, payload) {
      return dryRunStub("Resend", action, payload);
    },
    async fetchAnalytics(creds, options): Promise<ConnectorAnalyticsSample[]> {
      const res = await providerFetch(fetchImpl, `${RESEND_API}/emails`, {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) return [];
      const payload = (await res.json()) as {
        data?: Array<{
          created_at?: string;
          last_event?: string;
          from?: string;
        }>;
      };
      const byDay = new Map<string, { delivered: number; bounced: number }>();
      for (const email of payload.data ?? []) {
        const dt = email.created_at ? new Date(email.created_at) : null;
        if (!dt || Number.isNaN(dt.getTime()) || dt < options.since) continue;
        const key = dt.toISOString().slice(0, 10);
        const cur = byDay.get(key) ?? { delivered: 0, bounced: 0 };
        const ev = (email.last_event ?? "").toLowerCase();
        if (ev === "bounced" || ev === "complained") cur.bounced += 1;
        else cur.delivered += 1;
        byDay.set(key, cur);
      }
      const out: ConnectorAnalyticsSample[] = [];
      for (const [day, counts] of byDay.entries()) {
        const start = new Date(`${day}T00:00:00.000Z`);
        out.push({
          serviceExternalId: options.resourceIds?.[0] ?? null,
          category: "email",
          bucketStart: start,
          bucketEnd: new Date(start.getTime() + 24 * 60 * 60 * 1000),
          metrics: {
            delivered: counts.delivered,
            bounced: counts.bounced,
          },
        });
      }
      return out;
    },

    async execute(_creds, action) {
      return executeStub("Resend", action);
    },
    verifyWebhook() {
      return false;
    },
  };
}
