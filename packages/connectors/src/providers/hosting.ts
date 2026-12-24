import { createHmac, timingSafeEqual } from "node:crypto";
import { bearerHeaders, providerFetch, safeIsoDate } from "../http";
import type {
  ConnectorCredentials,
  ConnectorDryRunResult,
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

export function createRenderConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  return {
    provider: "render",
    fetchImpl,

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
          repo?: string;
          serviceDetails?: { url?: string; region?: string };
        };
      }>;

      return rows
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
            ownerId: svc.ownerId ?? null,
            repo: svc.repo ?? null,
          },
        }));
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

    async dryRun(_creds, action, payload) {
      return defaultDryRun("Render", action, payload);
    },

    async execute(_creds, action) {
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
        kind: "api",
        url: null,
        region: null,
        status: "healthy",
        metadata: { projectId: project.id, projectName: project.name },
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

    async tailLogs() {
      return [];
    },

    async dryRun(_creds, action, payload) {
      return defaultDryRun("Railway", action, payload);
    },

    async execute(_creds, action) {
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

    verifyWebhook() {
      return false;
    },
  };
}
