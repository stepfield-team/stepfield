import type { AnalyticsSummary, Deployment, Project, Service } from "@stepfield/contracts";
import { PROVIDER_CATALOG } from "@stepfield/connectors/catalog";
import { Badge, Button, Card, Skeleton } from "@stepfield/ui";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Clock,
  Database,
  GitBranch,
  GitCommitHorizontal,
  Globe,
  HardDrive,
  Layers,
  Loader2,
  RefreshCw,
  Rocket,
  Server,
  Shield,
  ShieldCheck,
  Workflow,
} from "lucide-react";
import { useId, useMemo, useState } from "react";
import ChatRoundLine from "reicon-react/icons/ChatRoundLine";
import DiagramTree from "reicon-react/icons/DiagramTree";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "~/lib/api";
import { latestRelease, releaseLabels, serviceRows } from "~/lib/project-views";
import { buildProjectPath, buildWorkspacePath } from "~/lib/workspace-routes";
import { StatusPill, formatRelative } from "./ui";
import { BrandMark, type BrandMarkId } from "./provider-marks";
import { WorkspaceLink } from "./workspace-link";

type Row = ReturnType<typeof serviceRows>[number];
type ListQuery<T> = Pick<
  UseQueryResult<{ items: T[] }>,
  "data" | "isPending" | "isError" | "refetch"
>;
type TrendKey = "latency" | "cpu" | "deployments";

const providers = new Map(PROVIDER_CATALOG.map((p) => [p.id, p.name]));
const kinds: Record<Service["kind"], string> = {
  proxy: "API Proxy",
  api: "API",
  frontend: "Frontend",
  fullstack: "Full stack",
  db_proxy: "DB Pooler",
  database: "Database",
  cache: "Cache",
  queue: "Queue",
  worker: "Worker",
  dns: "DNS",
  observability: "Observability",
  repo: "Repository",
};

const clock = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});
const timeUtc = (iso: string) => clock.format(new Date(iso));

const linkClass =
  "inline-flex shrink-0 items-center gap-1 rounded-md text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent";

// Shared exact grid columns so header and every deployment row align pixel-for-pixel
const DEPLOY_GRID_COLS =
  "@2xl:grid-cols-[minmax(0,1.55fr)_minmax(0,0.8fr)_minmax(0,0.7fr)_7rem_8.5rem]";

function formatBytesShort(bytes: number | null | undefined): string | null {
  if (bytes == null || !Number.isFinite(bytes)) return null;
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
}

function formatNumberCompact(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(Math.round(value));
}

/** Human-readable latency: `112ms` under 1s, `2.8s` up to 60s, `1m 5s` above. */
function formatLatency(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return "—";
  if (ms >= 60_000) {
    const m = Math.floor(ms / 60_000);
    const s = Math.round((ms % 60_000) / 1000);
    return s > 0 ? `${m}m ${s}s` : `${m}m`;
  }
  if (ms >= 1_000) return `${(ms / 1_000).toFixed(ms >= 10_000 ? 0 : 1)}s`;
  return `${Math.round(ms)}ms`;
}

function formatDuration(seconds: number | null | undefined): string | null {
  if (seconds == null || !Number.isFinite(seconds)) return null;
  if (seconds >= 60) {
    const m = Math.floor(seconds / 60);
    const s = Math.round(seconds % 60);
    return s > 0 ? `${m}m ${s}s` : `${m}m`;
  }
  return `${Math.round(seconds)}s`;
}

function kindIcon(kind: Service["kind"]) {
  if (kind === "database") return Database;
  if (kind === "db_proxy") return Layers;
  if (kind === "proxy") return Shield;
  if (kind === "cache") return HardDrive;
  if (kind === "frontend" || kind === "dns") return Globe;
  if (kind === "queue" || kind === "worker") return Workflow;
  return Server;
}

function isDurableRunner(service: Service): boolean {
  return (
    service.provider === "inngest" ||
    service.provider === "trigger_dev" ||
    service.kind === "queue"
  );
}

interface ServiceMetricSlots {
  resourceLabel: string;
  resourceValue: string;
  perfLabel: string;
  perfValue: string;
}

function buildServiceTelemetryMap(summary?: AnalyticsSummary, services: readonly Service[] = []) {
  const map = new Map<string, ServiceMetricSlots>();
  if (!summary) return map;
  const serviceById = new Map(services.map((s) => [s.id, s]));

  const merge = (id: string, next: Partial<ServiceMetricSlots>) => {
    const cur = map.get(id) ?? {
      resourceLabel: "Compute",
      resourceValue: "—",
      perfLabel: "Latency",
      perfValue: "—",
    };
    map.set(id, {
      resourceLabel: next.resourceLabel ?? cur.resourceLabel,
      resourceValue:
        next.resourceValue && next.resourceValue !== "—"
          ? next.resourceValue
          : cur.resourceValue,
      perfLabel: next.perfLabel ?? cur.perfLabel,
      perfValue:
        next.perfValue && next.perfValue !== "—" ? next.perfValue : cur.perfValue,
    });
  };

  for (const c of summary.containers) {
    const svc = serviceById.get(c.serviceId);
    // Never render compute CPU/RAM slots on DNS, repo, observability, or durable job runners
    if (
      svc &&
      (svc.provider === "cloudflare_dns" ||
        svc.kind === "dns" ||
        svc.provider === "github" ||
        svc.kind === "repo" ||
        svc.kind === "observability" ||
        isDurableRunner(svc))
    ) {
      continue;
    }
    const resParts: string[] = [];
    if (c.cpuPct != null) resParts.push(`CPU ${Math.round(c.cpuPct)}%`);
    if (c.memoryPct != null) resParts.push(`RAM ${Math.round(c.memoryPct)}%`);
    else {
      const mem = formatBytesShort(c.memoryBytes);
      if (mem) resParts.push(mem);
    }
    if (resParts.length === 0 && c.activeConnections == null && c.diskPct == null) {
      continue;
    }
    const perf =
      c.activeConnections != null
        ? { perfLabel: "Conns", perfValue: `${Math.round(c.activeConnections)}` }
        : c.diskPct != null
          ? { perfLabel: "Disk", perfValue: `${Math.round(c.diskPct)}%` }
          : {};
    merge(c.serviceId, {
      resourceLabel:
        svc?.kind === "db_proxy"
          ? "Pooler"
          : svc?.kind === "database"
            ? "DB Load"
            : svc?.kind === "cache"
              ? "Cache Load"
              : "Compute",
      resourceValue: resParts.join(" · ") || undefined,
      ...perf,
    });
  }

  // DNS zones & GitHub repositories: show domain-native slots (never CPU/RAM or HTTP TTFB).
  for (const svc of services) {
    const meta = (svc.metadata ?? {}) as Record<string, unknown>;
    if (svc.provider === "cloudflare_dns" || svc.kind === "dns") {
      const records =
        typeof meta.recordCount === "number"
          ? `${meta.recordCount} rec`
          : typeof meta.dnsRecordCount === "number"
            ? `${meta.dnsRecordCount} rec`
            : typeof meta.plan === "string"
              ? meta.plan
              : "Active";
      const proxied =
        typeof meta.proxiedCount === "number"
          ? `${meta.proxiedCount} proxied`
          : typeof meta.sslMode === "string"
            ? meta.sslMode
            : svc.status === "healthy"
              ? "Proxied"
              : svc.status;
      merge(svc.id, {
        resourceLabel: "DNS",
        resourceValue: records,
        perfLabel: "Zone",
        perfValue: proxied,
      });
    } else if (svc.provider === "github" || svc.kind === "repo") {
      const branch =
        typeof meta.defaultBranch === "string" && meta.defaultBranch.trim()
          ? meta.defaultBranch.trim()
          : "main";
      merge(svc.id, {
        resourceLabel: "Branch",
        resourceValue: branch,
        perfLabel: "Access",
        perfValue: meta.private === true ? "Private" : "Public",
      });
    }
  }

  // Durable workflow runners (Inngest / Trigger.dev): show durable execution metrics, NEVER HTTP TTFB.
  for (const svc of services) {
    if (!isDurableRunner(svc)) continue;
    const matchedFns = summary.jobs.functions.filter((f) => f.provider === svc.provider);
    const hasRunRows = matchedFns.length > 0;
    const fnRuns = matchedFns.reduce((sum, f) => sum + f.runs, 0);
    const fnFailed = matchedFns.reduce((sum, f) => sum + f.failed, 0);
    const totalRuns = hasRunRows
      ? fnRuns
      : summary.jobs.providers.includes(svc.provider)
        ? summary.jobs.totalRuns
        : 0;
    const failedRuns = hasRunRows
      ? fnFailed
      : summary.jobs.providers.includes(svc.provider)
        ? summary.jobs.failedRuns
        : 0;
    const p95 = summary.jobs.p95DurationMs;
    merge(svc.id, {
      resourceLabel: "Runs (24h)",
      resourceValue: formatNumberCompact(totalRuns),
      perfLabel: failedRuns > 0 || p95 == null ? "Failed" : "p95 dur",
      perfValue: failedRuns > 0 || p95 == null ? String(failedRuns) : formatLatency(p95),
    });
  }

  // Aggregate real HTTP API metrics per service before synthetic probes so API cards
  // display API-relevant telemetry (Requests / p95 / error rate) rather than TTFB.
  const apiStatsByService = new Map<
    string,
    { requests: number; count5xx: number; p95Ms: number | null }
  >();
  for (const ep of summary.httpApi.endpoints) {
    const cur = apiStatsByService.get(ep.serviceId) ?? {
      requests: 0,
      count5xx: 0,
      p95Ms: null,
    };
    cur.requests += ep.requestCount;
    cur.count5xx += ep.count5xx;
    if (ep.p95Ms != null) {
      cur.p95Ms = cur.p95Ms == null ? ep.p95Ms : Math.max(cur.p95Ms, ep.p95Ms);
    }
    apiStatsByService.set(ep.serviceId, cur);
  }

  for (const [serviceId, stats] of apiStatsByService.entries()) {
    const existing = map.get(serviceId);
    const hasCompute = existing?.resourceLabel === "Compute" && existing.resourceValue !== "—";
    const errRate =
      stats.requests > 0 ? `${((stats.count5xx / stats.requests) * 100).toFixed(1)}%` : null;
    merge(serviceId, {
      ...(hasCompute
        ? {}
        : {
            resourceLabel: "Requests",
            resourceValue: formatNumberCompact(stats.requests),
          }),
      ...(stats.p95Ms != null
        ? { perfLabel: "p95", perfValue: formatLatency(stats.p95Ms) }
        : errRate != null
          ? { perfLabel: "Error rate", perfValue: errRate }
          : {}),
    });
  }

  for (const probe of summary.synthetic.probes) {
    const svc = serviceById.get(probe.serviceId);
    // Preserve API/durable/data-tier metrics — never overwrite with HTTP TTFB probes.
    if (apiStatsByService.has(probe.serviceId)) continue;
    if (
      svc &&
      (isDurableRunner(svc) ||
        svc.kind === "database" ||
        svc.kind === "db_proxy" ||
        svc.kind === "cache" ||
        svc.kind === "worker")
    ) {
      continue;
    }
    const res =
      probe.availabilityPct != null
        ? `${probe.availabilityPct}%`
        : probe.statusCode != null
          ? `HTTP ${probe.statusCode}`
          : undefined;
    merge(probe.serviceId, {
      resourceLabel: "Uptime",
      resourceValue: res,
      perfLabel: "TTFB",
      perfValue: probe.ttfbMs != null ? formatLatency(probe.ttfbMs) : undefined,
    });
  }

  for (const db of summary.database.services) {
    const storage = formatBytesShort(db.storageBytes);
    const conns = db.activeConnections != null ? `${Math.round(db.activeConnections)} conns` : null;
    const perf =
      db.cacheHitRatioPct != null
        ? { perfLabel: "Cache hit", perfValue: `${db.cacheHitRatioPct.toFixed(1)}%` }
        : db.cpuPct != null
          ? { perfLabel: "CPU", perfValue: `${Math.round(db.cpuPct)}%` }
          : { perfLabel: "Conns", perfValue: conns ?? "—" };
    merge(db.serviceId, {
      resourceLabel: "Storage",
      resourceValue: storage ?? conns ?? "—",
      ...perf,
    });
  }

  for (const cache of summary.cache.services) {
    const mem = formatBytesShort(cache.memoryBytes);
    merge(cache.serviceId, {
      resourceLabel: mem ? "Memory" : "Requests",
      resourceValue:
        mem ??
        (cache.monthlyRequests != null
          ? formatNumberCompact(cache.monthlyRequests)
          : "—"),
      perfLabel: cache.hitRatioPct != null ? "Hit rate" : "Ops/s",
      perfValue:
        cache.hitRatioPct != null
          ? `${cache.hitRatioPct.toFixed(1)}%`
          : cache.throughputOps != null
            ? formatNumberCompact(cache.throughputOps)
            : "—",
    });
  }

  return map;
}

function ProjectKpiRow({
  summary,
  loading,
  links,
}: {
  summary?: AnalyticsSummary;
  loading: boolean;
  links: {
    services: string;
    uptime: string;
    deployments: string;
    incidents: string;
  };
}) {
  const kpis = summary?.kpis;
  const onlineServices = kpis?.onlineServices ?? 0;
  const totalServices = kpis?.totalServices ?? 0;
  const onlinePct = totalServices > 0 ? Math.round((onlineServices / totalServices) * 100) : 0;
  const openIncidents = kpis?.openIncidents ?? 0;
  const probeCount = summary?.synthetic.probes.length ?? 0;
  const p95Ms = summary?.httpApi.p95Ms ?? null;
  const reqPerMin = summary?.httpApi.requestsPerMin ?? null;
  const deployRate = kpis?.deploySuccessRate ?? null;
  const avgBuild = formatDuration(summary?.dora.avgBuildSeconds ?? kpis?.avgBuildSeconds);
  const errorRate = summary?.httpApi.errorRatePct ?? null;
  const unresolvedIssues = kpis?.unresolvedIssues ?? null;

  return (
    <section
      aria-label="Project metrics"
      className="grid grid-cols-2 gap-2.5 @2xl:grid-cols-4"
    >
      {/* 1. Signature Services Online Accent Card — matches Workspace Overview 1:1 */}
      <WorkspaceLink
        href={links.services}
        className="group relative flex min-h-26 flex-col justify-between overflow-hidden rounded-xl bg-accent p-3.5 text-accent-foreground transition-opacity hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <div aria-hidden="true" className="sf-tech-matrix-fade" />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-8 -right-8 size-24 rounded-full bg-white/12 blur-2xl"
        />

        <div className="relative flex items-center justify-between gap-2">
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <span className="flex size-5.5 shrink-0 items-center justify-center rounded-md bg-accent-foreground/14 text-accent-foreground">
              <Server className="size-3" aria-hidden />
            </span>
            <span className="truncate text-xs font-medium text-accent-foreground/90">
              Services online
            </span>
          </span>
          <ChevronRight
            className="size-3.5 shrink-0 text-accent-foreground/65 transition-transform group-hover:translate-x-0.5"
            aria-hidden
          />
        </div>

        <div className="relative my-2">
          {loading && !summary ? (
            <div className="space-y-2">
              <Skeleton className="h-6 w-16 rounded-md bg-accent-foreground/20" />
              <Skeleton className="h-1.5 w-full rounded-full bg-accent-foreground/15" />
            </div>
          ) : (
            <>
              <div className="flex items-baseline gap-1">
                <span className="text-[22px]/none font-semibold tracking-[-0.035em] tabular-nums">
                  {onlineServices}/{totalServices}
                </span>
                <span className="text-xs font-medium text-accent-foreground/80">online</span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-accent-foreground/20">
                <div
                  className="h-full rounded-full bg-accent-foreground transition-[width] duration-300"
                  style={{ width: `${totalServices === 0 ? 0 : Math.max(6, onlinePct)}%` }}
                />
              </div>
            </>
          )}
        </div>

        <div className="relative flex flex-wrap items-center gap-1.5 text-xs">
          <span className="inline-flex shrink-0 items-center rounded-full bg-accent-foreground/15 px-2 py-0.5 font-medium tabular-nums text-accent-foreground">
            {totalServices > 0 ? `${onlinePct}% up` : "Ready"}
          </span>
          <span className="truncate text-accent-foreground/85">
            {openIncidents > 0
              ? `${openIncidents} alert${openIncidents === 1 ? "" : "s"}`
              : totalServices > 0
                ? "All healthy"
                : "No services"}
          </span>
        </div>
      </WorkspaceLink>

      {/* 2. Uptime & Latency */}
      <WorkspaceLink
        href={links.uptime}
        className="group flex min-h-26 flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-3.5 transition-colors hover:border-sf-line-strong hover:bg-sf-panel-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <Activity className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">Uptime</span>
          </span>
          <ChevronRight
            className="size-3.5 shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
            aria-hidden
          />
        </div>

        <div className="my-1.5">
          {loading && !summary ? (
            <Skeleton className="h-6 w-16 rounded-md" />
          ) : (
            <div className="flex flex-wrap items-baseline gap-1.5">
              <span className="text-[22px]/none font-semibold tracking-[-0.03em] tabular-nums text-foreground">
                {kpis?.uptimePct != null ? `${kpis.uptimePct}%` : "—"}
              </span>
              {p95Ms != null ? (
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  p95 {formatLatency(p95Ms)}
                </span>
              ) : null}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
          <span
            className={
              kpis?.uptimePct == null
                ? ""
                : kpis.uptimePct >= 99.5
                  ? "text-status-ok"
                  : "text-status-warn"
            }
          >
            {probeCount > 0
              ? `${probeCount} active ${probeCount === 1 ? "probe" : "probes"}`
              : "No checks yet"}
          </span>
          {reqPerMin != null ? (
            <span className="font-mono tabular-nums">{formatNumberCompact(reqPerMin)} rpm</span>
          ) : null}
        </div>
      </WorkspaceLink>

      {/* 3. Deployments */}
      <WorkspaceLink
        href={links.deployments}
        className="group flex min-h-26 flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-3.5 transition-colors hover:border-sf-line-strong hover:bg-sf-panel-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <Rocket className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">Deployments</span>
          </span>
          <ChevronRight
            className="size-3.5 shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
            aria-hidden
          />
        </div>

        <div className="my-1.5">
          {loading && !summary ? (
            <Skeleton className="h-6 w-14 rounded-md" />
          ) : (
            <div className="flex flex-wrap items-baseline gap-1.5">
              <span className="text-[22px]/none font-semibold tracking-[-0.03em] tabular-nums text-foreground">
                {kpis ? kpis.totalDeployments : "—"}
              </span>
              <span className="text-xs text-muted-foreground">last 24h</span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
          {deployRate != null ? (
            <Badge variant={deployRate < 90 ? "alert" : "ok"} size="sm" radius="md">
              {deployRate}% ready
            </Badge>
          ) : (
            <span className="text-muted-foreground">No builds yet</span>
          )}
          {avgBuild ? (
            <span className="font-mono tabular-nums text-muted-foreground">avg {avgBuild}</span>
          ) : null}
        </div>
      </WorkspaceLink>

      {/* 4. Incidents & Errors */}
      <WorkspaceLink
        href={links.incidents}
        className="group flex min-h-26 flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-3.5 transition-colors hover:border-sf-line-strong hover:bg-sf-panel-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
          <span className="inline-flex min-w-0 items-center gap-1.5">
            <CircleAlert className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">Open incidents</span>
          </span>
          <ChevronRight
            className="size-3.5 shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
            aria-hidden
          />
        </div>

        <div className="my-1.5">
          {loading && !summary ? (
            <Skeleton className="h-6 w-12 rounded-md" />
          ) : (
            <div className="flex flex-wrap items-baseline gap-1.5">
              <span
                className={`text-[22px]/none font-semibold tracking-[-0.03em] tabular-nums ${
                  openIncidents > 0 ? "text-status-alert" : "text-foreground"
                }`}
              >
                {kpis ? openIncidents : "—"}
              </span>
              {errorRate != null ? (
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  {errorRate.toFixed(1)}% err
                </span>
              ) : null}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
          <span className={openIncidents > 0 ? "text-status-alert" : "text-muted-foreground"}>
            {openIncidents > 0 ? "Needs review" : "All clear"}
          </span>
          {unresolvedIssues != null && unresolvedIssues > 0 ? (
            <span className="font-mono tabular-nums text-muted-foreground">
              {unresolvedIssues} {unresolvedIssues === 1 ? "issue" : "issues"}
            </span>
          ) : null}
        </div>
      </WorkspaceLink>
    </section>
  );
}

interface TrendDataset {
  key: TrendKey;
  label: string;
  title: string;
  unit: string;
  isLatency?: boolean;
  isCount?: boolean;
  points: Array<{ ts: number; value: number }>;
}

function formatTrendValue(ds: TrendDataset, value: number): string {
  if (ds.isLatency) return formatLatency(value);
  if (ds.isCount) return String(Math.round(value));
  return `${Math.round(value * 10) / 10}${ds.unit}`;
}

function TelemetryTrendCard({
  summary,
  release,
  boardHref,
  connectionsHref,
}: {
  summary?: AnalyticsSummary;
  release?: Deployment;
  boardHref: string;
  connectionsHref: string;
}) {
  const uid = useId().replace(/:/g, "");

  const datasets = useMemo<TrendDataset[]>(() => {
    if (!summary) return [];
    const list: TrendDataset[] = [];

    const latencyPts = summary.httpApi.series
      .filter((p) => p.p95Ms != null && Number.isFinite(Number(p.bucket)))
      .map((p) => ({ ts: Number(p.bucket), value: Math.round(p.p95Ms!) }));
    if (latencyPts.length >= 2) {
      list.push({
        key: "latency",
        label: "Latency",
        title: "API p95 latency",
        unit: "ms",
        isLatency: true,
        points: latencyPts,
      });
    }

    const cpuPts = summary.compute.series
      .filter((p) => p.cpuPct != null && Number.isFinite(Number(p.bucket)))
      .map((p) => ({ ts: Number(p.bucket), value: Number(p.cpuPct!.toFixed(1)) }));
    if (cpuPts.length >= 2) {
      list.push({
        key: "cpu",
        label: "CPU",
        title: "Compute CPU",
        unit: "%",
        points: cpuPts,
      });
    }

    const deployPts = summary.series.deployments
      .filter((p) => Number.isFinite(Number(p.bucket)))
      .map((p) => ({ ts: Number(p.bucket), value: p.ready + p.error + p.building }));
    if (deployPts.some((p) => p.value > 0)) {
      list.push({
        key: "deployments",
        label: "Deploys",
        title: "Deployments",
        unit: "",
        isCount: true,
        points: deployPts,
      });
    }

    return list;
  }, [summary]);

  const [selectedKey, setSelectedKey] = useState<TrendKey | null>(null);
  const active = datasets.find((d) => d.key === selectedKey) ?? datasets[0] ?? null;

  const stats = useMemo(() => {
    if (!active || active.points.length === 0) return null;
    const vals = active.points.map((p) => p.value);
    const latest = vals[vals.length - 1]!;
    const peak = Math.max(...vals);
    const total = vals.reduce((s, v) => s + v, 0);
    const avg = total / vals.length;
    return {
      latest: active.isCount ? `${total}` : formatTrendValue(active, latest),
      avg: formatTrendValue(active, avg),
      peak: formatTrendValue(active, peak),
      latestLabel: active.isCount ? "Total" : "Latest",
    };
  }, [active]);

  const firstTs = active?.points[0]?.ts;
  const lastTs = active?.points[active.points.length - 1]?.ts;
  const marker = release ? Date.parse(release.startedAt) : NaN;
  const showDeployMarker =
    active != null &&
    active.key !== "deployments" &&
    release?.status === "ready" &&
    firstTs != null &&
    lastTs != null &&
    Number.isFinite(marker) &&
    marker >= firstTs &&
    marker <= lastTs;

  return (
    <Card
      padding="none"
      className="flex h-full flex-col justify-between border-sf-line bg-sf-panel p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3.5 gap-y-1">
          <h2 className="text-[14px]/5 font-semibold tracking-[-0.015em] text-foreground">
            {active ? active.title : "Live telemetry"}
          </h2>
          {stats ? (
            <dl className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-xs">
              <div className="inline-flex items-baseline gap-1">
                <dt className="text-muted-foreground">{stats.latestLabel}</dt>
                <dd className="font-mono font-semibold tabular-nums text-foreground">
                  {stats.latest}
                </dd>
              </div>
              <div className="inline-flex items-baseline gap-1">
                <dt className="text-muted-foreground">Avg</dt>
                <dd className="font-mono tabular-nums text-foreground/85">{stats.avg}</dd>
              </div>
              <div className="inline-flex items-baseline gap-1">
                <dt className="text-muted-foreground">Peak</dt>
                <dd className="font-mono tabular-nums text-foreground/85">{stats.peak}</dd>
              </div>
            </dl>
          ) : (
            <span className="text-xs text-muted-foreground">Last 24h (UTC)</span>
          )}
        </div>

        {datasets.length > 1 ? (
          <div
            role="tablist"
            aria-label="Select metric trend"
            className="inline-flex items-center gap-0.5 rounded-lg border border-sf-line bg-sf-inset p-0.5"
          >
            {datasets.map((ds) => {
              const selected = ds.key === active?.key;
              return (
                <button
                  key={ds.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setSelectedKey(ds.key)}
                  className={`h-6 cursor-pointer rounded-md px-2 text-xs font-medium transition-colors ${
                    selected
                      ? "bg-sf-elevated text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {ds.label}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {active && active.points.length > 0 ? (
        <div className="mt-3 h-40 w-full min-w-0 sm:h-44">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={active.points} margin={{ top: 8, right: 6, left: -12, bottom: 0 }}>
              <defs>
                <linearGradient id={`sf-po-${uid}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.26} />
                  <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="var(--sf-line)" strokeDasharray="3 3" />
              <XAxis
                dataKey="ts"
                type="number"
                domain={["dataMin", "dataMax"]}
                tickFormatter={(ts) => clock.format(Number(ts))}
                tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
                tickLine={false}
                axisLine={false}
                minTickGap={44}
              />
              <YAxis
                tickFormatter={(v) =>
                  active.isLatency ? formatLatency(Number(v)) : `${v}${active.unit}`
                }
                tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
                tickLine={false}
                axisLine={false}
                allowDecimals={!active.isCount}
                width={52}
              />
              <Tooltip
                labelFormatter={(ts) => `${clock.format(Number(ts))} UTC`}
                formatter={(value) => [formatTrendValue(active, Number(value ?? 0)), active.title]}
                contentStyle={{
                  background: "var(--sf-popover)",
                  border: "1px solid var(--sf-line-strong)",
                  borderRadius: 8,
                  color: "var(--foreground)",
                  fontSize: 12,
                }}
              />
              <Area
                type="monotone"
                dataKey="value"
                stroke="var(--accent)"
                strokeWidth={2}
                fill={`url(#sf-po-${uid})`}
                isAnimationActive={false}
                dot={false}
                activeDot={{
                  r: 3.5,
                  fill: "var(--accent)",
                  stroke: "var(--sf-panel)",
                  strokeWidth: 2,
                }}
              />
              {showDeployMarker ? (
                <ReferenceLine
                  x={marker}
                  stroke="var(--muted-foreground)"
                  strokeDasharray="4 4"
                  label={{
                    value: `Deploy ${clock.format(marker)}`,
                    position: "insideTopRight",
                    fill: "var(--muted-foreground)",
                    fontSize: 12,
                  }}
                />
              ) : null}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="mt-3 flex h-40 flex-col items-center justify-center rounded-lg border border-dashed border-sf-line bg-sf-inset/45 px-5 text-center sm:h-44">
          <Activity className="size-4.5 text-muted-foreground/75" aria-hidden />
          <p className="mt-2 text-[13px] font-medium text-foreground">
            Waiting for telemetry samples
          </p>
          <p className="mt-1 max-w-sm text-xs text-muted-foreground">
            Map services or connect providers to stream latency, CPU, and deploy trends.
          </p>
          <div className="mt-3 flex items-center gap-2">
            <Button asChild size="xs" variant="secondary">
              <WorkspaceLink href={boardHref}>Open board</WorkspaceLink>
            </Button>
            <Button asChild size="xs" variant="ghost">
              <WorkspaceLink href={connectionsHref}>Connections</WorkspaceLink>
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function ServiceCard({
  row,
  href,
  slots,
}: {
  row: Row;
  href: string;
  slots?: ServiceMetricSlots;
}) {
  const { kind, service, health, priority } = row;
  const providerName = providers.get(service.provider) ?? service.provider;
  const Icon = kindIcon(kind);

  const badgeVariant =
    priority === 3 ? "alert" : priority === 2 ? "warn" : priority === 1 ? "neutral" : "ok";
  const BadgeIcon =
    priority === 3
      ? AlertCircle
      : priority === 2
        ? AlertTriangle
        : priority === 1
          ? Clock
          : CheckCircle2;

  const fallbackResource =
    isDurableRunner(service) || kind === "worker"
      ? "Runs (24h)"
      : kind === "database" || kind === "db_proxy"
        ? service.provider === "coolify"
          ? "Pool / Stats"
          : "Storage"
        : kind === "cache"
          ? "Memory"
          : kind === "dns"
            ? "DNS"
            : kind === "observability"
              ? "Events"
              : "Compute";
  const fallbackPerf =
    isDurableRunner(service) || kind === "worker"
      ? "Failed"
      : kind === "database" || kind === "db_proxy"
        ? "Conns"
        : kind === "cache"
          ? "Hit rate"
          : kind === "dns" || kind === "observability"
            ? "Status"
            : kind === "api" || kind === "proxy"
              ? "p95"
              : "Latency";
  const needsAgentHint =
    service.provider === "coolify" &&
    (kind === "database" || kind === "db_proxy" || kind === "cache") &&
    (!slots || slots.resourceValue === "—");
  const resourceLabel = slots?.resourceLabel ?? fallbackResource;
  const resourceValue = needsAgentHint ? "Agent needed" : (slots?.resourceValue ?? "—");
  const perfLabel = slots?.perfLabel ?? fallbackPerf;
  const perfValue = slots?.perfValue ?? "—";

  return (
    <li className="min-w-0">
      <WorkspaceLink
        href={href}
        className="group flex h-full min-w-0 flex-col justify-between gap-4 rounded-xl border border-sf-line bg-sf-panel p-4 shadow-[0_1px_2px_rgba(0,0,0,0.08)] transition-[border-color,background-color,box-shadow,transform] duration-150 ease-sf hover:-translate-y-px hover:border-sf-line-strong hover:bg-sf-panel-hover hover:shadow-[0_6px_18px_-10px_rgba(0,0,0,0.45)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        {/* Top identity row */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-8.5 shrink-0 place-items-center rounded-lg border border-sf-line bg-sf-control text-muted-foreground transition-colors group-hover:border-sf-line-strong group-hover:text-foreground">
              <Icon className="size-4" strokeWidth={1.7} aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="truncate text-[13.5px]/5 font-medium text-foreground" title={service.name}>
                {service.name}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {kinds[kind]} · {providerName}
              </p>
            </div>
          </div>

          <Badge variant={badgeVariant} size="sm" radius="md">
            <BadgeIcon className="size-3 shrink-0" strokeWidth={2} aria-hidden />
            <span>{health}</span>
          </Badge>
        </div>

        {/* Clean 2-column metric footer */}
        <dl className="grid grid-cols-2 gap-3 border-t border-sf-line pt-3 text-xs">
          <div className="min-w-0">
            <dt className="text-muted-foreground">{resourceLabel}</dt>
            <dd className="mt-1 truncate font-mono text-[13px] font-medium tabular-nums text-foreground">
              {resourceValue}
            </dd>
          </div>
          <div className="min-w-0 border-l border-sf-line pl-3">
            <dt className="text-muted-foreground">{perfLabel}</dt>
            <dd className="mt-1 truncate font-mono text-[13px] font-medium tabular-nums text-foreground">
              {perfValue}
            </dd>
          </div>
        </dl>
      </WorkspaceLink>
    </li>
  );
}

export function ProjectOverview({
  project,
  orgId,
  orgSlug,
  servicesQuery,
  deploymentsQuery,
  onAddService,
}: {
  project: Project;
  orgId: string;
  orgSlug: string;
  servicesQuery: ListQuery<Service>;
  deploymentsQuery: ListQuery<Deployment>;
  onAddService: () => void;
}) {
  const query = useQuery({
    queryKey: ["analytics", orgId, project.id, "24h", "", "", "auto"],
    queryFn: () => api.getAnalyticsSummary("24h", project.id, orgId),
    refetchInterval: Math.max(30000, (project.settings?.pollIntervalSeconds ?? 30) * 1000),
  });

  const summary = query.data;
  const services = servicesQuery.data?.items ?? [];
  const rows = useMemo(() => serviceRows(services, summary), [services, summary]);
  const telemetryMap = useMemo(
    () => buildServiceTelemetryMap(summary, services),
    [summary, services],
  );
  const backfill = project.backfillStatus;
  const isBackfilling = backfill?.state === "running";

  const allDeployments = deploymentsQuery.data?.items ?? [];
  const release = latestRelease(allDeployments);
  const recentReleases = useMemo(() => {
    const tracked = allDeployments.filter(
      (item) =>
        item.provider !== "inngest" &&
        item.provider !== "trigger_dev" &&
        item.origin !== "legacy_unscoped",
    );
    const shasWithRealDeploy = new Set<string>();
    for (const d of tracked) {
      const short = d.commitSha?.slice(0, 7).toLowerCase();
      if (short && !d.externalDeploymentId.startsWith("gh-push:")) {
        shasWithRealDeploy.add(short);
      }
    }
    // Hide redundant synthetic `gh-push:*` webhook anchors once a real host or CI deploy exists for that commit.
    return tracked
      .filter((d) => {
        if (!d.externalDeploymentId.startsWith("gh-push:")) return true;
        const short = d.commitSha?.slice(0, 7).toLowerCase();
        return !short || !shasWithRealDeploy.has(short);
      })
      .slice(0, 4);
  }, [allDeployments]);
  const servicesById = useMemo(() => new Map(services.map((s) => [s.id, s])), [services]);

  // Group in-flight (building / queued) deployments by short commit SHA so the overview
  // status card can surface live rollout progress across GitHub + hosting services.
  const activeRollout = useMemo(() => {
    const tracked = allDeployments.filter(
      (item) =>
        item.provider !== "inngest" &&
        item.provider !== "trigger_dev" &&
        item.origin !== "legacy_unscoped",
    );
    if (tracked.length === 0) return null;

    const nowMs = Date.now();
    const pushAnchorCutoffMs = nowMs - 15 * 60_000;
    const staleBuildCutoffMs = nowMs - 2 * 3_600_000;

    // Group by short commit SHA (preserving newest-first order)
    const groups = new Map<string, Deployment[]>();
    for (const d of tracked) {
      const short = d.commitSha?.slice(0, 7).toLowerCase();
      const key = short ?? `manual:${d.id}`;
      const list = groups.get(key) ?? [];
      list.push(d);
      groups.set(key, list);
    }

    for (const [groupKey, siblings] of groups.entries()) {
      const realDeploys = siblings.filter(
        (d) => !d.externalDeploymentId.startsWith("gh-push:"),
      );
      const pushAnchors = siblings.filter((d) =>
        d.externalDeploymentId.startsWith("gh-push:"),
      );

      // Once any real hosting/CI deployment exists for this commit, evaluate rollout state
      // exclusively from real targets (so an unclosed synthetic `gh-push:` anchor never leaves
      // a finished release stuck as "Build queued").
      const sourceList = realDeploys.length > 0 ? realDeploys : pushAnchors;

      // Keep newest status per (serviceId or provider:externalId)
      const perTarget = new Map<string, Deployment>();
      for (const d of sourceList) {
        const key = d.serviceId ?? `${d.provider}:${d.externalDeploymentId}`;
        if (!perTarget.has(key)) perTarget.set(key, d);
      }
      const items = Array.from(perTarget.values());
      const buildingCount = items.filter((d) => d.status === "building").length;
      const queuedCount = items.filter((d) => d.status === "queued").length;
      if (buildingCount === 0 && queuedCount === 0) continue;

      const lead =
        items.find((d) => d.status === "building") ??
        items.find((d) => d.status === "queued") ??
        items[0]!;
      const startedMs = Date.parse(lead.startedAt);

      // Ignore stale orphaned push-only rows (>15m) or stuck builds (>2h)
      if (realDeploys.length === 0) {
        if (Number.isFinite(startedMs) && startedMs < pushAnchorCutoffMs) continue;
      } else if (Number.isFinite(startedMs) && startedMs < staleBuildCutoffMs) {
        continue;
      }

      const readyCount = items.filter((d) => d.status === "ready").length;
      const errorCount = items.filter((d) => d.status === "error").length;
      const shortSha = groupKey.startsWith("manual:") ? null : groupKey;

      return {
        lead,
        shortSha,
        commitMessage:
          siblings.find((d) => d.commitMessage?.trim())?.commitMessage?.split("\n")[0] ??
          lead.commitMessage?.split("\n")[0] ??
          null,
        branch: siblings.find((d) => d.branch)?.branch ?? lead.branch ?? null,
        items,
        total: items.length,
        readyCount,
        buildingCount,
        queuedCount,
        errorCount,
        isBuilding: buildingCount > 0,
      };
    }

    return null;
  }, [allDeployments]);

  const path = (tab: string) => buildProjectPath(orgSlug, project.slug, tab);
  const board = path("board");
  const history = path("deployments");
  const connections = path("connections");
  const askAiHref = `${buildWorkspacePath(orgSlug)}?project=${encodeURIComponent(project.slug)}`;
  const risk = summary?.riskRadar.find((r) => r.severity !== "info");
  const issue = rows.find((r) => r.priority === 3) ?? rows.find((r) => r.priority === 2);
  const focus = issue ?? rows.find((r) => r.service.id === risk?.serviceId);
  const failed = release?.status === "error";
  const service = focus?.service;
  const route = focus?.regression?.routePattern ?? focus?.spike?.routePattern;
  const missing = rows.filter((r) => r.priority === 1).length;
  const logsParams = new URLSearchParams();
  if (service) logsParams.set("service", service.id);
  if (route) logsParams.set("route", route);
  const inspect = path("logs") + (logsParams.size ? `?${logsParams}` : "");
  const pending = servicesQuery.isPending || query.isPending || deploymentsQuery.isPending;
  const empty = !rows.length && !servicesQuery.isError;
  const unavailable = servicesQuery.isError || query.isError;
  const attention = Boolean(issue || risk || failed || summary?.kpis.openIncidents);
  const metricsView = focus ? focus.view : rows.find((r) => r.view && r.priority !== 1)?.view;

  function highlight(): {
    title: string;
    subtitle: string;
    badge: {
      label: string;
      variant: "ok" | "warn" | "alert" | "neutral" | "outline";
      spinning?: boolean;
    };
    detail?: string;
    regression?: NonNullable<Row["regression"]>;
    showRollout?: boolean;
    showLatestRelease?: boolean;
    action: string;
    href?: string;
    run?: () => void;
  } {
    if (unavailable)
      return {
        title: "Data unavailable",
        subtitle: project.name,
        badge: { label: "Offline", variant: "warn" },
        detail: "Retry to refresh service health and live metrics.",
        action: "Retry",
        run: () => {
          void query.refetch();
          void servicesQuery.refetch();
        },
      };
    if (issue) {
      const { health, spike, regression } = issue;
      if (health === "Down" || health === "Check failed")
        return {
          title: health === "Down" ? "Service down" : "Uptime check failed",
          subtitle: issue.service.name,
          badge: { label: "Critical", variant: "alert" },
          detail: `${issue.service.name} stopped responding to health checks.`,
          action: "Inspect logs",
          href: inspect,
        };
      if (regression) {
        const hasBoth = regression.baselineP95Ms != null && regression.p95Ms != null;
        const improved = hasBoth && regression.p95Ms! < regression.baselineP95Ms!;
        return {
          title: improved ? "High latency" : "Latency spike",
          subtitle: `${issue.service.name} · ${regression.method} ${regression.routePattern}`,
          badge: {
            label: improved ? "Improving" : "Degraded",
            variant: improved ? "warn" : "alert",
          },
          regression,
          action: "Inspect logs",
          href: inspect,
        };
      }
      return {
        title: spike?.title ?? "Service degraded",
        subtitle: issue.service.name,
        badge: { label: spike?.severity === "critical" ? "Critical" : "Warning", variant: spike?.severity === "critical" ? "alert" : "warn" },
        detail: spike?.summary || `Review recent telemetry for ${issue.service.name}.`,
        action: "Inspect logs",
        href: inspect,
      };
    }
    if (risk)
      return {
        title: risk.title,
        subtitle: risk.serviceName ?? project.name,
        badge: {
          label: risk.severity === "critical" ? "Critical" : "Warning",
          variant: risk.severity === "critical" ? "alert" : "warn",
        },
        detail: risk.detail,
        action:
          risk.category === "incident"
            ? "View incidents"
            : risk.category === "deploy"
              ? "View history"
              : "Inspect logs",
        href:
          risk.category === "incident"
            ? path("incidents")
            : risk.category === "deploy"
              ? history
              : inspect,
      };
    if (failed)
      return {
        title: "Latest deploy failed",
        subtitle:
          (release && servicesById.get(release.serviceId ?? "")?.name) ?? project.name,
        badge: { label: "Failed", variant: "alert" },
        detail: release?.commitMessage?.split("\n")[0] || "Review build and deploy logs.",
        action: "View history",
        href: history,
      };
    if (summary?.kpis.openIncidents)
      return {
        title: "Open incidents",
        subtitle: project.name,
        badge: { label: `${summary.kpis.openIncidents} open`, variant: "alert" },
        detail: `${summary.kpis.openIncidents} active incident${summary.kpis.openIncidents === 1 ? "" : "s"} affecting this project.`,
        action: "View incidents",
        href: path("incidents"),
      };
    if (activeRollout)
      return {
        title: activeRollout.isBuilding
          ? activeRollout.shortSha
            ? `Deploying ${activeRollout.shortSha}`
            : "Deployment in progress"
          : activeRollout.shortSha
            ? `Build queued · ${activeRollout.shortSha}`
            : "Deployment queued",
        subtitle:
          activeRollout.commitMessage ||
          [activeRollout.branch, project.name].filter(Boolean).join(" · "),
        badge: {
          label: activeRollout.isBuilding ? "Building" : "Queued",
          variant: "warn",
          spinning: activeRollout.isBuilding,
        },
        showRollout: true,
        action: "View release",
        href: history,
      };
    if (empty)
      return {
        title: "No services mapped",
        subtitle: project.name,
        badge: { label: "Setup", variant: "outline" },
        detail: "Link a service from a connected provider to start tracking telemetry.",
        action: "Map service",
        run: onAddService,
      };
    if (
      summary?.providerNotices.length ||
      !summary?.telemetryEngine.metricsOnline ||
      !summary.telemetryEngine.logsOnline
    )
      return {
        title: "Monitoring incomplete",
        subtitle: project.name,
        badge: { label: "Warning", variant: "warn" },
        detail: summary?.providerNotices[0]?.message ?? "Check connected providers.",
        action: "Connections",
        href: connections,
      };
    if (missing)
      return {
        title:
          missing === rows.length ? "Waiting for metrics" : "Partial coverage",
        subtitle: project.name,
        badge: { label: "Pending", variant: "neutral" },
        detail: `${missing} of ${rows.length} services have no reported samples yet.`,
        action: "Infra Board",
        href: board,
      };
    const healthy = rows.every((r) => r.health === "Healthy");
    return {
      title: healthy ? "All systems healthy" : "Services reporting",
      subtitle: project.name,
      badge: { label: healthy ? "Healthy" : "Active", variant: healthy ? "ok" : "neutral" },
      detail: `${rows.length} mapped ${rows.length === 1 ? "service" : "services"} operating within normal bounds.`,
      showLatestRelease: Boolean(release),
      action: "View logs",
      href: inspect,
    };
  }

  const item = highlight();

  return (
    <div className="@container mx-auto w-full max-w-280 space-y-4 pb-3 @2xl:space-y-5">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <h1 className="text-xl/6 font-semibold tracking-[-0.025em] wrap-anywhere text-foreground">
            {project.name}
          </h1>
          <Badge variant="neutral" size="sm" radius="md" className="max-w-full capitalize">
            <span className="truncate">{project.environment}</span>
          </Badge>
          {!pending ? (
            unavailable ? (
              <Badge variant="warn" size="sm" radius="md">
                <AlertTriangle className="size-3 shrink-0" strokeWidth={2} aria-hidden />
                <span>Unavailable</span>
              </Badge>
            ) : attention ? (
              <Badge variant="alert" size="sm" radius="md">
                <AlertCircle className="size-3 shrink-0" strokeWidth={2} aria-hidden />
                <span>Needs attention</span>
              </Badge>
            ) : activeRollout ? (
              <Badge variant="warn" size="sm" radius="md">
                {activeRollout.isBuilding ? (
                  <Loader2 className="size-3 shrink-0 animate-spin" strokeWidth={2} aria-hidden />
                ) : (
                  <Clock className="size-3 shrink-0" strokeWidth={2} aria-hidden />
                )}
                <span>{activeRollout.isBuilding ? "Deploying" : "Queued"}</span>
              </Badge>
            ) : empty ? (
              <Badge variant="outline" size="sm" radius="md">
                <span>Setup</span>
              </Badge>
            ) : rows.some((r) => r.health === "Healthy") ? (
              <Badge variant="ok" size="sm" radius="md">
                <CheckCircle2 className="size-3 shrink-0" strokeWidth={2} aria-hidden />
                <span>Healthy</span>
              </Badge>
            ) : (
              <Badge variant="neutral" size="sm" radius="md">
                <Activity className="size-3 shrink-0" strokeWidth={2} aria-hidden />
                <span>Monitoring</span>
              </Badge>
            )
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden items-center gap-1.5 text-xs text-muted-foreground sm:inline-flex">
            <Clock className="size-3.5" aria-hidden />
            {unavailable
              ? "Update failed"
              : query.isFetching
                ? "Updating…"
                : `Updated ${formatRelative(summary?.generatedAt)}`}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Refresh project overview"
            onClick={() => {
              void query.refetch();
              void servicesQuery.refetch();
              void deploymentsQuery.refetch();
            }}
            className="text-muted-foreground hover:text-foreground"
          >
            <RefreshCw
              className={`size-3.5 ${query.isFetching ? "animate-spin" : ""}`}
              aria-hidden
            />
          </Button>
          <Button asChild variant="secondary" size="sm">
            <WorkspaceLink href={askAiHref}>
              <ChatRoundLine size={14} weight="Outline" aria-hidden />
              <span>Ask AI</span>
            </WorkspaceLink>
          </Button>
        </div>
      </header>

      {/* Live backfill / initial telemetry collection banner */}
      {isBackfilling ? (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/30 bg-accent-soft px-4 py-3 text-xs"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <Loader2 className="size-4 shrink-0 animate-spin text-accent" aria-hidden />
            <div className="min-w-0">
              <p className="font-medium text-foreground">
                Collecting telemetry · Backfilling last {backfill.days} day
                {backfill.days === 1 ? "" : "s"}
              </p>
              <p className="text-muted-foreground">
                Syncing historical metrics, logs, and deployments in the background. Alerts pause
                until backfill completes to prevent false positives.
              </p>
            </div>
          </div>
          <Button asChild size="xs" variant="secondary">
            <WorkspaceLink href={path("settings")}>Settings</WorkspaceLink>
          </Button>
        </div>
      ) : null}

      {/* Row 1: 4 Equal-Height KPI Cards (signature Services Online accent card) */}
      <ProjectKpiRow
        summary={summary}
        loading={query.isPending}
        links={{
          services: board,
          uptime: rows.some((r) => r.view === "frontend")
            ? path("frontend")
            : rows.some((r) => r.view === "api")
              ? path("api")
              : connections,
          deployments: history,
          incidents: path("incidents"),
        }}
      />

      {/* Row 2: Balanced 7:5 Bento — Live Trend Chart + Actionable Health Summary */}
      {pending ? (
        <div className="grid gap-3 @3xl:grid-cols-12">
          <Skeleton className="h-58 rounded-xl @3xl:col-span-7" />
          <Skeleton className="h-58 rounded-xl @3xl:col-span-5" />
        </div>
      ) : (
        <div className="grid items-stretch gap-3 @3xl:grid-cols-12">
          <div className="min-w-0 @3xl:col-span-7">
            <TelemetryTrendCard
              summary={summary}
              release={release}
              boardHref={board}
              connectionsHref={connections}
            />
          </div>

          <Card
            padding="none"
            className="flex min-w-0 flex-col justify-between border-sf-line bg-sf-panel p-4 @3xl:col-span-5"
          >
            {/* Header: crisp title + muted route/service subtitle + single status badge */}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-[14px]/5 font-semibold tracking-[-0.015em] text-foreground">
                  {item.title}
                </h2>
                <p
                  title={item.subtitle}
                  className="mt-0.5 truncate font-mono text-xs text-muted-foreground"
                >
                  {item.subtitle}
                </p>
              </div>
              <Badge variant={item.badge.variant} size="sm" radius="md">
                {item.badge.spinning ? (
                  <Loader2 className="size-3 shrink-0 animate-spin" strokeWidth={2} aria-hidden />
                ) : item.badge.variant === "ok" ? (
                  <CheckCircle2 className="size-3 shrink-0" strokeWidth={2} aria-hidden />
                ) : item.badge.variant === "alert" ? (
                  <AlertCircle className="size-3 shrink-0" strokeWidth={2} aria-hidden />
                ) : item.badge.variant === "warn" ? (
                  <AlertTriangle className="size-3 shrink-0" strokeWidth={2} aria-hidden />
                ) : null}
                <span>{item.badge.label}</span>
              </Badge>
            </div>

            {/* Evidence band: fills card purposefully with real rollout or numeric state */}
            {item.showRollout && activeRollout ? (() => {
              const total = Math.max(1, activeRollout.total);
              const readyPct = (activeRollout.readyCount / total) * 100;
              const buildingPct = (activeRollout.buildingCount / total) * 100;
              const errorPct = (activeRollout.errorCount / total) * 100;
              const shownItems = activeRollout.items.slice(0, 4);
              const extraCount = activeRollout.items.length - shownItems.length;

              return (
                <div className="my-3.5 space-y-3 border-y border-sf-line py-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-foreground">
                        {activeRollout.total === 1
                          ? "Release pipeline active"
                          : `${activeRollout.readyCount}/${activeRollout.total} targets ready`}
                      </span>
                      <span className="font-mono tabular-nums text-muted-foreground">
                        {formatRelative(activeRollout.lead.startedAt)}
                      </span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label="Deployment progress"
                      aria-valuemin={0}
                      aria-valuemax={activeRollout.total}
                      aria-valuenow={activeRollout.readyCount}
                      className="flex h-2 w-full overflow-hidden rounded-full bg-sf-chip"
                    >
                      {readyPct > 0 ? (
                        <div
                          className="h-full bg-status-ok transition-[width] duration-300"
                          style={{ width: `${readyPct}%` }}
                        />
                      ) : null}
                      {buildingPct > 0 ? (
                        <div
                          className="h-full bg-status-warn transition-[width] duration-300"
                          style={{ width: `${Math.max(12, buildingPct)}%` }}
                        />
                      ) : null}
                      {errorPct > 0 ? (
                        <div
                          className="h-full bg-status-alert transition-[width] duration-300"
                          style={{ width: `${errorPct}%` }}
                        />
                      ) : null}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {[
                        activeRollout.readyCount > 0 ? `${activeRollout.readyCount} ready` : null,
                        activeRollout.buildingCount > 0
                          ? `${activeRollout.buildingCount} building`
                          : null,
                        activeRollout.queuedCount > 0
                          ? `${activeRollout.queuedCount} queued`
                          : null,
                        activeRollout.errorCount > 0
                          ? `${activeRollout.errorCount} failed`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {shownItems.map((dep) => {
                      const svcName =
                        (dep.serviceId ? servicesById.get(dep.serviceId)?.name : null) ??
                        providers.get(dep.provider) ??
                        dep.provider;
                      return (
                        <span
                          key={dep.id}
                          className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-sf-line bg-sf-control px-2 py-1 text-xs"
                        >
                          <BrandMark
                            id={dep.provider as BrandMarkId}
                            className="size-3.5 shrink-0 text-foreground"
                          />
                          <span className="truncate font-medium text-foreground">{svcName}</span>
                          {dep.status === "building" ? (
                            <Loader2
                              className="size-3 shrink-0 animate-spin text-status-warn"
                              aria-hidden
                            />
                          ) : dep.status === "ready" ? (
                            <CheckCircle2
                              className="size-3 shrink-0 text-status-ok"
                              aria-hidden
                            />
                          ) : dep.status === "error" ? (
                            <AlertCircle
                              className="size-3 shrink-0 text-status-alert"
                              aria-hidden
                            />
                          ) : (
                            <Clock className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                          )}
                        </span>
                      );
                    })}
                    {extraCount > 0 ? (
                      <span className="inline-flex items-center rounded-lg border border-sf-line bg-sf-inset px-2 py-1 font-mono text-xs text-muted-foreground">
                        +{extraCount}
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })() : item.regression ? (() => {
              const reg = item.regression;
              const current = reg.p95Ms ?? 0;
              const baseline = reg.baselineP95Ms ?? 0;
              const targetMs = 1500;
              const scaleMax = Math.max(current, baseline, targetMs) * 1.12 || 1;
              const curPct = Math.min(100, Math.max(4, (current / scaleMax) * 100));
              const basePct = Math.min(100, Math.max(4, (baseline / scaleMax) * 100));
              const targetPct = Math.min(96, Math.max(6, (targetMs / scaleMax) * 100));
              const improved = baseline > 0 && current < baseline;

              return (
                <div className="my-3.5 space-y-3 border-y border-sf-line py-3">
                  <dl className="grid grid-cols-3 gap-3">
                    <div>
                      <dt className="text-xs text-muted-foreground">Baseline</dt>
                      <dd className="mt-0.5 font-mono text-[15px]/5 font-semibold tabular-nums text-foreground/85">
                        {formatLatency(reg.baselineP95Ms)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Current p95</dt>
                      <dd
                        className={`mt-0.5 font-mono text-[15px]/5 font-semibold tabular-nums ${
                          improved ? "text-status-warn" : "text-status-alert"
                        }`}
                      >
                        {formatLatency(reg.p95Ms)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">
                        {reg.count5xx > 0 ? "5xx errors" : "Requests"}
                      </dt>
                      <dd
                        className={`mt-0.5 font-mono text-[15px]/5 font-semibold tabular-nums ${
                          reg.count5xx > 0 ? "text-status-alert" : "text-foreground/85"
                        }`}
                      >
                        {reg.count5xx > 0
                          ? reg.count5xx
                          : formatNumberCompact(reg.requestCount)}
                      </dd>
                    </div>
                  </dl>

                  {/* Proportional Baseline vs Current vs 1.5s target comparison */}
                  <div className="space-y-2 text-xs">
                    {baseline > 0 ? (
                      <div className="grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-2">
                        <span className="text-muted-foreground">Baseline</span>
                        <div className="relative h-2 w-full rounded-full bg-sf-chip">
                          <div
                            className="h-full rounded-full bg-muted-foreground/45"
                            style={{ width: `${basePct}%` }}
                          />
                          <span
                            title="1.5s target"
                            className="absolute inset-y-[-2px] w-px bg-foreground/40"
                            style={{ left: `${targetPct}%` }}
                          />
                        </div>
                      </div>
                    ) : null}
                    <div className="grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-2">
                      <span className="text-muted-foreground">Current</span>
                      <div className="relative h-2 w-full rounded-full bg-sf-chip">
                        <div
                          className={`h-full rounded-full ${
                            improved ? "bg-status-warn" : "bg-status-alert"
                          }`}
                          style={{ width: `${curPct}%` }}
                        />
                        <span
                          title="1.5s target"
                          className="absolute inset-y-[-2px] w-px bg-foreground/40"
                          style={{ left: `${targetPct}%` }}
                        />
                      </div>
                    </div>
                    <p className="text-right font-mono text-xs text-muted-foreground">
                      Target 1.5s
                    </p>
                  </div>
                </div>
              );
            })() : (
              <div className="my-3.5 space-y-3 border-y border-sf-line py-3">
                {item.detail ? (
                  <p className="text-[13px]/relaxed text-muted-foreground">{item.detail}</p>
                ) : null}
                {summary ? (
                  <dl className="grid grid-cols-3 gap-3 pt-0.5">
                    <div>
                      <dt className="text-xs text-muted-foreground">Services</dt>
                      <dd className="mt-0.5 font-mono text-[15px]/5 font-semibold tabular-nums text-foreground">
                        {summary.kpis.onlineServices}/{summary.kpis.totalServices}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Uptime</dt>
                      <dd className="mt-0.5 font-mono text-[15px]/5 font-semibold tabular-nums text-foreground">
                        {summary.kpis.uptimePct != null ? `${summary.kpis.uptimePct}%` : "—"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">Incidents</dt>
                      <dd
                        className={`mt-0.5 font-mono text-[15px]/5 font-semibold tabular-nums ${
                          summary.kpis.openIncidents > 0
                            ? "text-status-alert"
                            : "text-status-ok"
                        }`}
                      >
                        {summary.kpis.openIncidents}
                      </dd>
                    </div>
                  </dl>
                ) : null}
                {item.showLatestRelease && release ? (
                  <WorkspaceLink
                    href={history}
                    className="flex items-center justify-between gap-2 rounded-lg border border-sf-line bg-sf-inset/50 px-2.5 py-1.5 text-xs transition-colors hover:border-sf-line-strong hover:bg-sf-hover focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <GitCommitHorizontal className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="font-mono text-foreground">
                        {release.commitSha?.slice(0, 7) ?? "release"}
                      </span>
                      <span className="truncate text-muted-foreground">
                        {release.branch ? `${release.branch}` : release.environment}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                      {formatRelative(release.startedAt)}
                    </span>
                  </WorkspaceLink>
                ) : null}
              </div>
            )}

            {/* Inline active rollout strip when an outage/incident/regression is primary */}
            {!item.showRollout && activeRollout ? (
              <WorkspaceLink
                href={history}
                className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-sf-line bg-sf-control px-2.5 py-1.5 text-xs transition-colors hover:border-sf-line-strong hover:bg-sf-hover focus-visible:outline-2 focus-visible:outline-accent"
              >
                <span className="flex min-w-0 items-center gap-2">
                  {activeRollout.isBuilding ? (
                    <Loader2 className="size-3.5 shrink-0 animate-spin text-status-warn" aria-hidden />
                  ) : (
                    <Clock className="size-3.5 shrink-0 text-status-warn" aria-hidden />
                  )}
                  <span className="truncate font-medium text-foreground">
                    {activeRollout.isBuilding ? "Deploying" : "Queued"}{" "}
                    {activeRollout.shortSha ?? ""}
                  </span>
                </span>
                <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                  {activeRollout.buildingCount > 0
                    ? `${activeRollout.buildingCount} building`
                    : `${activeRollout.queuedCount} queued`}
                </span>
              </WorkspaceLink>
            ) : null}

            {/* Balanced full-width footer action bar */}
            <div
              className={`grid gap-2 ${
                metricsView && !unavailable ? "grid-cols-2" : "grid-cols-1"
              }`}
            >
              {metricsView && !unavailable ? (
                <Button size="sm" variant="secondary" className="w-full" asChild>
                  <WorkspaceLink href={path(metricsView)}>View metrics</WorkspaceLink>
                </Button>
              ) : null}
              {item.href ? (
                <Button size="sm" variant="accent" className="w-full" asChild>
                  <WorkspaceLink href={item.href}>
                    <span>{item.action}</span>
                    <ArrowRight className="size-3.5" aria-hidden />
                  </WorkspaceLink>
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="accent"
                  className="w-full"
                  onClick={item.run}
                >
                  <span>{item.action}</span>
                  <ArrowRight className="size-3.5" aria-hidden />
                </Button>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* Card-Only Services Portfolio */}
      <section aria-label="Services">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-foreground">
              Services
            </h2>
            {rows.length > 0 ? (
              <Badge variant="neutral" size="sm" radius="md" className="font-mono tabular-nums">
                {rows.length}
              </Badge>
            ) : null}
          </div>
          <WorkspaceLink href={board} className={linkClass}>
            <DiagramTree size={14} aria-hidden />
            <span>Infra Board</span>
          </WorkspaceLink>
        </div>

        {servicesQuery.isPending ? (
          <div className="grid gap-3 @lg:grid-cols-2 @3xl:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-32 rounded-xl" delayMs={i * 60} />
            ))}
          </div>
        ) : servicesQuery.isError ? (
          <Button variant="secondary" size="sm" onClick={() => void servicesQuery.refetch()}>
            Retry loading services
          </Button>
        ) : !rows.length ? (
          <Card padding="compact" className="border-dashed border-sf-line bg-sf-inset/40 text-center">
            <p className="text-[13px] font-medium text-foreground">No services mapped yet</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Open the Infra Board to link services from your connected providers.
            </p>
          </Card>
        ) : (
          <ul className="grid gap-3 @lg:grid-cols-2 @3xl:grid-cols-3">
            {rows.map((row) => (
              <ServiceCard
                key={row.service.id}
                row={row}
                href={row.priority === 1 || !row.view ? board : path(row.view)}
                slots={telemetryMap.get(row.service.id)}
              />
            ))}
          </ul>
        )}
      </section>

      {/* Uniform Column-Aligned Recent Deployments */}
      <section aria-label="Recent deployments">
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-foreground">
              Recent deployments
            </h2>
            {recentReleases.length > 0 ? (
              <Badge variant="neutral" size="sm" radius="md" className="font-mono tabular-nums">
                {recentReleases.length}
              </Badge>
            ) : null}
          </div>
          <WorkspaceLink href={history} className={linkClass}>
            <span>View all</span>
            <ChevronRight className="size-3.5" aria-hidden />
          </WorkspaceLink>
        </div>

        {deploymentsQuery.isPending ? (
          <Skeleton className="h-24 rounded-xl" />
        ) : deploymentsQuery.isError ? (
          <Button variant="ghost" size="sm" onClick={() => void deploymentsQuery.refetch()}>
            Retry loading deployments
          </Button>
        ) : recentReleases.length === 0 ? (
          <Card padding="compact" className="border-dashed border-sf-line bg-sf-inset/40 text-center">
            <p className="text-[13px] font-medium text-foreground">No deployments recorded yet</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Releases from connected hosting and repository providers will appear here automatically.
            </p>
          </Card>
        ) : (
          <div className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
            <div
              aria-hidden="true"
              className={`hidden items-center gap-x-3 border-b border-sf-line bg-sf-inset/40 px-4 py-2 text-xs font-medium text-muted-foreground @2xl:grid ${DEPLOY_GRID_COLS}`}
            >
              <span>Release</span>
              <span>Service</span>
              <span>Branch</span>
              <span>Status</span>
              <span className="text-right">Time</span>
            </div>
            <ul className="divide-y divide-sf-line">
              {recentReleases.map((dep) => {
                const depService = dep.serviceId ? servicesById.get(dep.serviceId) : undefined;
                const serviceName =
                  depService?.name ?? providers.get(dep.provider) ?? dep.provider;
                const shortSha = dep.commitSha?.slice(0, 7) ?? null;

                return (
                  <li key={dep.id}>
                    <WorkspaceLink
                      href={history}
                      className={`group grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-3 py-2.5 transition-colors hover:bg-sf-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent @2xl:px-4 ${DEPLOY_GRID_COLS}`}
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <GitCommitHorizontal
                          className="size-4 shrink-0 text-muted-foreground"
                          aria-hidden
                        />
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-medium text-foreground">
                            {dep.commitMessage?.split("\n")[0] || shortSha || "Deployment"}
                          </p>
                          <p className="truncate text-xs text-muted-foreground @2xl:hidden">
                            {[serviceName, dep.branch, shortSha].filter(Boolean).join(" · ")}
                          </p>
                        </div>
                        {shortSha ? (
                          <span className="hidden shrink-0 rounded border border-sf-line bg-sf-control px-1.5 py-0.5 font-mono text-xs text-muted-foreground @2xl:inline">
                            {shortSha}
                          </span>
                        ) : null}
                      </div>

                      <span className="hidden truncate text-xs text-muted-foreground @2xl:block">
                        {serviceName}
                      </span>

                      <span className="hidden min-w-0 items-center gap-1 truncate font-mono text-xs text-muted-foreground @2xl:inline-flex">
                        {dep.branch ? (
                          <>
                            <GitBranch className="size-3 shrink-0" aria-hidden />
                            <span className="truncate">{dep.branch}</span>
                          </>
                        ) : (
                          "—"
                        )}
                      </span>

                      <div className="justify-self-end @2xl:justify-self-start">
                        <StatusPill status={dep.status} label={releaseLabels[dep.status]} />
                      </div>

                      <time
                        className="col-span-2 pl-6 font-mono text-xs tabular-nums text-muted-foreground @2xl:col-span-1 @2xl:pl-0 @2xl:text-right"
                        dateTime={dep.startedAt}
                        title={new Date(dep.startedAt).toLocaleString()}
                      >
                        {formatRelative(dep.startedAt)} · {timeUtc(dep.startedAt)}
                      </time>
                    </WorkspaceLink>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}
