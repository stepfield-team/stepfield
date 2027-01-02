import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  bearerHeaders,
  isDisallowedBaseUrlHost,
  providerFetch,
  safeIsoDate,
} from "../http";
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
  if (/(?:^|[\s/_-])(?:pgbouncer|proxysql|odyssey|supavisor|pgpool)(?:$|[\s/_-])/.test(lower)) {
    return "db_proxy";
  }
  if (/(?:^|[\s/_-])(?:postgres|postgresql|pg|mysql|mariadb|mongo|mongodb)(?:$|[\s/_-])/.test(lower)) {
    return "database";
  }
  if (/(?:^|[\s/_-])(?:redis|valkey|memcached|keydb)(?:$|[\s/_-])/.test(lower)) {
    return "cache";
  }
  if (/(?:^|[\s/_-])(?:worker|cron|queue|job)(?:$|[\s/_-])/.test(lower)) {
    return "worker";
  }
  if (/(?:^|[\s/_-])(?:proxy|gateway|traefik|nginx|caddy|envoy|haproxy|kong)(?:$|[\s/_-])/.test(lower) && !lower.includes("static")) {
    return "proxy";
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
      canFetchSpend: true,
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
      let ownerId =
        typeof options?.metadata?.ownerId === "string" && options.metadata.ownerId.trim()
          ? options.metadata.ownerId.trim()
          : undefined;
      if (!ownerId) {
        const services = await this.listResources(creds);
        ownerId = services.find((s) => typeof s.metadata.ownerId === "string")?.metadata
          .ownerId as string | undefined;
      }
      if (!ownerId) return [];
      const limit = Math.min(options?.limit ?? 100, 500);
      const params = new URLSearchParams({
        ownerId,
        direction: "backward",
      });
      if (options?.resourceId) {
        params.append("resource", options.resourceId);
      }
      if (options?.since) {
        params.set("startTime", options.since.toISOString());
        params.set("endTime", new Date().toISOString());
      }
      const res = await providerFetch(
        fetchImpl,
        `${RENDER_API}/logs?${params.toString()}`,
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
      return (data.logs ?? []).slice(0, limit).map((entry, idx) => {
        const levelLabel = entry.labels?.find((l) => l.name === "level")?.value?.toLowerCase();
        const svcLabel = entry.labels?.find(
          (l) => l.name === "resource" || l.name === "service",
        )?.value;
        return {
          id: entry.id ?? `render-log-${idx}`,
          timestamp: entry.timestamp ?? new Date().toISOString(),
          level: levelLabel === "error" ? "error" : levelLabel === "warn" ? "warn" : "info",
          serviceName: svcLabel ?? options?.resourceId ?? "render",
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
      const resourceIds = (options.resourceIds ?? []).slice(0, 10);
      if (resourceIds.length === 0) return [];
      const startTime = options.since.toISOString();
      const endTime = options.until.toISOString();
      const spanHours = (options.until.getTime() - options.since.getTime()) / 3_600_000;
      const resolutionSeconds = spanHours <= 24 ? "300" : spanHours <= 168 ? "3600" : "86400";
      const stepMs = Number(resolutionSeconds) * 1000;

      type MetricSeries = {
        resourceId?: string;
        labels?: Array<{ field?: string; value?: string }>;
        values?: Array<{ timestamp?: string; value?: number }>;
      };

      const fetchRenderMetric = async (
        endpoint: string,
        ids: string[],
        extra?: Record<string, string>,
      ): Promise<MetricSeries[]> => {
        if (ids.length === 0) return [];
        try {
          const params = new URLSearchParams({
            startTime,
            endTime,
            resolutionSeconds,
            resource: ids.join(","),
            ...(extra ?? {}),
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

      const webIds = resourceIds.filter(
        (id) => !id.startsWith("dpg-") && !id.startsWith("red-") && !id.startsWith("kv-"),
      );
      const pgIds = resourceIds.filter((id) => id.startsWith("dpg-"));
      const kvIds = resourceIds.filter((id) => id.startsWith("red-") || id.startsWith("kv-"));

      const [
        reqSeries,
        latSeries,
        bwSeries,
        cpuSeries,
        memSeries,
        pgCpuSeries,
        pgMemSeries,
        pgConnSeries,
        pgSizeSeries,
        pgTxidSeries,
        pgReplLagSeries,
        kvCpuSeries,
        kvMemSeries,
        kvConnSeries,
      ] = await Promise.all([
        fetchRenderMetric("http-requests", webIds),
        fetchRenderMetric("http-latency", webIds, { quantile: "0.95" }),
        fetchRenderMetric("bandwidth", webIds),
        fetchRenderMetric("cpu", webIds),
        fetchRenderMetric("memory", webIds),
        fetchRenderMetric("cpu", pgIds),
        fetchRenderMetric("memory", pgIds),
        fetchRenderMetric("active-connections", pgIds),
        fetchRenderMetric("postgres-database-size", pgIds),
        fetchRenderMetric("postgres-transaction-id-exhaustion", pgIds),
        fetchRenderMetric("postgres-replication-slot-lag", pgIds),
        fetchRenderMetric("cpu", kvIds),
        fetchRenderMetric("memory", kvIds),
        fetchRenderMetric("active-connections", kvIds),
      ]);

      const out: ConnectorAnalyticsSample[] = [];
      const httpMap = new Map<string, { id: string; start: Date; metrics: Record<string, number> }>();
      const computeMap = new Map<string, { id: string; start: Date; metrics: Record<string, number> }>();
      const dbMap = new Map<string, { id: string; start: Date; metrics: Record<string, number> }>();
      const kvMap = new Map<string, { id: string; start: Date; metrics: Record<string, number> }>();

      const recordSeries = (
        target: Map<string, { id: string; start: Date; metrics: Record<string, number> }>,
        list: MetricSeries[],
        metricKey: string,
        fallbackId: string,
        transform?: (v: number) => number,
        mode: "sum" | "max" = "sum",
      ) => {
        for (const s of list) {
          const rid = s.resourceId ?? fallbackId;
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
            cur.metrics[metricKey] =
              mode === "max"
                ? Math.max(cur.metrics[metricKey] ?? 0, val)
                : (cur.metrics[metricKey] ?? 0) + val;
          }
        }
      };

      const webFallback = webIds[0] ?? "render";
      const pgFallback = pgIds[0] ?? "render-pg";
      const kvFallback = kvIds[0] ?? "render-kv";

      recordSeries(httpMap, reqSeries, "requests", webFallback);
      for (const s of reqSeries) {
        const statusLabel = s.labels?.find(
          (l) => l.field === "statusCode" || l.field === "status",
        )?.value;
        if (!statusLabel) continue;
        const code = Number(statusLabel);
        const rid = s.resourceId ?? webFallback;
        const metricKey =
          (Number.isFinite(code) && code >= 200 && code < 400) || /^2xx|^3xx/i.test(statusLabel)
            ? "count2xx"
            : (Number.isFinite(code) && code >= 400 && code < 500) || /^4xx/i.test(statusLabel)
              ? "count4xx"
              : (Number.isFinite(code) && code >= 500) || /^5xx/i.test(statusLabel)
                ? "count5xx"
                : null;
        if (!metricKey) continue;
        for (const pt of s.values ?? []) {
          if (!pt.timestamp || typeof pt.value !== "number") continue;
          const start = safeIsoDate(pt.timestamp);
          const key = `${rid}:${start.toISOString()}`;
          let cur = httpMap.get(key);
          if (!cur) {
            cur = { id: rid, start, metrics: {} };
            httpMap.set(key, cur);
          }
          cur.metrics[metricKey] = (cur.metrics[metricKey] ?? 0) + pt.value;
        }
      }
      recordSeries(
        httpMap,
        latSeries,
        "p95Ms",
        webFallback,
        (v) => Number((v < 20 ? v * 1000 : v).toFixed(1)),
        "max",
      );
      recordSeries(httpMap, bwSeries, "bandwidthBytes", webFallback);

      recordSeries(
        computeMap,
        cpuSeries,
        "cpuPct",
        webFallback,
        (v) => Number((v <= 1 ? v * 100 : v).toFixed(1)),
        "max",
      );
      recordSeries(
        computeMap,
        memSeries,
        "memoryBytes",
        webFallback,
        (v) => Math.round(v > 10_000 ? v : v * 1024 * 1024),
        "max",
      );

      recordSeries(
        dbMap,
        pgCpuSeries,
        "cpuPct",
        pgFallback,
        (v) => Number((v <= 1 ? v * 100 : v).toFixed(1)),
        "max",
      );
      recordSeries(
        dbMap,
        pgMemSeries,
        "memoryBytes",
        pgFallback,
        (v) => Math.round(v > 10_000 ? v : v * 1024 * 1024),
        "max",
      );
      recordSeries(dbMap, pgConnSeries, "activeConnections", pgFallback, (v) => Math.round(v), "max");
      recordSeries(
        dbMap,
        pgSizeSeries,
        "storageBytes",
        pgFallback,
        (v) => Math.round(v > 10_000 ? v : v * 1024 * 1024),
        "max",
      );
      recordSeries(
        dbMap,
        pgTxidSeries,
        "txidExhaustionPct",
        pgFallback,
        (v) => Number((v <= 1 ? v * 100 : v).toFixed(1)),
        "max",
      );
      recordSeries(dbMap, pgReplLagSeries, "replicationLagBytes", pgFallback, (v) => Math.round(v), "max");

      recordSeries(
        kvMap,
        kvCpuSeries,
        "cpuPct",
        kvFallback,
        (v) => Number((v <= 1 ? v * 100 : v).toFixed(1)),
        "max",
      );
      recordSeries(
        kvMap,
        kvMemSeries,
        "memoryBytes",
        kvFallback,
        (v) => Math.round(v > 10_000 ? v : v * 1024 * 1024),
        "max",
      );
      recordSeries(kvMap, kvConnSeries, "activeConnections", kvFallback, (v) => Math.round(v), "max");

      // Best-effort path-level latency breakdown (spots slow routes like /filter on Render Pro/Team)
      for (const webId of webIds.slice(0, 3)) {
        try {
          const pathRes = await providerFetch(
            fetchImpl,
            `${RENDER_API}/metrics/filters/path?resource=${encodeURIComponent(webId)}&startTime=${encodeURIComponent(startTime)}&endTime=${encodeURIComponent(endTime)}`,
            { headers: bearerHeaders(creds.token) },
          );
          if (!pathRes.ok) continue;
          const pathBody = (await pathRes.json().catch(() => null)) as
            | string[]
            | { paths?: string[] }
            | null;
          const paths = (Array.isArray(pathBody) ? pathBody : pathBody?.paths ?? []).slice(0, 5);
          for (const routePath of paths) {
            if (!routePath || routePath.startsWith("/_next") || routePath.includes(".")) continue;
            const [pLat, pReq] = await Promise.all([
              fetchRenderMetric("http-latency", [webId], { path: routePath, quantile: "0.95" }),
              fetchRenderMetric("http-requests", [webId], { path: routePath }),
            ]);
            const latestLat = pLat[0]?.values?.[pLat[0].values.length - 1];
            const latestReq = pReq[0]?.values?.[pReq[0].values.length - 1];
            if (latestLat?.timestamp && typeof latestLat.value === "number") {
              const start = safeIsoDate(latestLat.timestamp);
              const latMs = Number((latestLat.value < 20 ? latestLat.value * 1000 : latestLat.value).toFixed(1));
              out.push({
                serviceExternalId: webId,
                category: "http",
                bucketStart: start,
                bucketEnd: new Date(start.getTime() + stepMs),
                routePattern: routePath,
                method: "GET",
                metrics: {
                  p95Ms: latMs,
                  requests: typeof latestReq?.value === "number" ? Math.max(1, Math.round(latestReq.value)) : 1,
                },
              });
            }
          }
        } catch {
          // Non-fatal: path filter metrics require eligible Render plans.
        }
      }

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
      for (const b of kvMap.values()) {
        out.push({
          serviceExternalId: b.id,
          category: "cache",
          bucketStart: b.start,
          bucketEnd: new Date(b.start.getTime() + stepMs),
          metrics: b.metrics,
        });
      }
      return out;
    },

    async fetchSpend(creds, options) {
      const headers = bearerHeaders(creds.token);
      const planPriceCents: Record<string, number> = {
        free: 0,
        starter: 700,
        starter_plus: 1500,
        standard: 2500,
        standard_plus: 5000,
        pro: 8500,
        pro_plus: 17500,
        pro_max: 22500,
        pro_ultra: 45000,
      };
      try {
        const res = await providerFetch(fetchImpl, `${RENDER_API}/services?limit=50`, { headers });
        if (!res.ok) return [];
        const rows = (await res.json().catch(() => [])) as Array<{
          service?: { name?: string; serviceDetails?: { plan?: string } };
        }>;
        let baseCents = 0;
        let paidCount = 0;
        const meters: Array<{ label: string; used: string }> = [];
        for (const row of rows) {
          const plan = (row.service?.serviceDetails?.plan ?? "free").toLowerCase();
          const cents = planPriceCents[plan] ?? 0;
          baseCents += cents;
          if (cents > 0) paidCount++;
          if (row.service?.name) {
            meters.push({
              label: row.service.name,
              used: cents > 0 ? `$${(cents / 100).toFixed(0)}/mo (${plan})` : "Free",
            });
          }
        }
        return [
          {
            serviceExternalId: null,
            periodStart: options.since,
            periodEnd: options.until,
            currency: "USD",
            amountCents: baseCents,
            breakdown: {
              planName: paidCount > 0 ? `Paid (${paidCount} paid service${paidCount === 1 ? "" : "s"})` : "Free",
              planTier: paidCount > 0 ? "paid" : "free",
              baseMonthlyCents: baseCents,
              usageCents: 0,
              overageCents: 0,
              billingCycle: "monthly",
              statusNote:
                paidCount > 0
                  ? `Estimated base across ${rows.length} Render service${rows.length === 1 ? "" : "s"}`
                  : `All ${rows.length} Render service${rows.length === 1 ? "" : "s"} on Free tier`,
              source: "plan_detected",
              meters: meters.slice(0, 5),
            },
          },
        ];
      } catch {
        return [];
      }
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
      canFetchAnalytics: true,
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

        if (options?.runtimeOnly) {
          const runVars: Record<string, unknown> = { deploymentId, limit };
          const hasSince = Boolean(options.since && !Number.isNaN(options.since.getTime()));
          if (hasSince) runVars.startDate = options.since!.toISOString();
          const query = hasSince
            ? "query ($deploymentId: String!, $limit: Int, $startDate: DateTime) { deploymentLogs(deploymentId: $deploymentId, limit: $limit, startDate: $startDate) { timestamp message severity } }"
            : "query ($deploymentId: String!, $limit: Int) { deploymentLogs(deploymentId: $deploymentId, limit: $limit) { timestamp message severity } }";
          const res = await gql<{
            deploymentLogs?: Array<{
              timestamp?: string;
              message?: string;
              severity?: string | null;
            }>;
          }>(creds.token, query, runVars);
          const occ = new Map<string, number>();
          for (const row of res.deploymentLogs ?? []) {
            const msg = (row.message ?? "").trim();
            if (!msg) continue;
            const ts = row.timestamp ?? new Date().toISOString();
            const occKey = `${ts}\0${msg}`;
            const count = occ.get(occKey) ?? 0;
            occ.set(occKey, count + 1);
            const h = createHash("sha256")
              .update(`${deploymentId}\0${ts}\0${msg}\0${count}`)
              .digest("hex")
              .slice(0, 16);
            out.push({
              id: `rw-run-${deploymentId}-${h}`,
              timestamp: ts,
              level: mapSeverity(row.severity),
              serviceName: serviceLabel,
              deploymentId,
              message: msg,
            });
          }
          return out;
        }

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

    async fetchAnalytics(creds, options): Promise<ConnectorAnalyticsSample[]> {
      const targetIds = new Set(options.resourceIds ?? []);
      const out: ConnectorAnalyticsSample[] = [];
      const startIso = options.since.toISOString();
      const endIso = options.until.toISOString();
      const spanHours = (options.until.getTime() - options.since.getTime()) / 3_600_000;
      const sampleRateSeconds = spanHours <= 24 ? 300 : spanHours <= 168 ? 3600 : 86400;

      try {
        const { projects } = await discoverProjects(creds.token);
        const byBucket = new Map<
          string,
          { serviceId: string; start: Date; metrics: Record<string, number> }
        >();

        const pushMetric = (serviceId: string, tsSec: number, key: string, value: number) => {
          const start = new Date(tsSec > 1e12 ? tsSec : tsSec * 1000);
          if (Number.isNaN(start.getTime()) || !Number.isFinite(value)) return;
          const bKey = `${serviceId}:${start.toISOString()}`;
          let cur = byBucket.get(bKey);
          if (!cur) {
            cur = { serviceId, start, metrics: {} };
            byBucket.set(bKey, cur);
          }
          cur.metrics[key] = value;
        };

        for (const proj of projects.slice(0, 6)) {
          const projSvcs = (proj.services?.edges ?? [])
            .map((e) => e.node)
            .filter((s) => targetIds.size === 0 || targetIds.has(s.id));
          if (projSvcs.length === 0) continue;

          for (const svc of projSvcs.slice(0, 6)) {
            try {
              const queryMetrics = (measurements: string) =>
                gql<{
                  metrics?: Array<{
                    measurement?: string;
                    values?: Array<{ ts?: number; value?: number }>;
                  }>;
                }>(
                  creds.token,
                  `query ($projectId: String!, $serviceId: String!, $startDate: DateTime!, $endDate: DateTime!, $sampleRateSeconds: Int) {
                    metrics(
                      projectId: $projectId
                      serviceId: $serviceId
                      startDate: $startDate
                      endDate: $endDate
                      sampleRateSeconds: $sampleRateSeconds
                      measurements: [${measurements}]
                    ) {
                      measurement
                      values { ts value }
                    }
                  }`,
                  {
                    projectId: proj.id,
                    serviceId: svc.id,
                    startDate: startIso,
                    endDate: endIso,
                    sampleRateSeconds,
                  },
                );

              let res;
              try {
                res = await queryMetrics(
                  "CPU_USAGE, MEMORY_USAGE_GB, MEMORY_LIMIT_GB, NETWORK_RX_GB, NETWORK_TX_GB, DISK_USAGE_GB",
                );
              } catch {
                res = await queryMetrics(
                  "CPU_USAGE, MEMORY_USAGE_GB, NETWORK_TX_GB, DISK_USAGE_GB",
                );
              }

              for (const series of res.metrics ?? []) {
                const m = (series.measurement ?? "").toUpperCase();
                for (const pt of series.values ?? []) {
                  if (typeof pt.ts !== "number" || typeof pt.value !== "number") continue;
                  if (m === "CPU_USAGE") {
                    pushMetric(
                      svc.id,
                      pt.ts,
                      "cpuPct",
                      Number((pt.value <= 1 ? pt.value * 100 : pt.value).toFixed(1)),
                    );
                  } else if (m === "MEMORY_USAGE_GB") {
                    pushMetric(svc.id, pt.ts, "memoryBytes", Math.round(pt.value * 1024 ** 3));
                  } else if (m === "MEMORY_LIMIT_GB") {
                    pushMetric(svc.id, pt.ts, "memoryLimitBytes", Math.round(pt.value * 1024 ** 3));
                  } else if (m === "NETWORK_RX_GB") {
                    pushMetric(
                      svc.id,
                      pt.ts,
                      "networkRxBps",
                      Math.round((pt.value * 1024 ** 3) / Math.max(1, sampleRateSeconds)),
                    );
                  } else if (m === "NETWORK_TX_GB") {
                    pushMetric(
                      svc.id,
                      pt.ts,
                      "networkTxBps",
                      Math.round((pt.value * 1024 ** 3) / Math.max(1, sampleRateSeconds)),
                    );
                  } else if (m === "DISK_USAGE_GB") {
                    pushMetric(svc.id, pt.ts, "storageBytes", Math.round(pt.value * 1024 ** 3));
                  }
                }
              }
            } catch {
              // Skip if workspace lacks metrics query permission.
            }
          }
        }

        for (const row of byBucket.values()) {
          out.push({
            serviceExternalId: row.serviceId,
            category: "compute",
            bucketStart: row.start,
            bucketEnd: new Date(row.start.getTime() + sampleRateSeconds * 1000),
            metrics: row.metrics,
          });
        }
      } catch {
        // Non-fatal
      }

      return out;
    },

    async fetchSpend(creds, options) {
      try {
        const res = await providerFetch(fetchImpl, RAILWAY_GQL, {
          method: "POST",
          headers: bearerHeaders(creds.token, { "Content-Type": "application/json" }),
          body: JSON.stringify({
            query: `query { me { workspaces { id name plan customer { currentUsage creditBalance } } } }`,
          }),
        });
        if (!res.ok) return [];
        const body = (await res.json().catch(() => null)) as {
          data?: {
            me?: {
              workspaces?: Array<{
                id?: string;
                name?: string;
                plan?: string;
                customer?: { currentUsage?: number; creditBalance?: number };
              }>;
            };
          };
        } | null;
        const ws = body?.data?.me?.workspaces?.[0];
        if (!ws) return [];
        const rawPlan = (ws.plan ?? "FREE").toUpperCase();
        const isFree = rawPlan === "FREE" || rawPlan === "TRIAL";
        const isHobby = rawPlan === "HOBBY";
        const isPro = rawPlan === "PRO";
        const baseMonthlyCents = isHobby ? 500 : isPro ? 2000 : 0;
        const includedCreditDollars = isHobby ? 5 : 0;
        const currentUsageDollars =
          typeof ws.customer?.currentUsage === "number" ? ws.customer.currentUsage : 0;
        const overageDollars = Math.max(0, currentUsageDollars - includedCreditDollars);
        const overageCents = Math.round(overageDollars * 100);
        const usageCents = Math.round(currentUsageDollars * 100);
        const planName = isFree ? "Free / Trial" : isHobby ? "Hobby" : isPro ? "Pro" : rawPlan;
        return [
          {
            serviceExternalId: null,
            periodStart: options.since,
            periodEnd: options.until,
            currency: "USD",
            amountCents: baseMonthlyCents + overageCents,
            breakdown: {
              planName,
              planTier: isFree ? "free" : "paid",
              baseMonthlyCents,
              usageCents,
              overageCents,
              billingCycle: "monthly",
              statusNote:
                overageCents > 0
                  ? `$${overageDollars.toFixed(2)} usage above included plan credit`
                  : isFree
                    ? "Free / trial allowance"
                    : `$${currentUsageDollars.toFixed(2)} current metered usage`,
              source: "provider_api",
            },
          },
        ];
      } catch {
        return [];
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
      canFetchAnalytics: true,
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

    async fetchAnalytics(creds, options): Promise<ConnectorAnalyticsSample[]> {
      const orgSlug = creds.orgSlug?.trim() || "personal";
      const appNames = (options.resourceIds ?? []).slice(0, 8);
      if (appNames.length === 0) return [];

      const spanHours = (options.until.getTime() - options.since.getTime()) / 3_600_000;
      const stepSec = spanHours <= 24 ? 300 : spanHours <= 168 ? 3600 : 86400;
      const startSec = Math.floor(options.since.getTime() / 1000);
      const endSec = Math.ceil(options.until.getTime() / 1000);
      const promBase = `https://api.fly.io/prometheus/${encodeURIComponent(orgSlug)}/api/v1/query_range`;
      const headers = flyAuthHeader(creds.token);

      type FlyPromResult = {
        metric?: Record<string, string>;
        values?: Array<[number, string]>;
      };

      const runProm = async (promql: string): Promise<FlyPromResult[]> => {
        try {
          const qs = new URLSearchParams({
            query: promql,
            start: String(startSec),
            end: String(endSec),
            step: `${stepSec}s`,
          });
          const res = await providerFetch(fetchImpl, `${promBase}?${qs.toString()}`, { headers });
          if (!res.ok) return [];
          const body = (await res.json().catch(() => null)) as {
            status?: string;
            data?: { result?: FlyPromResult[] };
          } | null;
          return body?.status === "success" ? (body.data?.result ?? []) : [];
        } catch {
          return [];
        }
      };

      const regex = appNames.map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
      const [cpuPrimaryRes, memRssRes, memTotalRes, diskRes, netRxRes, netTxRes, httpRes] =
        await Promise.all([
          runProm(`sum by (app) (rate(fly_instance_cpu_seconds_total{app=~"${regex}",mode!="idle"}[5m])) * 100`),
          runProm(`sum by (app) (fly_instance_memory_rss{app=~"${regex}"})`),
          runProm(`sum by (app) (fly_instance_memory_mem_total{app=~"${regex}"})`),
          runProm(`avg by (app) (100 * (1 - fly_instance_filesystem_avail_bytes{app=~"${regex}"} / fly_instance_filesystem_size_bytes{app=~"${regex}"}))`),
          runProm(`sum by (app) (rate(fly_instance_net_recv_bytes_total{app=~"${regex}"}[5m]))`),
          runProm(`sum by (app) (rate(fly_instance_net_sent_bytes_total{app=~"${regex}"}[5m]))`),
          runProm(`sum by (app, status) (increase(fly_edge_http_responses_count{app=~"${regex}"}[${stepSec}s]))`),
        ]);
      const cpuRes =
        cpuPrimaryRes.length > 0
          ? cpuPrimaryRes
          : await runProm(`sum by (app) (rate(fly_instance_cpu{app=~"${regex}",mode!="idle"}[5m])) * 100`);

      const computeMap = new Map<string, { app: string; start: Date; metrics: Record<string, number> }>();
      const httpMap = new Map<string, { app: string; start: Date; metrics: Record<string, number> }>();

      const addCompute = (list: FlyPromResult[], key: string) => {
        for (const r of list) {
          const app = r.metric?.app ?? appNames[0]!;
          for (const [ts, raw] of r.values ?? []) {
            const val = Number(raw);
            if (!Number.isFinite(val)) continue;
            const start = new Date(ts * 1000);
            const k = `${app}:${start.toISOString()}`;
            let cur = computeMap.get(k);
            if (!cur) {
              cur = { app, start, metrics: {} };
              computeMap.set(k, cur);
            }
            cur.metrics[key] = val;
          }
        }
      };

      addCompute(cpuRes, "cpuPct");
      addCompute(memRssRes, "memoryBytes");
      addCompute(memTotalRes, "memoryLimitBytes");
      addCompute(diskRes, "diskPct");
      addCompute(netRxRes, "networkRxBps");
      addCompute(netTxRes, "networkTxBps");

      for (const r of httpRes) {
        const app = r.metric?.app ?? appNames[0]!;
        const code = Number(r.metric?.status ?? 200);
        for (const [ts, raw] of r.values ?? []) {
          const cnt = Number(raw);
          if (!Number.isFinite(cnt) || cnt <= 0) continue;
          const start = new Date(ts * 1000);
          const k = `${app}:${start.toISOString()}`;
          let cur = httpMap.get(k);
          if (!cur) {
            cur = { app, start, metrics: { requests: 0, count2xx: 0, count4xx: 0, count5xx: 0 } };
            httpMap.set(k, cur);
          }
          cur.metrics.requests = (cur.metrics.requests ?? 0) + Math.round(cnt);
          if (code >= 200 && code < 400) cur.metrics.count2xx = (cur.metrics.count2xx ?? 0) + Math.round(cnt);
          else if (code >= 400 && code < 500) cur.metrics.count4xx = (cur.metrics.count4xx ?? 0) + Math.round(cnt);
          else if (code >= 500) cur.metrics.count5xx = (cur.metrics.count5xx ?? 0) + Math.round(cnt);
        }
      }

      const out: ConnectorAnalyticsSample[] = [];
      for (const row of computeMap.values()) {
        if (
          typeof row.metrics.memoryBytes === "number" &&
          typeof row.metrics.memoryLimitBytes === "number" &&
          row.metrics.memoryLimitBytes > 0
        ) {
          row.metrics.memoryPct = Number(
            ((row.metrics.memoryBytes / row.metrics.memoryLimitBytes) * 100).toFixed(1),
          );
        }
        out.push({
          serviceExternalId: row.app,
          category: "compute",
          bucketStart: row.start,
          bucketEnd: new Date(row.start.getTime() + stepSec * 1000),
          metrics: row.metrics,
        });
      }
      for (const row of httpMap.values()) {
        out.push({
          serviceExternalId: row.app,
          category: "http",
          bucketStart: row.start,
          bucketEnd: new Date(row.start.getTime() + stepSec * 1000),
          metrics: row.metrics,
        });
      }
      return out;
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
  if (parsed.username || parsed.password) {
    throw new Error("Coolify instance URL must not contain embedded credentials.");
  }
  if (isDisallowedBaseUrlHost(parsed.hostname)) {
    throw new Error(
      "Coolify instance URL must be a publicly reachable domain (private, local, and internal network hosts are blocked).",
    );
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

export function inferCoolifyKind(
  name: string,
  imageOrType?: string | null,
  fallback: SyncedService["kind"] = "api",
): SyncedService["kind"] {
  const combined = `${name} ${imageOrType ?? ""}`.toLowerCase();
  if (/umami|plausible|posthog|grafana|prometheus/.test(combined)) return "observability";
  if (/pgbouncer|proxysql|odyssey|supavisor|pgpool/.test(combined)) return "db_proxy";
  if (/redis|valkey|dragonfly|memcached|keydb/.test(combined)) return "cache";
  if (
    fallback === "database" ||
    /postgres|postgresql|mysql|mariadb|mongo|clickhouse|cockroach/.test(combined)
  ) {
    return "database";
  }
  if (/inngest|trigger\.dev|trigger-dev|bull|queue|rabbitmq|kafka/.test(combined)) return "queue";
  if (/pipeline|worker|cron|job|transmission/.test(combined)) return "worker";
  if (/static-nginx/.test(combined)) return "frontend";
  if (/api[-_ ]?proxy|reverse[-_ ]?proxy|proxy|gateway|traefik|nginx|caddy|envoy|haproxy|kong/.test(combined)) {
    return "proxy";
  }
  if (/api|backend|server|auth/.test(combined)) return "api";
  if (/web|app|site|frontend|docs|ui/.test(combined)) return "frontend";
  return fallback;
}

const ANSI_ESCAPE_RE = /\u001B\[[0-9;]*[A-Za-z]/g;

function coolifyHeaders(creds: ConnectorCredentials): Record<string, string> {
  const headers: Record<string, string> = {
    ...bearerHeaders(creds.token),
    Accept: "application/json",
  };
  if (creds.cfAccessClientId?.trim() && creds.cfAccessClientSecret?.trim()) {
    headers["CF-Access-Client-Id"] = creds.cfAccessClientId.trim();
    headers["CF-Access-Client-Secret"] = creds.cfAccessClientSecret.trim();
  }
  return headers;
}

async function readCoolifyJson<T>(
  res: Response,
  host: string,
): Promise<{ ok: true; data: T } | { ok: false; gateError?: string }> {
  const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
  const text = await res.text().catch(() => "");
  const trimmed = text.trimStart();
  const looksHtml =
    contentType.includes("text/html") ||
    trimmed.startsWith("<!DOCTYPE") ||
    trimmed.startsWith("<html");

  if (looksHtml) {
    const isCfAccess =
      /cloudflare access/i.test(text) || /cloudflareaccess\.com/i.test(text);
    return {
      ok: false,
      gateError: isCfAccess
        ? `Cloudflare Access is blocking API requests on ${host} (/api/v1/*). Add a Cloudflare Access Service Token on your Coolify connection or add an Access Bypass policy for /api/v1/*.`
        : `${host} returned an HTML login page instead of Coolify JSON on /api/v1/*. Check your reverse proxy or Access policy.`,
    };
  }

  if (!res.ok) return { ok: false };
  try {
    return { ok: true, data: JSON.parse(text) as T };
  } catch {
    return { ok: false };
  }
}

export function createCoolifyConnector(
  fetchImpl: typeof fetch = fetch,
): ProviderConnector {
  return {
    provider: "coolify",
    fetchImpl,
    capabilities: {
      canFetchAnalytics: true,
      canFetchSpend: true,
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

      const headers = coolifyHeaders(creds);
      const res = await providerFetch(fetchImpl, `${base.apiBase}/applications`, {
        headers,
      });
      const parsed = await readCoolifyJson<unknown>(res, base.host);
      if (!parsed.ok) {
        if (parsed.gateError) {
          return { ok: false, message: parsed.gateError };
        }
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
          headers,
        });
        const teamParsed = await readCoolifyJson<{ id?: number | string; name?: string }>(
          teamRes,
          base.host,
        );
        if (teamParsed.ok) {
          const team = teamParsed.data;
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
      const headers = coolifyHeaders(creds);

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

      if (appsRes.status === "fulfilled") {
        const parsed = await readCoolifyJson<
          Array<{
            uuid: string;
            name: string;
            fqdn?: string | null;
            status?: string | null;
            git_repository?: string | null;
            git_branch?: string | null;
            build_pack?: string | null;
            base_directory?: string | null;
            dockerfile_location?: string | null;
          }>
        >(appsRes.value, base.host);
        if (!parsed.ok && parsed.gateError) {
          throw new Error(parsed.gateError);
        }
        const apps = parsed.ok ? parsed.data : [];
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

      if (servicesRes.status === "fulfilled") {
        const parsed = await readCoolifyJson<
          Array<{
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
          }>
        >(servicesRes.value, base.host);
        const stacks = parsed.ok ? parsed.data : [];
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
                serviceName: sub.name,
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
                serviceName: db.name,
                image: db.image ?? null,
                rawStatus: db.status ?? null,
                healthCode: h.healthCode,
                healthReason: h.healthReason,
              },
            });
          }
        }
      }

      if (dbsRes.status === "fulfilled") {
        const parsed = await readCoolifyJson<
          Array<{
            uuid: string;
            name: string;
            type?: string | null;
            status?: string | null;
            image?: string | null;
          }>
        >(dbsRes.value, base.host);
        const dbs = parsed.ok ? parsed.data : [];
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
      const headers = coolifyHeaders(creds);

      const fetchForApp = async (appUuid: string): Promise<SyncedDeployment[]> => {
        const res = await providerFetch(
          fetchImpl,
          `${base.apiBase}/deployments/applications/${encodeURIComponent(appUuid)}?take=${limit}`,
          { headers },
        );
        const parsed = await readCoolifyJson<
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
            }>
        >(res, base.host);
        if (!parsed.ok) return [];
        const payload = parsed.data;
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
      const limit = Math.min(options?.limit ?? 200, 5000);
      const appUuid = options?.resourceId;
      if (!appUuid) return [];

      const coolifyType =
        typeof options?.metadata?.coolifyType === "string"
          ? options.metadata.coolifyType
          : undefined;
      const serviceStackUuid =
        typeof options?.metadata?.serviceStackUuid === "string"
          ? options.metadata.serviceStackUuid
          : undefined;
      const subServiceName =
        typeof options?.metadata?.serviceName === "string"
          ? options.metadata.serviceName
          : undefined;
      const preferDb =
        options?.serviceKind === "database" ||
        options?.serviceKind === "db_proxy" ||
        options?.serviceKind === "cache" ||
        coolifyType === "database";
      const validSince =
        options?.since && !Number.isNaN(options.since.getTime())
          ? options.since.toISOString()
          : undefined;

      const withSince = (url: string, includeSince: boolean): string =>
        includeSince && validSince ? `${url}&since=${encodeURIComponent(validSince)}` : url;

      const encoded = encodeURIComponent(appUuid);
      const appUrl = `${base.apiBase}/applications/${encoded}/logs?lines=${limit}&show_timestamps=true`;
      const dbUrl = `${base.apiBase}/databases/${encoded}/logs?lines=${limit}&show_timestamps=true`;
      const composeBaseUrl = serviceStackUuid
        ? `${base.apiBase}/services/${encodeURIComponent(serviceStackUuid)}/logs?lines=${limit}&show_timestamps=true`
        : null;
      const composeSubUrl =
        composeBaseUrl && subServiceName
          ? `${composeBaseUrl}&sub_service_name=${encodeURIComponent(subServiceName)}`
          : null;

      const candidates: string[] = [];
      if (coolifyType === "service_app" || coolifyType === "service_db") {
        if (composeSubUrl) candidates.push(composeSubUrl);
        if (composeBaseUrl) candidates.push(composeBaseUrl);
      }
      if (preferDb) {
        candidates.push(dbUrl, appUrl);
      } else if (coolifyType === "application") {
        candidates.push(appUrl);
      } else {
        candidates.push(appUrl, dbUrl);
      }
      if (composeSubUrl && !candidates.includes(composeSubUrl)) candidates.push(composeSubUrl);
      if (composeBaseUrl && !candidates.includes(composeBaseUrl)) candidates.push(composeBaseUrl);

      let rawLogs = "";
      const headers = coolifyHeaders(creds);
      for (const candidate of candidates) {
        let res = await providerFetch(fetchImpl, withSince(candidate, true), {
          headers,
        });
        if (validSince && (res.status === 400 || res.status === 422)) {
          res = await providerFetch(fetchImpl, withSince(candidate, false), {
            headers,
          });
        }
        const parsed = await readCoolifyJson<{ logs?: string }>(res, base.host);
        if (!parsed.ok) {
          if (parsed.gateError) throw new Error(parsed.gateError);
          // Fall through to the next candidate URL on 400/404/422/5xx (e.g. Coolify v4 compose log quirks)
          if (res.status === 401 || res.status === 403) return [];
          continue;
        }
        rawLogs = typeof parsed.data.logs === "string" ? parsed.data.logs : "";
        if (rawLogs.trim()) break;
      }

      if (!rawLogs.trim()) return [];

      const lines = rawLogs
        .replace(ANSI_ESCAPE_RE, "")
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(-limit);

      const now = new Date();
      const nowIso = now.toISOString();
      const dockerTsRe =
        /^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.(\d+))?(?:Z|[+-]\d{2}:?\d{2}))\s+/;
      const jsonTsRe = /"(?:timestampInMs|time|ts|timestamp)"\s*:\s*(?:"([^"]+)"|(\d+(?:\.\d+)?))/i;
      const jsonLevelRe = /"level"\s*:\s*(\d+)/i;
      const todRe = /^\[(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?\s*(AM|PM)?\]/i;
      const occCounts = new Map<string, number>();

      const parseEpochOrIso = (raw: string | number | undefined): string | null => {
        if (raw === undefined || raw === null) return null;
        if (typeof raw === "number" || /^\d+(?:\.\d+)?$/.test(raw)) {
          const n = Number(raw);
          if (!Number.isFinite(n) || n <= 0) return null;
          const ms = n > 1e17 ? n / 1e6 : n > 1e14 ? n / 1e3 : n > 1e11 ? n : n > 1e9 ? n * 1000 : NaN;
          if (!Number.isFinite(ms)) return null;
          const dt = new Date(ms);
          return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
        }
        const norm = raw.replace(" ", "T").replace(/(\.\d{3})\d+(Z|[+-]\d{2}:?\d{2})?$/i, "$1$2");
        const parsedMs = Date.parse(norm);
        return Number.isNaN(parsedMs) ? null : new Date(parsedMs).toISOString();
      };

      return lines.map((line) => {
        let cleanLine = line;
        let tsIso: string | null = null;

        const dockerMatch = dockerTsRe.exec(cleanLine);
        if (dockerMatch) {
          tsIso = parseEpochOrIso(dockerMatch[1]);
          if (tsIso) {
            cleanLine = cleanLine.slice(dockerMatch[0].length).trimStart();
          }
        }

        if (!tsIso) {
          const jMatch = jsonTsRe.exec(cleanLine);
          if (jMatch) {
            tsIso = parseEpochOrIso(jMatch[1] ?? jMatch[2]);
          }
        }

        if (!tsIso) {
          const todMatch = todRe.exec(cleanLine);
          if (todMatch) {
            let hh = Number(todMatch[1]);
            const mm = Number(todMatch[2]);
            const ss = Number(todMatch[3]);
            const ms = todMatch[4] ? Number(todMatch[4].padEnd(3, "0")) : 0;
            const ampm = todMatch[5]?.toUpperCase();
            if (ampm === "PM" && hh < 12) hh += 12;
            else if (ampm === "AM" && hh === 12) hh = 0;
            let cand = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hh, mm, ss, ms);
            if (cand > now.getTime() + 5 * 60_000) cand -= 86_400_000;
            tsIso = new Date(cand).toISOString();
          }
        }

        const finalTs = tsIso ?? nowIso;

        let level: ConnectorLogEntry["level"] = "info";
        const lvlMatch = jsonLevelRe.exec(cleanLine);
        if (lvlMatch) {
          const numLvl = Number(lvlMatch[1]);
          level = numLvl >= 50 ? "error" : numLvl >= 40 ? "warn" : "info";
        } else {
          const strippedFalseErr = cleanLine
            .replace(/"err"\s*:\s*null/gi, "")
            .replace(/"error"\s*:\s*(?:null|false)/gi, "");
          const lower = strippedFalseErr.toLowerCase();
          level = /\b(error|fatal|exception|panic)\b/.test(lower)
            ? "error"
            : /\b(warn|warning)\b/.test(lower)
              ? "warn"
              : "info";
        }

        const occKey = `${finalTs}\0${cleanLine}`;
        const occ = occCounts.get(occKey) ?? 0;
        occCounts.set(occKey, occ + 1);
        const hash = createHash("sha256")
          .update(`${appUuid}\0${finalTs}\0${cleanLine}\0${occ}`)
          .digest("hex")
          .slice(0, 16);

        return {
          id: `coolify-${hash}`,
          timestamp: finalTs,
          level,
          serviceName: appUuid,
          deploymentId: options?.deploymentId ?? null,
          message: cleanLine,
        };
      });
    },

    async getDeploymentStatus(creds, options) {
      const base = normalizeCoolifyBaseUrl(creds.regionUrl);
      const headers = coolifyHeaders(creds);
      try {
        if (options.deploymentId) {
          const res = await providerFetch(
            fetchImpl,
            `${base.apiBase}/deployments/${encodeURIComponent(options.deploymentId)}`,
            { headers },
          );
          const parsed = await readCoolifyJson<{
            deployment_uuid?: string;
            status?: string;
          }>(res, base.host);
          if (parsed.ok && parsed.data.deployment_uuid) {
            return {
              deploymentId: parsed.data.deployment_uuid,
              status: mapCoolifyDeployStatus(parsed.data.status),
              url: null,
              rawStatus: parsed.data.status ?? null,
            };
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

    async fetchAnalytics(creds, options): Promise<ConnectorAnalyticsSample[]> {
      const base = normalizeCoolifyBaseUrl(creds.regionUrl);
      const headers = coolifyHeaders(creds);
      const resourceIds = (options.resourceIds ?? []).slice(0, 12);
      const spanMin = Math.max(
        15,
        Math.min(1440, Math.round((options.until.getTime() - options.since.getTime()) / 60_000)),
      );
      const out: ConnectorAnalyticsSample[] = [];

      type SentinelPoint = { timestamp_ms?: number; timestamp?: string | number; value?: number };
      type SentinelPayload = {
        cpu?: SentinelPoint[];
        memory?: SentinelPoint[];
        disk?: SentinelPoint[];
        load?: SentinelPoint[];
        network?: SentinelPoint[];
        network_rx?: SentinelPoint[];
        network_tx?: SentinelPoint[];
      };

      const ingestSentinel = (
        serviceExternalId: string,
        category: "compute" | "database",
        payload: SentinelPayload,
      ) => {
        const byBucket = new Map<string, { start: Date; metrics: Record<string, number> }>();
        const pushPts = (pts: SentinelPoint[] | undefined, key: string) => {
          for (const pt of pts ?? []) {
            if (typeof pt.value !== "number" || !Number.isFinite(pt.value)) continue;
            const rawTs = pt.timestamp_ms ?? pt.timestamp;
            if (rawTs === undefined || rawTs === null) continue;
            const dt =
              typeof rawTs === "number"
                ? new Date(rawTs > 1e12 ? rawTs : rawTs * 1000)
                : new Date(rawTs);
            if (Number.isNaN(dt.getTime())) continue;
            const k = dt.toISOString();
            let cur = byBucket.get(k);
            if (!cur) {
              cur = { start: dt, metrics: {} };
              byBucket.set(k, cur);
            }
            cur.metrics[key] = pt.value;
          }
        };

        pushPts(payload.cpu, "cpuPct");
        pushPts(payload.memory, "memoryPct");
        pushPts(payload.disk, "diskPct");
        pushPts(payload.load, "load1m");
        pushPts(payload.network_rx, "networkRxBps");
        pushPts(payload.network_tx ?? payload.network, "networkTxBps");

        for (const row of byBucket.values()) {
          out.push({
            serviceExternalId,
            category,
            bucketStart: row.start,
            bucketEnd: new Date(row.start.getTime() + 60_000),
            metrics: row.metrics,
          });
        }
      };

      // 1. Fail-fast preflight + Host VPS Sentinel metrics (`GET /api/v1/servers`)
      // Detects Cloudflare Access HTML login gates in <1s instead of retrying 24 sequential requests.
      let serversList: Array<{ uuid?: string }> = [];
      try {
        const srvRes = await providerFetch(fetchImpl, `${base.apiBase}/servers`, { headers });
        const srvParsed = await readCoolifyJson<Array<{ uuid?: string }>>(srvRes, base.host);
        if (!srvParsed.ok && srvParsed.gateError) {
          throw new Error(srvParsed.gateError);
        }
        if (srvParsed.ok && Array.isArray(srvParsed.data)) {
          serversList = srvParsed.data;
        }
      } catch (err) {
        if (err instanceof Error && /cloudflare access|html login page/i.test(err.message)) {
          throw err;
        }
      }

      // 2. Per-application and per-database Sentinel container metrics (probe first resource, then parallelize; fail-fast on 404/405)
      let appMetricsSupported = true;
      let dbMetricsSupported = true;
      let serverMetricsSupported = true;
      const coveredResources = new Set<string>();
      const queue = [...resourceIds];

      const probeResourceMetrics = async (uuid: string) => {
        if (appMetricsSupported) {
          try {
            const appRes = await providerFetch(
              fetchImpl,
              `${base.apiBase}/applications/${encodeURIComponent(uuid)}/metrics?minutes=${spanMin}&types=cpu,memory,disk,network`,
              { headers },
            );
            if (appRes.status === 404 || appRes.status === 405) {
              appMetricsSupported = false;
            } else {
              const appParsed = await readCoolifyJson<SentinelPayload>(appRes, base.host);
              if (!appParsed.ok && appParsed.gateError) {
                throw new Error(appParsed.gateError);
              }
              if (
                appParsed.ok &&
                (appParsed.data.cpu?.length ||
                  appParsed.data.memory?.length ||
                  appParsed.data.disk?.length)
              ) {
                coveredResources.add(uuid);
                ingestSentinel(uuid, "compute", appParsed.data);
                return;
              }
            }
          } catch (err) {
            if (err instanceof Error && /cloudflare access|html login page/i.test(err.message)) {
              throw err;
            }
          }
        }

        if (dbMetricsSupported) {
          try {
            const dbRes = await providerFetch(
              fetchImpl,
              `${base.apiBase}/databases/${encodeURIComponent(uuid)}/metrics?minutes=${spanMin}&types=cpu,memory,disk`,
              { headers },
            );
            if (dbRes.status === 404 || dbRes.status === 405) {
              dbMetricsSupported = false;
            } else {
              const dbParsed = await readCoolifyJson<SentinelPayload>(dbRes, base.host);
              if (!dbParsed.ok && dbParsed.gateError) {
                throw new Error(dbParsed.gateError);
              }
              if (
                dbParsed.ok &&
                (dbParsed.data.cpu?.length ||
                  dbParsed.data.memory?.length ||
                  dbParsed.data.disk?.length)
              ) {
                coveredResources.add(uuid);
                ingestSentinel(uuid, "database", dbParsed.data);
              }
            }
          } catch (err) {
            if (err instanceof Error && /cloudflare access|html login page/i.test(err.message)) {
              throw err;
            }
          }
        }
      };

      const firstUuid = queue.shift();
      if (firstUuid) {
        await probeResourceMetrics(firstUuid);
      }
      if (queue.length > 0 && (appMetricsSupported || dbMetricsSupported)) {
        const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
          while (queue.length > 0 && (appMetricsSupported || dbMetricsSupported)) {
            const uuid = queue.shift();
            if (!uuid) break;
            await probeResourceMetrics(uuid);
          }
        });
        await Promise.all(workers);
      }

      // 3. Host VPS Sentinel metrics (`GET /api/v1/servers/{uuid}/metrics`) for services without per-container metrics
      const uncovered = resourceIds.filter((id) => !coveredResources.has(id));
      if (
        serverMetricsSupported &&
        serversList.length > 0 &&
        (uncovered.length > 0 || resourceIds.length === 0)
      ) {
        await Promise.all(
          serversList.slice(0, 3).map(async (srv) => {
            if (!srv.uuid || !serverMetricsSupported) return;
            try {
              const mRes = await providerFetch(
                fetchImpl,
                `${base.apiBase}/servers/${encodeURIComponent(srv.uuid)}/metrics?minutes=${spanMin}&types=cpu,memory,disk,load,network`,
                { headers },
              );
              if (mRes.status === 404 || mRes.status === 405) {
                serverMetricsSupported = false;
                return;
              }
              const parsed = await readCoolifyJson<SentinelPayload>(mRes, base.host);
              if (!parsed.ok) return;
              const targets = uncovered.length > 0 ? uncovered : [srv.uuid];
              for (const tId of targets) {
                ingestSentinel(tId, "compute", parsed.data);
              }
            } catch {
              // Non-fatal
            }
          }),
        );
      }

      return out;
    },

    async fetchSpend(_creds, options) {
      return [
        {
          serviceExternalId: null,
          periodStart: options.since,
          periodEnd: options.until,
          currency: "USD",
          amountCents: 0,
          breakdown: {
            planName: "Self-hosted",
            planTier: "self_hosted",
            baseMonthlyCents: 0,
            usageCents: 0,
            overageCents: 0,
            billingCycle: "monthly",
            statusNote: "Self-hosted on your own VM — $0 Coolify platform fee",
            source: "plan_detected",
          },
        },
      ];
    },

    verifyWebhook() {
      return false;
    },
  };
}
