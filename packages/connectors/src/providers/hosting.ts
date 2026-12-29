import { createHmac, timingSafeEqual } from "node:crypto";
import { bearerHeaders, providerFetch, safeIsoDate } from "../http";
import type {
  ConnectorAnalyticsSample,
  ConnectorCredentials,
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

export function createRenderConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  return {
    provider: "render",
    fetchImpl,
    capabilities: {
      canFetchAnalytics: true,
      canFetchSpend: false,
      canTailLogs: true,
      canCheckDeployStatus: true,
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
          suspenders?: string[];
          ownerId?: string;
          environmentId?: string;
          repo?: string;
          branch?: string;
          rootDir?: string;
          serviceDetails?: {
            url?: string;
            region?: string;
            envSpecificDetails?: { dockerfilePath?: string };
          };
        };
      }>;

      const out: SyncedService[] = rows
        .map((r) => r.service)
        .filter((s): s is NonNullable<typeof s> => Boolean(s?.id))
        .map((svc) => {
          const isSuspended = svc.suspended === "suspended";
          const suspenders = Array.isArray(svc.suspenders) ? svc.suspenders : [];
          const billingSuspended = suspenders.some((s) => /billing|quota|limit/i.test(s));
          return {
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
            status: isSuspended ? "down" : "healthy",
            metadata: {
              type: svc.type ?? null,
              resourceType: "service",
              ownerId: svc.ownerId ?? null,
              renderEnvironmentId: svc.environmentId ?? null,
              repo: svc.repo ?? null,
              branch: svc.branch ?? null,
              rootDirectory: svc.rootDir ?? null,
              dockerfile: svc.serviceDetails?.envSpecificDetails?.dockerfilePath ?? null,
              suspenders,
              healthCode: isSuspended
                ? billingSuspended
                  ? "quota_exceeded"
                  : "suspended"
                : null,
              healthReason: isSuspended
                ? suspenders.length > 0
                  ? `Render service suspended (${suspenders.join(", ")})`
                  : "Render service suspended"
                : null,
            },
          };
        });

      // Best-effort read-only discovery of Render Managed Postgres and Render Key Value (Redis)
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
          const pgSt = (pg.status ?? "").toLowerCase();
          const status: SyncedService["status"] =
            pgSt === "available"
              ? "healthy"
              : pgSt === "suspended" || pgSt === "unavailable" || pgSt === "failed"
                ? "down"
                : pgSt
                  ? "degraded"
                  : "unknown";
          out.push({
            externalId: pg.id,
            name: pg.name ?? pg.id,
            kind: "database",
            url: `https://dashboard.render.com/d/${pg.id}`,
            region: pg.region ?? null,
            status,
            metadata: {
              resourceType: "postgres",
              ownerId: pg.ownerId ?? null,
              renderEnvironmentId: pg.environmentId ?? null,
              pgVersion: pg.version ?? null,
              healthCode: status === "down" ? "suspended" : status === "degraded" ? "degraded" : null,
              healthReason:
                status !== "healthy" && pg.status
                  ? `Render Postgres status: ${pg.status}`
                  : null,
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
          const kvSt = (kv.status ?? "").toLowerCase();
          const status: SyncedService["status"] =
            kvSt === "available"
              ? "healthy"
              : kvSt === "suspended" || kvSt === "unavailable" || kvSt === "failed"
                ? "down"
                : kvSt
                  ? "degraded"
                  : "unknown";
          out.push({
            externalId: kv.id,
            name: kv.name ?? kv.id,
            kind: "cache",
            url: `https://dashboard.render.com/r/${kv.id}`,
            region: kv.region ?? null,
            status,
            metadata: {
              resourceType: "key_value",
              ownerId: kv.ownerId ?? null,
              renderEnvironmentId: kv.environmentId ?? null,
              healthCode: status === "down" ? "suspended" : status === "degraded" ? "degraded" : null,
              healthReason:
                status !== "healthy" && kv.status
                  ? `Render Key Value status: ${kv.status}`
                  : null,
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
        const first = services.find((s) => s.metadata.resourceType === "service");
        if (!first) return [];
        return this.listDeployments(creds, { resourceId: first.externalId, limit });
      }
      if (serviceId.startsWith("dpg-") || serviceId.startsWith("red-") || serviceId.startsWith("kv-")) {
        return [];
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
      if (
        !options.resourceId ||
        options.resourceId.startsWith("dpg-") ||
        options.resourceId.startsWith("red-") ||
        options.resourceId.startsWith("kv-")
      ) {
        return null;
      }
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

    async fetchAnalytics(creds, options): Promise<ConnectorAnalyticsSample[]> {
      const resourceIds = (options.resourceIds ?? []).slice(0, 8);
      if (resourceIds.length === 0) return [];
      const startTime = options.since.toISOString();
      const endTime = options.until.toISOString();
      const spanHours = (options.until.getTime() - options.since.getTime()) / 3_600_000;
      const resolutionSeconds = spanHours <= 48 ? "3600" : "86400";
      const stepMs = Number(resolutionSeconds) * 1000;

      type MetricSeries = {
        resourceId?: string;
        labels?: Array<{ field?: string; value?: string }>;
        values?: Array<{ timestamp?: string; value?: number }>;
      };

      const fetchRenderMetric = async (
        endpoint: string,
        ids: string[],
      ): Promise<MetricSeries[]> => {
        if (ids.length === 0) return [];
        try {
          const params = new URLSearchParams({
            startTime,
            endTime,
            resolutionSeconds,
            resource: ids.join(","),
          });
          const res = await providerFetch(
            fetchImpl,
            `${RENDER_API}/metrics/${endpoint}?${params.toString()}`,
            { headers: bearerHeaders(creds.token) },
          );
          if (!res.ok) return [];
          const body = (await res.json().catch(() => [])) as MetricSeries[];
          return Array.isArray(body) ? body : [];
        } catch {
          return [];
        }
      };

      const webIds = resourceIds.filter((id) => !id.startsWith("dpg-") && !id.startsWith("red-") && !id.startsWith("kv-"));
      const pgIds = resourceIds.filter((id) => id.startsWith("dpg-"));

      const [reqSeries, latSeries, cpuSeries, memSeries, pgConnSeries, pgSizeSeries] =
        await Promise.all([
          fetchRenderMetric("http-requests", webIds),
          fetchRenderMetric("http-latency", webIds),
          fetchRenderMetric("cpu", webIds),
          fetchRenderMetric("memory", webIds),
          fetchRenderMetric("active-connections", pgIds),
          fetchRenderMetric("postgres-database-size", pgIds),
        ]);

      const out: ConnectorAnalyticsSample[] = [];
      const httpMap = new Map<string, { id: string; start: Date; metrics: Record<string, number> }>();
      const computeMap = new Map<string, { id: string; start: Date; metrics: Record<string, number> }>();
      const dbMap = new Map<string, { id: string; start: Date; metrics: Record<string, number> }>();

      const recordSeries = (
        target: Map<string, { id: string; start: Date; metrics: Record<string, number> }>,
        list: MetricSeries[],
        metricKey: string,
        transform?: (v: number) => number,
      ) => {
        for (const s of list) {
          const rid = s.resourceId ?? webIds[0] ?? pgIds[0] ?? "render";
          for (const pt of s.values ?? []) {
            if (!pt.timestamp || typeof pt.value !== "number") continue;
            const start = safeIsoDate(pt.timestamp);
            const key = `${rid}:${start.toISOString()}`;
            let cur = target.get(key);
            if (!cur) {
              cur = { id: rid, start, metrics: {} };
              target.set(key, cur);
            }
            const val = transform ? transform(pt.value) : pt.value;
            cur.metrics[metricKey] = (cur.metrics[metricKey] ?? 0) + val;
          }
        }
      };

      recordSeries(httpMap, reqSeries, "requests");
      recordSeries(httpMap, latSeries, "p95Ms", (v) => Number((v < 20 ? v * 1000 : v).toFixed(1)));
      recordSeries(computeMap, cpuSeries, "cpuPct", (v) => Number((v <= 1 ? v * 100 : v).toFixed(1)));
      recordSeries(computeMap, memSeries, "memoryMb", (v) => Math.round(v > 10_000 ? v / (1024 * 1024) : v));
      recordSeries(dbMap, pgConnSeries, "activeConnections", (v) => Math.round(v));
      recordSeries(dbMap, pgSizeSeries, "storageMb", (v) => Math.round(v > 10_000 ? v / (1024 * 1024) : v));

      for (const b of httpMap.values()) {
        out.push({
          serviceExternalId: b.id,
          category: "http",
          bucketStart: b.start,
          bucketEnd: new Date(b.start.getTime() + stepMs),
          metrics: b.metrics,
        });
      }
      for (const b of computeMap.values()) {
        out.push({
          serviceExternalId: b.id,
          category: "compute",
          bucketStart: b.start,
          bucketEnd: new Date(b.start.getTime() + stepMs),
          metrics: b.metrics,
        });
      }
      for (const b of dbMap.values()) {
        out.push({
          serviceExternalId: b.id,
          category: "database",
          bucketStart: b.start,
          bucketEnd: new Date(b.start.getTime() + stepMs),
          metrics: b.metrics,
        });
      }
      return out;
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
    environments?: {
      edges?: Array<{
        node?: {
          name?: string;
          serviceInstances?: {
            edges?: Array<{
              node?: {
                serviceId?: string;
                latestDeployment?: { status?: string | null } | null;
              };
            }>;
          };
        };
      }>;
    };
  }

  function mapRailwayInstanceHealth(rawStatus: string | null | undefined): {
    status: SyncedService["status"];
    healthCode: string | null;
    healthReason: string | null;
  } {
    const up = (rawStatus ?? "").toUpperCase();
    if (!up || up === "SUCCESS") {
      return { status: "healthy", healthCode: null, healthReason: null };
    }
    if (up === "FAILED" || up === "CRASHED" || up === "OOM_KILLED") {
      return {
        status: "down",
        healthCode: "crashed",
        healthReason: `Railway deployment ${up.toLowerCase().replaceAll("_", " ")}`,
      };
    }
    if (up === "SLEEPING" || up === "REMOVED") {
      return {
        status: "down",
        healthCode: "stopped",
        healthReason: `Railway service ${up.toLowerCase()}`,
      };
    }
    if (
      up === "BUILDING" ||
      up === "DEPLOYING" ||
      up === "INITIALIZING" ||
      up === "RESTARTING"
    ) {
      return {
        status: "degraded",
        healthCode: "degraded",
        healthReason: `Railway deployment ${up.toLowerCase()}`,
      };
    }
    return { status: "healthy", healthCode: null, healthReason: null };
  }

  function pushProjectServices(out: Map<string, SyncedService>, project: RailwayProjectNode) {
    const statusByServiceId = new Map<string, string>();
    for (const envEdge of project.environments?.edges ?? []) {
      for (const instEdge of envEdge.node?.serviceInstances?.edges ?? []) {
        const sid = instEdge.node?.serviceId;
        const st = instEdge.node?.latestDeployment?.status;
        if (sid && st && !statusByServiceId.has(sid)) {
          statusByServiceId.set(sid, st);
        }
      }
    }

    const inner = project.services?.edges ?? [];
    if (inner.length === 0) {
      if (!out.has(project.id)) {
        out.set(project.id, {
          externalId: project.id,
          name: project.name,
          kind: "api",
          url: `https://railway.com/project/${project.id}`,
          region: null,
          status: "healthy",
          metadata: { projectId: project.id, projectName: project.name },
        });
      }
      return;
    }
    for (const sEdge of inner) {
      const rawDeployStatus = statusByServiceId.get(sEdge.node.id) ?? null;
      const health = mapRailwayInstanceHealth(rawDeployStatus);
      out.set(sEdge.node.id, {
        externalId: sEdge.node.id,
        name: `${project.name} / ${sEdge.node.name}`,
        kind: inferRailwayKind(sEdge.node.name),
        url: `https://railway.com/project/${project.id}`,
        region: null,
        status: health.status,
        metadata: {
          projectId: project.id,
          projectName: project.name,
          serviceName: sEdge.node.name,
          latestDeploymentStatus: rawDeployStatus,
          healthCode: health.healthCode,
          healthReason: health.healthReason,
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

    const PROJECT_FIELDS_WITH_STATUS =
      "id name services(first: 30) { edges { node { id name } } } environments(first: 3) { edges { node { name serviceInstances(first: 30) { edges { node { serviceId latestDeployment { status } } } } } } }";
    const PROJECT_FIELDS_BASIC =
      "id name services(first: 30) { edges { node { id name } } }";

    // 1. Workspace-scoped OAuth (`workspace:viewer`)
    try {
      const meData = await gql<{
        me?: { workspaces?: Array<{ id: string; name?: string }> };
      }>(token, "query { me { workspaces { id name } } }");
      const workspaces = meData.me?.workspaces ?? [];
      if (workspaces.length > 0) {
        for (const ws of workspaces.slice(0, 10)) {
          try {
            let wsData: {
              workspace?: { projects?: { edges?: Array<{ node: RailwayProjectNode }> } };
            };
            try {
              wsData = await gql(
                token,
                `query ($workspaceId: String!) { workspace(workspaceId: $workspaceId) { projects(first: 30) { edges { node { ${PROJECT_FIELDS_WITH_STATUS} } } } } }`,
                { workspaceId: ws.id },
              );
            } catch {
              wsData = await gql(
                token,
                `query ($workspaceId: String!) { workspace(workspaceId: $workspaceId) { projects(first: 30) { edges { node { ${PROJECT_FIELDS_BASIC} } } } } }`,
                { workspaceId: ws.id },
              );
            }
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

    // 2. Project-scoped OAuth (`project:viewer`)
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
            let detail: { project?: RailwayProjectNode };
            try {
              detail = await gql(
                token,
                `query ($id: String!) { project(id: $id) { ${PROJECT_FIELDS_WITH_STATUS} } }`,
                { id: proj.id },
              );
            } catch {
              detail = await gql(
                token,
                `query ($id: String!) { project(id: $id) { ${PROJECT_FIELDS_BASIC} } }`,
                { id: proj.id },
              );
            }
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
        let data: {
          projects?: { edges?: Array<{ node: RailwayProjectNode }> };
        };
        try {
          data = await gql(
            token,
            `query { projects(first: 30) { edges { node { ${PROJECT_FIELDS_WITH_STATUS} } } } }`,
          );
        } catch {
          data = await gql(
            token,
            `query { projects(first: 30) { edges { node { ${PROJECT_FIELDS_BASIC} } } } }`,
          );
        }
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
      canFetchAnalytics: false,
      canFetchSpend: false,
      canTailLogs: true,
      canCheckDeployStatus: true,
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
          "Railway connection is missing workspace/project read scopes. Reconnect Railway in Connections and select a workspace or project.",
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

      try {
        if (options?.deploymentId) {
          return await fetchLogsForDeployment(
            options.deploymentId,
            options.resourceId ?? "railway",
          );
        }

        if (options?.resourceId) {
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
              const batch = await fetchLogsForDeployment(firstDep.id, label);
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
      try {
        if (options.deploymentId) {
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

        if (options.resourceId) {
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
    capabilities: {
      canFetchAnalytics: false,
      canFetchSpend: false,
    },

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
          status?: string | null;
          machine_count?: number;
          network?: string;
        }>;
      };
      return (data.apps ?? []).map((app) => {
        const rawSt = (app.status ?? "").toLowerCase();
        let status: SyncedService["status"] = "healthy";
        let healthCode: string | null = null;
        let healthReason: string | null = null;

        if (rawSt === "suspended" || rawSt === "dead" || rawSt === "stopped") {
          status = "down";
          healthCode = "suspended";
          healthReason = `Fly.io app ${rawSt}`;
        } else if (typeof app.machine_count === "number" && app.machine_count === 0) {
          status = "down";
          healthCode = "stopped";
          healthReason = "0 running Fly.io machines";
        } else if (rawSt === "pending") {
          status = "degraded";
          healthCode = "degraded";
          healthReason = "Fly.io app pending";
        }

        return {
          externalId: app.id ?? app.name,
          name: app.name,
          kind: "api",
          url: `https://${app.name}.fly.dev`,
          region: null,
          status,
          metadata: {
            orgSlug,
            appStatus: app.status ?? null,
            machineCount: app.machine_count ?? null,
            network: app.network ?? null,
            healthCode,
            healthReason,
          },
        };
      });
    },

    async listDeployments() {
      return [];
    },

    async tailLogs() {
      return [];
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
    capabilities: {
      canFetchAnalytics: false,
      canFetchSpend: false,
    },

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
        disabled?: boolean;
        account_blocked?: boolean;
        published_deploy?: { state?: string; error_message?: string | null } | null;
        build_settings?: { repo_path?: string; base?: string; repo_branch?: string };
      }>;
      return sites.map((site) => {
        const st = (site.state ?? "").toLowerCase();
        const pubSt = (site.published_deploy?.state ?? "").toLowerCase();
        let status: SyncedService["status"] = "unknown";
        let healthCode: string | null = null;
        let healthReason: string | null = null;

        if (site.disabled || site.account_blocked || st === "disabled" || st === "suspended") {
          status = "down";
          healthCode = "suspended";
          healthReason = site.account_blocked
            ? "Netlify account blocked (billing or usage limit)"
            : "Netlify site disabled or suspended";
        } else if (st === "error" || pubSt === "error") {
          status = "down";
          healthCode = "deploy_failed";
          healthReason =
            site.published_deploy?.error_message?.trim() || "Netlify production deploy failed";
        } else if (st === "processing" || st === "building" || pubSt === "building") {
          status = "degraded";
          healthCode = "degraded";
          healthReason = "Netlify deployment building";
        } else if (st === "current") {
          status = "healthy";
        }

        return {
          externalId: site.id,
          name: site.name,
          kind: "frontend",
          url: site.ssl_url ?? site.url ?? null,
          region: "global-edge",
          status,
          metadata: {
            repo: site.build_settings?.repo_path ?? null,
            rootDirectory: site.build_settings?.base ?? null,
            branch: site.build_settings?.repo_branch ?? null,
            siteState: site.state ?? null,
            healthCode,
            healthReason,
          },
        };
      });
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

    verifyWebhook() {
      return false;
    },
  };
}

function normalizeCoolifyBaseUrl(raw: string | undefined): {
  apiBase: string;
  origin: string;
  host: string;
} {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) {
    throw new Error(
      "Coolify requires your instance URL (e.g. https://coolify.yourdomain.com).",
    );
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error("Invalid Coolify instance URL.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Coolify instance URL must use http:// or https://.");
  }
  const hostLower = parsed.hostname.toLowerCase();
  if (
    hostLower === "169.254.169.254" ||
    hostLower.startsWith("169.254.") ||
    hostLower === "metadata.google.internal"
  ) {
    throw new Error("Coolify instance URL cannot target cloud metadata endpoints.");
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "").replace(/\/api\/v1$/i, "");
  const origin = `${parsed.origin}${cleanPath}`;
  return {
    apiBase: `${origin}/api/v1`,
    origin,
    host: parsed.host,
  };
}

function normalizeCoolifyRepo(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .replace(/^git@github\.com:/i, "")
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/^\/+|\/+$/g, "");
  return cleaned.includes("/") ? cleaned : null;
}

function firstCoolifyUrl(fqdn: string | null | undefined): string | null {
  if (!fqdn) return null;
  const first = fqdn
    .split(",")
    .map((s) => s.trim())
    .find(Boolean);
  if (!first) return null;
  return /^https?:\/\//i.test(first) ? first : `https://${first}`;
}

function mapCoolifyServiceStatus(raw: string | null | undefined): SyncedService["status"] {
  const s = (raw ?? "").toLowerCase();
  if (s.startsWith("running:unhealthy") || s.includes("degraded") || s.includes("restarting")) {
    return "degraded";
  }
  if (s.startsWith("running")) return "healthy";
  if (s.startsWith("exited") || s.startsWith("stopped") || s.startsWith("dead")) {
    return "down";
  }
  return "unknown";
}

function mapCoolifyDeployStatus(
  raw: string | null | undefined,
): SyncedDeployment["status"] {
  switch ((raw ?? "").toLowerCase()) {
    case "finished":
    case "finished_successfully":
    case "success":
      return "ready";
    case "failed":
    case "error":
      return "error";
    case "in_progress":
    case "running":
      return "building";
    case "cancelled-by-user":
    case "cancelled":
    case "canceled":
      return "canceled";
    default:
      return "queued";
  }
}

function inferCoolifyKind(
  name: string,
  imageOrType?: string | null,
  fallback: SyncedService["kind"] = "api",
): SyncedService["kind"] {
  const combined = `${name} ${imageOrType ?? ""}`.toLowerCase();
  if (/umami|plausible|posthog|grafana|prometheus/.test(combined)) return "observability";
  if (/redis|valkey|dragonfly|memcached/.test(combined)) return "cache";
  if (
    fallback === "database" ||
    /postgres|pgbouncer|mysql|mariadb|mongo|clickhouse|cockroach/.test(combined)
  ) {
    return "database";
  }
  if (/inngest|bull|queue|rabbitmq|kafka/.test(combined)) return "queue";
  if (/pipeline|worker|cron|job|transmission/.test(combined)) return "worker";
  if (/api|proxy|backend|server|gateway|auth/.test(combined)) return "api";
  if (/web|app|site|frontend|docs|ui|static-nginx/.test(combined)) return "frontend";
  return fallback;
}

const ANSI_ESCAPE_RE = /\u001B\[[0-9;]*[A-Za-z]/g;

export function createCoolifyConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  return {
    provider: "coolify",
    fetchImpl,
    capabilities: {
      canFetchAnalytics: false,
      canFetchSpend: false,
      canTailLogs: true,
    },

    async verify(creds: ConnectorCredentials): Promise<ConnectorVerifyResult> {
      let base: ReturnType<typeof normalizeCoolifyBaseUrl>;
      try {
        base = normalizeCoolifyBaseUrl(creds.regionUrl);
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : "Invalid Coolify instance URL.",
        };
      }

      const res = await providerFetch(fetchImpl, `${base.apiBase}/applications`, {
        headers: bearerHeaders(creds.token),
      });
      if (!res.ok) {
        return {
          ok: false,
          message:
            res.status === 401 || res.status === 403
              ? `Coolify API rejected the token (${res.status}). Ensure API access is enabled and the token has read permission.`
              : `Coolify API returned ${res.status}`,
        };
      }

      let externalAccountId = `coolify:${base.host.toLowerCase()}`;
      let accountLabel = base.host;

      try {
        const teamRes = await providerFetch(fetchImpl, `${base.apiBase}/teams/current`, {
          headers: bearerHeaders(creds.token),
        });
        if (teamRes.ok) {
          const team = (await teamRes.json()) as { id?: number | string; name?: string };
          if (team.id !== undefined && team.id !== null) {
            externalAccountId = `coolify:${base.host.toLowerCase()}:team:${team.id}`;
          }
          if (team.name?.trim()) {
            accountLabel = `${base.host} · ${team.name.trim()}`;
          }
        }
      } catch {
        // Non-fatal: scoped tokens may not have /teams/current permission.
      }

      return {
        ok: true,
        externalAccountId,
        accountLabel,
      };
    },

    async listResources(creds: ConnectorCredentials): Promise<SyncedService[]> {
      const base = normalizeCoolifyBaseUrl(creds.regionUrl);
      const headers = bearerHeaders(creds.token);

      const [appsRes, servicesRes, dbsRes] = await Promise.allSettled([
        providerFetch(fetchImpl, `${base.apiBase}/applications`, { headers }),
        providerFetch(fetchImpl, `${base.apiBase}/services`, { headers }),
        providerFetch(fetchImpl, `${base.apiBase}/databases`, { headers }),
      ]);

      if (appsRes.status === "fulfilled" && !appsRes.value.ok) {
        if (appsRes.value.status === 401 || appsRes.value.status === 403) {
          throw new Error(`Coolify listResources failed (${appsRes.value.status})`);
        }
      }

      const coolifyHealthMeta = (raw: string | null | undefined) => {
        const status = mapCoolifyServiceStatus(raw);
        const lower = (raw ?? "").toLowerCase();
        if (status === "healthy" || status === "unknown") {
          return { status, healthCode: null as string | null, healthReason: null as string | null };
        }
        if (status === "down") {
          return {
            status,
            healthCode: lower.includes("unhealthy") ? "crashed" : "stopped",
            healthReason: raw
              ? `Coolify container ${raw.replaceAll(":", " ")}`
              : "Coolify container stopped",
          };
        }
        return {
          status,
          healthCode: "degraded",
          healthReason: raw
            ? `Coolify container ${raw.replaceAll(":", " ")}`
            : "Coolify container degraded",
        };
      };

      const out: SyncedService[] = [];
      const seen = new Set<string>();

      if (appsRes.status === "fulfilled" && appsRes.value.ok) {
        const apps = (await appsRes.value.json()) as Array<{
          uuid: string;
          name: string;
          fqdn?: string | null;
          status?: string | null;
          git_repository?: string | null;
          git_branch?: string | null;
          build_pack?: string | null;
          base_directory?: string | null;
          dockerfile_location?: string | null;
        }>;
        for (const app of Array.isArray(apps) ? apps : []) {
          if (!app.uuid || seen.has(app.uuid)) continue;
          seen.add(app.uuid);
          const repo = normalizeCoolifyRepo(app.git_repository);
          const normalizedBaseDir = app.base_directory
            ? app.base_directory.replace(/^\/+/, "").replace(/\/+$/, "") || "."
            : null;
          const h = coolifyHealthMeta(app.status);
          out.push({
            externalId: app.uuid,
            name: app.name,
            kind: inferCoolifyKind(app.name, app.dockerfile_location, "api"),
            url: firstCoolifyUrl(app.fqdn),
            region: base.host,
            status: h.status,
            metadata: {
              coolifyType: "application",
              repo,
              repoFullName: repo,
              branch: app.git_branch ?? null,
              buildPack: app.build_pack ?? null,
              rootDirectory: normalizedBaseDir,
              dockerfile: app.dockerfile_location ?? null,
              rawStatus: app.status ?? null,
              healthCode: h.healthCode,
              healthReason: h.healthReason,
            },
          });
        }
      }

      if (servicesRes.status === "fulfilled" && servicesRes.value.ok) {
        const stacks = (await servicesRes.value.json()) as Array<{
          uuid: string;
          name: string;
          status?: string | null;
          applications?: Array<{
            uuid: string;
            name: string;
            fqdn?: string | null;
            status?: string | null;
            image?: string | null;
          }>;
          databases?: Array<{
            uuid: string;
            name: string;
            status?: string | null;
            image?: string | null;
          }>;
        }>;
        for (const stack of Array.isArray(stacks) ? stacks : []) {
          for (const sub of stack.applications ?? []) {
            if (!sub.uuid || seen.has(sub.uuid)) continue;
            seen.add(sub.uuid);
            const h = coolifyHealthMeta(sub.status ?? stack.status);
            out.push({
              externalId: sub.uuid,
              name: sub.name,
              kind: inferCoolifyKind(sub.name, sub.image, "worker"),
              url: firstCoolifyUrl(sub.fqdn),
              region: base.host,
              status: h.status,
              metadata: {
                coolifyType: "service_app",
                serviceStack: stack.name,
                serviceStackUuid: stack.uuid,
                image: sub.image ?? null,
                rawStatus: sub.status ?? null,
                healthCode: h.healthCode,
                healthReason: h.healthReason,
              },
            });
          }
          for (const db of stack.databases ?? []) {
            if (!db.uuid || seen.has(db.uuid)) continue;
            seen.add(db.uuid);
            const h = coolifyHealthMeta(db.status ?? stack.status);
            out.push({
              externalId: db.uuid,
              name: db.name,
              kind: inferCoolifyKind(db.name, db.image, "database"),
              url: null,
              region: base.host,
              status: h.status,
              metadata: {
                coolifyType: "service_db",
                serviceStack: stack.name,
                serviceStackUuid: stack.uuid,
                image: db.image ?? null,
                rawStatus: db.status ?? null,
                healthCode: h.healthCode,
                healthReason: h.healthReason,
              },
            });
          }
        }
      }

      if (dbsRes.status === "fulfilled" && dbsRes.value.ok) {
        const dbs = (await dbsRes.value.json()) as Array<{
          uuid: string;
          name: string;
          type?: string | null;
          status?: string | null;
          image?: string | null;
        }>;
        for (const db of Array.isArray(dbs) ? dbs : []) {
          if (!db.uuid || seen.has(db.uuid)) continue;
          seen.add(db.uuid);
          const h = coolifyHealthMeta(db.status);
          out.push({
            externalId: db.uuid,
            name: db.name,
            kind: inferCoolifyKind(db.name, db.type ?? db.image, "database"),
            url: null,
            region: base.host,
            status: h.status,
            metadata: {
              coolifyType: "database",
              dbType: db.type ?? null,
              image: db.image ?? null,
              rawStatus: db.status ?? null,
              healthCode: h.healthCode,
              healthReason: h.healthReason,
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
      const base = normalizeCoolifyBaseUrl(creds.regionUrl);
      const limit = Math.min(options?.limit ?? 15, 50);
      const headers = bearerHeaders(creds.token);

      const fetchForApp = async (appUuid: string): Promise<SyncedDeployment[]> => {
        const res = await providerFetch(
          fetchImpl,
          `${base.apiBase}/deployments/applications/${encodeURIComponent(appUuid)}?take=${limit}`,
          { headers },
        );
        if (!res.ok) return [];
        const payload = (await res.json()) as
          | {
              deployments?: Array<{
                deployment_uuid: string;
                status?: string;
                commit?: string | null;
                commit_message?: string | null;
                created_at?: string;
                updated_at?: string;
                is_webhook?: boolean;
                is_api?: boolean;
              }>;
            }
          | Array<{
              deployment_uuid: string;
              status?: string;
              commit?: string | null;
              commit_message?: string | null;
              created_at?: string;
              updated_at?: string;
              is_webhook?: boolean;
              is_api?: boolean;
            }>;
        const rows = Array.isArray(payload) ? payload : (payload.deployments ?? []);
        return rows.map((dep) => {
          const status = mapCoolifyDeployStatus(dep.status);
          const finished =
            status === "ready" || status === "error" || status === "canceled"
              ? dep.updated_at
                ? safeIsoDate(dep.updated_at)
                : null
              : null;
          return {
            externalDeploymentId: dep.deployment_uuid,
            serviceExternalId: appUuid,
            commitSha: dep.commit ?? null,
            commitMessage: dep.commit_message?.trim() || null,
            branch: null,
            environment: "production",
            status,
            url: null,
            preview: false,
            startedAt: safeIsoDate(dep.created_at),
            finishedAt: finished,
            metadata: {
              rawStatus: dep.status ?? null,
              trigger: dep.is_webhook ? "webhook" : dep.is_api ? "api" : "manual",
            },
          };
        });
      };

      if (options?.resourceId) {
        return fetchForApp(options.resourceId);
      }

      const appsRes = await providerFetch(fetchImpl, `${base.apiBase}/applications`, {
        headers,
      });
      if (!appsRes.ok) return [];
      const apps = (await appsRes.json()) as Array<{ uuid: string }>;
      const all: SyncedDeployment[] = [];
      for (const app of (Array.isArray(apps) ? apps : []).slice(0, 5)) {
        const batch = await fetchForApp(app.uuid);
        all.push(...batch);
      }
      return all.slice(0, limit);
    },

    async tailLogs(
      creds: ConnectorCredentials,
      options,
    ): Promise<ConnectorLogEntry[]> {
      const base = normalizeCoolifyBaseUrl(creds.regionUrl);
      const limit = Math.min(options?.limit ?? 60, 200);
      const appUuid = options?.resourceId;
      if (!appUuid) return [];

      const res = await providerFetch(
        fetchImpl,
        `${base.apiBase}/applications/${encodeURIComponent(appUuid)}/logs?lines=${limit}`,
        { headers: bearerHeaders(creds.token) },
      );
      if (!res.ok) return [];
      const payload = (await res.json()) as { logs?: string };
      const rawLogs = typeof payload.logs === "string" ? payload.logs : "";
      if (!rawLogs.trim()) return [];

      const lines = rawLogs
        .replace(ANSI_ESCAPE_RE, "")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(-limit);

      const nowIso = new Date().toISOString();
      return lines.map((line, idx) => {
        const lower = line.toLowerCase();
        const level: ConnectorLogEntry["level"] =
          /\b(error|fatal|exception|panic|err)\b/.test(lower)
            ? "error"
            : /\b(warn|warning)\b/.test(lower)
              ? "warn"
              : "info";
        return {
          id: `coolify-log-${appUuid}-${idx}`,
          timestamp: nowIso,
          level,
          serviceName: appUuid,
          deploymentId: options?.deploymentId ?? null,
          message: line,
        };
      });
    },

    async getDeploymentStatus(creds, options) {
      const base = normalizeCoolifyBaseUrl(creds.regionUrl);
      const headers = bearerHeaders(creds.token);
      try {
        if (options.deploymentId) {
          const res = await providerFetch(
            fetchImpl,
            `${base.apiBase}/deployments/${encodeURIComponent(options.deploymentId)}`,
            { headers },
          );
          if (res.ok) {
            const dep = (await res.json()) as {
              deployment_uuid?: string;
              status?: string;
            };
            if (dep.deployment_uuid) {
              return {
                deploymentId: dep.deployment_uuid,
                status: mapCoolifyDeployStatus(dep.status),
                url: null,
                rawStatus: dep.status ?? null,
              };
            }
          }
        }
        if (options.resourceId) {
          const list = await this.listDeployments(creds, {
            resourceId: options.resourceId,
            limit: 1,
          });
          const latest = list[0];
          if (latest) {
            return {
              deploymentId: latest.externalDeploymentId,
              status: latest.status,
              url: latest.url,
              rawStatus: String(latest.metadata.rawStatus ?? ""),
            };
          }
        }
        return null;
      } catch {
        return null;
      }
    },

    verifyWebhook() {
      return false;
    },
  };
}
