import { bearerHeaders, normalizeBaseUrl, providerFetch } from "../http";
import type {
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

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      const res = await fetchMonitors(creds, 1);
      if (!res.ok) {
        return { ok: false, message: `Better Stack API returned ${res.status}` };
      }
      return {
        ok: true,
        externalAccountId: creds.teamId?.trim() || undefined,
        accountLabel: creds.teamId ? `Team ${creds.teamId}` : "Better Stack",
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
    async execute(_creds, action) {
      return executeStub("Resend", action);
    },
    verifyWebhook() {
      return false;
    },
  };
}
