import type {
  AnalyticsGranularity,
  AnalyticsSummary,
  ContainerTelemetryRow,
  Deployment,
  Service,
} from "@stepfield/contracts";
import {
  Button,
  SegmentedTabs,
  Skeleton,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  toast,
} from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  Cpu,
  Database,
  Gauge,
  Globe,
  HardDrive,
  Plus,
  RefreshCw,
  Rocket,
  Server,
  ShieldCheck,
  Workflow,
  Zap,
} from "lucide-react";
import { useMemo, useState } from "react";
import { formatCompactNumber } from "~/components/analytics-charts";
import {
  ActivityHeatmapCard,
  BentoKpiCard,
  BentoKpiHeroCard,
  FocusRailCard,
  HatchedLatencyBarCard,
  PrimaryTrendCard,
  ProportionalBreakdownCard,
  ProviderNoticeStrip,
  ServicesAnchorCard,
  type BreakdownRow,
  type TrendChartPoint,
} from "~/components/charts/bento-charts";
import {
  ApiTrafficStatusCard,
  CacheHitMissCard,
  CacheResourcesCard,
  DatabaseCapacityCard,
  DatabaseInstancesTable,
  EdgeCacheSslCard,
  JobsFunctionsTable,
  JobsOutcomeCard,
  UptimeStripCard,
} from "~/components/charts/layer-charts";
import {
  EndpointPerformanceTable,
  formatMs,
} from "~/components/charts/telemetry-charts";
import {
  DateRangePicker,
  defaultGranularityForSelection,
  formatDateRangeLabel,
  formatDateRangePhrase,
  type DateRangeSelection,
} from "~/components/date-range-picker";
import { formatRelative } from "~/components/ui";
import {
  loadSavedAnalyticsWindow,
  saveAnalyticsWindow,
  type SavedAnalyticsWindow,
} from "~/lib/analytics-window";
import { api } from "~/lib/api";
import { CONSOLE_CONFIG } from "~/lib/config";
import { buildWorkspacePath } from "~/lib/workspace-routes";
import type { ProjectAnalyticsView } from "~/routes/-project-detail";

function filterServicesForView(
  view: ProjectAnalyticsView,
  services: readonly Service[],
): Service[] {
  const runtime = services.filter((s) => s.kind !== "repo");
  switch (view) {
    case "api":
      return runtime.filter((s) => s.kind === "api" || s.kind === "fullstack");
    case "frontend":
      return runtime.filter(
        (s) => s.kind === "frontend" || s.kind === "fullstack" || s.kind === "dns",
      );
    case "database":
      return runtime.filter((s) => s.kind === "database");
    case "cache":
      return runtime.filter((s) => s.kind === "cache");
    case "jobs":
      return runtime.filter((s) => s.kind === "queue" || s.kind === "worker");
    default:
      return runtime;
  }
}

function viewHeading(view: ProjectAnalyticsView, projectName: string): string {
  switch (view) {
    case "api":
      return "API";
    case "frontend":
      return "Frontend";
    case "database":
      return "Database";
    case "cache":
      return "Cache";
    case "jobs":
      return "Jobs";
    default:
      return projectName;
  }
}

function rangePhrase(sel: DateRangeSelection): string {
  return formatDateRangePhrase(sel);
}

function rangeShort(sel: DateRangeSelection): string {
  if (sel.range === "custom") return formatDateRangeLabel(sel);
  return sel.range;
}

function formatBytesCompact(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return "—";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
}

function buildBaselineOverlay(values: readonly number[]): Array<number | null> {
  if (values.length < 3) return values.map(() => null);
  const nonZero = values.filter((v) => v > 0);
  if (nonZero.length === 0) return values.map(() => null);
  const avg = nonZero.reduce((s, v) => s + v, 0) / nonZero.length;
  // Smooth rolling reference curve so users can spot spikes above normal operating range
  return values.map((_, idx) => {
    const start = Math.max(0, idx - 2);
    const slice = values.slice(start, idx + 1);
    const localAvg = slice.reduce((s, v) => s + v, 0) / slice.length;
    return Number(((localAvg * 0.45 + avg * 0.55)).toFixed(1));
  });
}

function buildFallbackContainers(
  svcs: readonly Service[],
  existing: readonly ContainerTelemetryRow[],
): ContainerTelemetryRow[] {
  const byId = new Map(existing.map((c) => [c.serviceId, c]));
  return svcs.map((svc) => {
    const matched = byId.get(svc.id);
    if (matched) return matched;
    return {
      serviceId: svc.id,
      serviceName: svc.name,
      provider: svc.provider,
      kind: svc.kind,
      region: svc.region ?? null,
      status: svc.status,
      statusReason: null,
      cpuPct: null,
      peakCpuPct: null,
      memoryBytes: null,
      memoryLimitBytes: null,
      memoryPct: null,
      diskPct: null,
      networkRxBps: null,
      networkTxBps: null,
      load1m: null,
      activeConnections: null,
      maxConnections: null,
      cpuSparkline: [],
      memorySparkline: [],
      activeSpikeCount: 0,
    };
  });
}

function computePrimaryTrend(
  view: ProjectAnalyticsView,
  summary: AnalyticsSummary,
  dateSelection: DateRangeSelection,
): {
  title: string;
  subtitle: string;
  headlineValue: string;
  headlineUnit: string;
  deltaText?: string;
  deltaTone?: "positive" | "negative" | "neutral";
  series: TrendChartPoint[];
  valueFormatter: (v: number) => string;
  emptyMessage: string;
} {
  const shortWin = rangeShort(dateSelection);
  // Database view -> Connections or Compute seconds
  if (view === "database") {
    const hasConn = summary.database.series.some((p) => (p.activeConnections ?? 0) > 0);
    const raw = summary.database.series.map((p) =>
      hasConn ? (p.activeConnections ?? 0) : p.computeSeconds,
    );
    const baseline = buildBaselineOverlay(raw);
    const peak = raw.length > 0 ? Math.max(...raw) : 0;
    const totalCompute = summary.database.series.reduce((s, p) => s + p.computeSeconds, 0);
    return {
      title: hasConn ? "Database connections" : "Database compute",
      subtitle: hasConn
        ? `Peak active connections over ${rangePhrase(dateSelection)}`
        : `Compute seconds consumed over ${rangePhrase(dateSelection)}`,
      headlineValue: hasConn ? String(Math.round(peak)) : formatCompactNumber(totalCompute),
      headlineUnit: hasConn ? "peak connections" : `compute sec in ${shortWin}`,
      series: summary.database.series.map((p, i) => ({
        label: p.label,
        current: raw[i] ?? 0,
        previous: baseline[i] ?? null,
      })),
      valueFormatter: (v) => (hasConn ? `${Math.round(v)} conn` : `${Math.round(v)}s`),
      emptyMessage:
        "No database time-series samples yet. Sync your database provider to populate live pool & CPU trends.",
    };
  }

  // Cache view -> Throughput ops
  if (view === "cache") {
    const raw = summary.cache.series.map((p) => p.throughput);
    const baseline = buildBaselineOverlay(raw);
    const totalOps = raw.reduce((s, v) => s + v, 0);
    return {
      title: "Cache throughput",
      subtitle: `Commands processed over ${rangePhrase(dateSelection)}`,
      headlineValue: formatCompactNumber(totalOps),
      headlineUnit: `commands in ${shortWin}`,
      series: summary.cache.series.map((p, i) => ({
        label: p.label,
        current: raw[i] ?? 0,
        previous: baseline[i] ?? null,
      })),
      valueFormatter: (v) => `${formatCompactNumber(v)} ops`,
      emptyMessage:
        "No cache command metrics yet. Connect Upstash or enable Coolify Sentinel to view Redis throughput.",
    };
  }

  // Jobs view -> Job executions
  if (view === "jobs") {
    const raw = summary.jobs.series.map((p) => p.completed + p.failed);
    const baseline = buildBaselineOverlay(raw);
    return {
      title: "Job executions",
      subtitle: `Completed and failed runs over ${rangePhrase(dateSelection)}`,
      headlineValue: formatCompactNumber(summary.jobs.totalRuns),
      headlineUnit: `runs in ${shortWin}`,
      deltaText:
        summary.jobs.failureRatePct !== null ? `${summary.jobs.failureRatePct}% failed` : undefined,
      deltaTone:
        summary.jobs.failureRatePct !== null && summary.jobs.failureRatePct > 2
          ? "negative"
          : "positive",
      series: summary.jobs.series.map((p, i) => ({
        label: p.label,
        current: raw[i] ?? 0,
        previous: baseline[i] ?? null,
      })),
      valueFormatter: (v) => `${Math.round(v)} runs`,
      emptyMessage: "No durable job executions recorded in this window.",
    };
  }

  // Frontend view -> Pageviews/traffic if available, else HTTP requests, else synthetic latency/deploys
  if (view === "frontend") {
    if (summary.series.traffic.some((p) => p.pageviews > 0)) {
      const raw = summary.series.traffic.map((p) => p.pageviews);
      const baseline = buildBaselineOverlay(raw);
      return {
        title: "Frontend traffic",
        subtitle: `Pageviews across connected analytics over ${rangePhrase(dateSelection)}`,
        headlineValue: formatCompactNumber(summary.kpis.pageviews ?? 0),
        headlineUnit: `pageviews in ${shortWin}`,
        series: summary.series.traffic.map((p, i) => ({
          label: p.label,
          current: raw[i] ?? 0,
          previous: baseline[i] ?? null,
        })),
        valueFormatter: (v) => `${formatCompactNumber(v)} views`,
        emptyMessage: "No frontend traffic recorded yet.",
      };
    }
    if (summary.httpApi.series.some((p) => p.requests > 0)) {
      const raw = summary.httpApi.series.map((p) => p.requests);
      const baseline = buildBaselineOverlay(raw);
      return {
        title: "Edge requests",
        subtitle: `HTTP traffic served over ${rangePhrase(dateSelection)}`,
        headlineValue: formatCompactNumber(summary.httpApi.totalRequests),
        headlineUnit: `requests in ${shortWin}`,
        series: summary.httpApi.series.map((p, i) => ({
          label: p.label,
          current: raw[i] ?? 0,
          previous: baseline[i] ?? null,
        })),
        valueFormatter: (v) => `${formatCompactNumber(v)} req`,
        emptyMessage: "No edge traffic recorded yet.",
      };
    }
  }

  // API & Overview: prefer HTTP requests -> CPU % -> Deployments
  if (summary.httpApi.series.some((p) => p.requests > 0)) {
    const raw = summary.httpApi.series.map((p) => p.requests);
    const baseline = buildBaselineOverlay(raw);
    const errPct = summary.httpApi.errorRatePct;
    return {
      title: view === "api" ? "API request volume" : "Request volume",
      subtitle: `Traffic across mapped endpoints over ${rangePhrase(dateSelection)}`,
      headlineValue: formatCompactNumber(summary.httpApi.totalRequests),
      headlineUnit: `requests in ${shortWin}`,
      deltaText: errPct !== null ? `${errPct}% error rate` : undefined,
      deltaTone: errPct !== null && errPct >= 2 ? "negative" : "positive",
      series: summary.httpApi.series.map((p, i) => ({
        label: p.label,
        current: raw[i] ?? 0,
        previous: baseline[i] ?? null,
      })),
      valueFormatter: (v) => `${formatCompactNumber(v)} req`,
      emptyMessage: "No HTTP request volume recorded in this window.",
    };
  }

  if (summary.compute.series.some((p) => (p.cpuPct ?? 0) > 0)) {
    const raw = summary.compute.series.map((p) => p.cpuPct ?? 0);
    const baseline = buildBaselineOverlay(raw);
    return {
      title: "CPU utilization",
      subtitle: `Average container CPU over ${rangePhrase(dateSelection)}`,
      headlineValue: summary.compute.avgCpuPct !== null ? `${summary.compute.avgCpuPct}%` : "—",
      headlineUnit:
        summary.compute.peakCpuPct !== null ? `peak ${summary.compute.peakCpuPct}%` : `in ${shortWin}`,
      deltaText:
        summary.compute.peakCpuPct !== null && summary.compute.peakCpuPct >= 80
          ? "High peak"
          : "Within target",
      deltaTone:
        summary.compute.peakCpuPct !== null && summary.compute.peakCpuPct >= 80
          ? "negative"
          : "positive",
      series: summary.compute.series.map((p, i) => ({
        label: p.label,
        current: raw[i] ?? 0,
        previous: baseline[i] ?? null,
      })),
      valueFormatter: (v) => `${v.toFixed(1)}% CPU`,
      emptyMessage: "No CPU telemetry samples recorded yet.",
    };
  }

  // Honest fallback: release & deployment activity over time (always available!)
  const depSeries = summary.series.deployments;
  const raw = depSeries.map((p) => p.ready + p.error + p.building);
  const baseline = buildBaselineOverlay(raw);
  return {
    title: "Release activity",
    subtitle: `Deployments tracked across services over ${rangePhrase(dateSelection)}`,
    headlineValue: String(summary.kpis.totalDeployments),
    headlineUnit: `deployments in ${shortWin}`,
    deltaText:
      summary.kpis.deploySuccessRate !== null
        ? `${summary.kpis.deploySuccessRate}% ready`
        : undefined,
    deltaTone:
      summary.kpis.deploySuccessRate !== null && summary.kpis.deploySuccessRate < 90
        ? "negative"
        : "positive",
    series: depSeries.map((p, i) => ({
      label: p.label,
      current: raw[i] ?? 0,
      previous: baseline[i] ?? null,
    })),
    valueFormatter: (v) => `${Math.round(v)} deploys`,
    emptyMessage:
      "No runtime metrics or deployments recorded in this window yet. Connect provider metrics or trigger a sync.",
  };
}

export function ProjectAnalyticsPanel({
  view,
  onChangeView,
  orgId,
  orgSlug,
  projectSlug,
  projectId,
  projectName,
  services,
  deployments = [],
  pollIntervalSeconds = 30,
  onOpenAddService,
}: {
  view: ProjectAnalyticsView;
  onChangeView: (next: ProjectAnalyticsView) => void;
  orgId: string;
  orgSlug: string;
  projectSlug: string;
  projectId: string;
  projectName: string;
  services: Service[];
  deployments?: Deployment[];
  pollIntervalSeconds?: number;
  onOpenAddService: () => void;
}) {
  const queryClient = useQueryClient();
  const scopeKey = `project:${projectId}`;
  const [savedPref, setSavedPref] = useState<SavedAnalyticsWindow | null>(() =>
    loadSavedAnalyticsWindow(scopeKey),
  );

  const requestedRange = savedPref ? savedPref.selection.range : "auto";
  const requestedFrom = savedPref?.selection.from;
  const requestedTo = savedPref?.selection.to;
  const requestedGranularity = savedPref?.granularity ?? null;

  const windowQueryKey = [
    "analytics",
    orgId,
    projectId,
    requestedRange,
    requestedFrom ?? "",
    requestedTo ?? "",
    requestedGranularity ?? "auto",
  ] as const;

  const analyticsQuery = useQuery({
    queryKey: windowQueryKey,
    queryFn: () =>
      api.getAnalyticsSummary(requestedRange, projectId, orgId, {
        from: requestedFrom,
        to: requestedTo,
        granularity: requestedGranularity,
      }),
    enabled: Boolean(orgId && projectId),
    refetchInterval: Math.max(30_000, pollIntervalSeconds * 1000),
    refetchIntervalInBackground: false,
  });

  const summary = analyticsQuery.data;

  const dateSelection: DateRangeSelection = useMemo(
    () =>
      savedPref
        ? savedPref.selection
        : { range: summary?.range ?? "24h" },
    [savedPref, summary?.range],
  );
  const granularity: AnalyticsGranularity =
    savedPref?.granularity ?? summary?.granularity ?? "hour";

  const handleDateSelectionChange = (next: DateRangeSelection) => {
    const nextGranularity = defaultGranularityForSelection(next);
    setSavedPref({ selection: next, granularity: nextGranularity });
    saveAnalyticsWindow(scopeKey, next, nextGranularity);
  };

  const handleGranularityChange = (next: AnalyticsGranularity) => {
    const currentSel = savedPref?.selection ?? { range: summary?.range ?? "24h" };
    setSavedPref({ selection: currentSel, granularity: next });
    saveAnalyticsWindow(scopeKey, currentSel, next);
  };

  const refreshMutation = useMutation({
    mutationFn: () =>
      api.refreshAnalytics(requestedRange, projectId, orgId, {
        from: requestedFrom,
        to: requestedTo,
        granularity: requestedGranularity,
      }),
    onSuccess: (res) => {
      queryClient.setQueryData(windowQueryKey, res.summary);
      void queryClient.invalidateQueries({ queryKey: ["explorer", orgId, projectId] });
      const firstErr = res.sync.providerErrors?.[0];
      if (firstErr) {
        toast.error(`${firstErr.provider} metrics blocked`, {
          description: firstErr.message,
        });
      } else if (res.sync.skipped) {
        toast.info(`${projectName} already up to date`, {
          description: "Telemetry was refreshed less than 10 seconds ago.",
        });
      } else {
        const metricsWritten = res.sync.metricsWritten ?? 0;
        const routeEventsWritten = res.sync.routeEventsWritten ?? 0;
        const logsWritten = res.sync.logsWritten ?? 0;
        const probesRecorded = res.sync.probesRecorded ?? 0;
        const parts: string[] = [];
        if (metricsWritten > 0) parts.push(`${metricsWritten} metrics`);
        if (routeEventsWritten > 0) parts.push(`${routeEventsWritten} route events`);
        if (logsWritten > 0) parts.push(`${logsWritten} logs`);
        if (probesRecorded > 0) parts.push(`${probesRecorded} probes`);
        if (parts.length > 0) {
          toast.success(`${projectName} synced`, {
            description: parts.join(" · "),
          });
        } else {
          toast.info(`${projectName} up to date`, {
            description:
              res.sync.providerNotes?.[0]?.message ??
              "No new metrics or log events since the last poll.",
          });
        }
      }
    },
    onError: (err) => {
      toast.error("Could not refresh analytics", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

  const connectionsHref = `${buildWorkspacePath(orgSlug, `projects/${projectSlug}`)}?tab=connections`;
  const logsHref = `${buildWorkspacePath(orgSlug, `projects/${projectSlug}`)}?tab=logs`;
  const mcpHref = buildWorkspacePath(orgSlug, "mcp");
  const boardHref = buildWorkspacePath(orgSlug, `projects/${projectSlug}`);

  const scopedServices = useMemo(() => filterServicesForView(view, services), [view, services]);
  const scopedServiceIds = useMemo(
    () => new Set(scopedServices.map((s) => s.id)),
    [scopedServices],
  );

  // Build inline horizontal tabs directly from detected services on this project's board
  const stackTabs = useMemo(() => {
    const runtime = services.filter((s) => s.kind !== "repo");
    const tabs: Array<{ id: ProjectAnalyticsView; label: string; count?: number }> = [
      { id: "overview", label: "Overview", count: runtime.length || undefined },
    ];
    const apiCount = runtime.filter((s) => s.kind === "api" || s.kind === "fullstack").length;
    const feCount = runtime.filter(
      (s) => s.kind === "frontend" || s.kind === "fullstack" || s.kind === "dns",
    ).length;
    const dbCount = runtime.filter((s) => s.kind === "database").length;
    const cacheCount = runtime.filter((s) => s.kind === "cache").length;
    const jobsCount = runtime.filter((s) => s.kind === "queue" || s.kind === "worker").length;

    if (apiCount > 0) tabs.push({ id: "api", label: "API", count: apiCount });
    if (feCount > 0) tabs.push({ id: "frontend", label: "Frontend", count: feCount });
    if (dbCount > 0) tabs.push({ id: "database", label: "Database", count: dbCount });
    if (cacheCount > 0) tabs.push({ id: "cache", label: "Cache", count: cacheCount });
    if (jobsCount > 0) tabs.push({ id: "jobs", label: "Jobs", count: jobsCount });
    return tabs;
  }, [services]);

  const scopedContainers = useMemo(() => {
    const allContainers = summary?.containers ?? [];
    const matched = buildFallbackContainers(scopedServices, allContainers);
    return matched;
  }, [scopedServices, summary?.containers]);

  const scopedSpikes = useMemo(() => {
    if (!summary) return [];
    if (view === "overview") return summary.activeSpikes;
    return summary.activeSpikes.filter((s) => scopedServiceIds.has(s.serviceId));
  }, [summary, view, scopedServiceIds]);

  const latestDeploy = useMemo(() => {
    const dep =
      deployments.find((d) => !d.serviceId || scopedServiceIds.has(d.serviceId)) ?? deployments[0];
    if (!dep) return null;
    return {
      sha: dep.commitSha ?? null,
      status: dep.status,
      message: dep.commitMessage ?? null,
      relativeTime: formatRelative(dep.startedAt),
    };
  }, [deployments, scopedServiceIds]);

  const totalRuntimeCount = useMemo(
    () => services.filter((s) => s.kind !== "repo").length,
    [services],
  );

  const trend = useMemo(
    () => (summary ? computePrimaryTrend(view, summary, dateSelection) : null),
    [view, summary, dateSelection],
  );

  // Build proportional breakdown rows per view ("Where traffic / resources / latency go")
  const breakdownConfig = useMemo<{
    title: string;
    subtitle: string;
    actionLabel?: string;
    actionHref?: string;
    rows: BreakdownRow[];
    emptyMessage: string;
  }>(() => {
    if (!summary) {
      return {
        title: "Breakdown",
        subtitle: "",
        rows: [],
        emptyMessage: "Loading…",
      };
    }

    if (view === "api") {
      const eps = summary.httpApi.endpoints;
      if (eps.length > 0) {
        return {
          title: "Top endpoints",
          subtitle: `Requests and p95 latency (${rangeShort(dateSelection)})`,
          actionLabel: "Logs",
          actionHref: logsHref,
          rows: eps.slice(0, 5).map((ep) => ({
            id: `${ep.serviceId}:${ep.method}:${ep.routePattern}`,
            label: `${ep.method} ${ep.routePattern}`,
            secondary: ep.p95Ms !== null ? `p95 ${formatMs(ep.p95Ms)}` : undefined,
            value: ep.requestCount,
            valueLabel: formatCompactNumber(ep.requestCount),
            href: `${logsHref}&route=${encodeURIComponent(ep.routePattern)}`,
            mono: true,
          })),
          emptyMessage: "No endpoint route metrics captured yet.",
        };
      }
      return {
        title: "API services",
        subtitle: "Mapped backend services",
        actionLabel: "Board",
        actionHref: boardHref,
        rows: scopedContainers.map((c) => ({
          id: c.serviceId,
          label: c.serviceName,
          secondary: c.provider,
          value: c.cpuPct ?? (c.status === "healthy" ? 1 : 0.2),
          valueLabel: c.cpuPct !== null ? `${c.cpuPct}%` : c.status === "healthy" ? "Online" : c.status,
        })),
        emptyMessage: "Map an API service on the Infra Board to track routes and latency.",
      };
    }

    if (view === "frontend") {
      const probes = summary.synthetic.probes.filter((p) => scopedServiceIds.has(p.serviceId));
      const list = probes.length > 0 ? probes : summary.synthetic.probes;
      return {
        title: "Edge endpoints",
        subtitle: "Measured response time (TTFB)",
        actionLabel: "Board",
        actionHref: boardHref,
        rows: list.slice(0, 5).map((p) => ({
          id: p.serviceId,
          label: p.serviceName,
          secondary: p.sslDaysRemaining !== null ? `TLS ${p.sslDaysRemaining}d` : p.provider,
          value: p.ttfbMs ?? 10,
          valueLabel: p.ttfbMs !== null ? formatMs(p.ttfbMs) : p.ok ? "OK" : "Down",
        })),
        emptyMessage: "Add a public URL to your frontend service to track edge TTFB and TLS.",
      };
    }

    if (view === "database") {
      return {
        title: "Database instances",
        subtitle: "Storage and active connections",
        actionLabel: "Board",
        actionHref: boardHref,
        rows: summary.database.services.slice(0, 5).map((db) => ({
          id: db.serviceId,
          label: db.serviceName,
          secondary:
            db.activeConnections !== null ? `${db.activeConnections} conn` : db.provider,
          value:
            db.quotaPct ??
            (db.storageBytes !== null ? db.storageBytes / (1024 * 1024) : null) ??
            db.activeConnections ??
            1,
          valueLabel:
            db.quotaPct !== null
              ? `${db.quotaPct}%`
              : db.storageBytes !== null
                ? formatBytesCompact(db.storageBytes)
                : db.status === "healthy"
                  ? "Online"
                  : db.status,
        })),
        emptyMessage: "No database services mapped to this project.",
      };
    }

    if (view === "cache") {
      return {
        title: "Cache instances",
        subtitle: "Hit ratio and throughput",
        actionLabel: "Board",
        actionHref: boardHref,
        rows: summary.cache.services.slice(0, 5).map((cache) => ({
          id: cache.serviceId,
          label: cache.serviceName,
          secondary:
            cache.throughputOps !== null
              ? `${formatCompactNumber(cache.throughputOps)} ops`
              : cache.provider,
          value: cache.hitRatioPct ?? cache.throughputOps ?? 1,
          valueLabel:
            cache.hitRatioPct !== null
              ? `${cache.hitRatioPct}%`
              : cache.status === "healthy"
                ? "Online"
                : cache.status,
        })),
        emptyMessage: "No cache services mapped to this project.",
      };
    }

    if (view === "jobs") {
      return {
        title: "Job functions",
        subtitle: `Runs over ${rangePhrase(dateSelection)}`,
        actionLabel: "Board",
        actionHref: boardHref,
        rows: summary.jobs.functions.slice(0, 5).map((fn) => ({
          id: fn.name,
          label: fn.name,
          secondary: fn.p95DurationMs !== null ? `p95 ${formatMs(fn.p95DurationMs)}` : undefined,
          value: fn.runs,
          valueLabel: formatCompactNumber(fn.runs),
          mono: true,
        })),
        emptyMessage: "No job functions reported in this window.",
      };
    }

    // Overview: show top routes when HTTP telemetry exists, else service health/CPU share
    if (summary.httpApi.endpoints.length > 0) {
      return {
        title: "Where traffic goes",
        subtitle: `Top endpoints (${rangeShort(dateSelection)})`,
        actionLabel: "Logs",
        actionHref: logsHref,
        rows: summary.httpApi.endpoints.slice(0, 5).map((ep) => ({
          id: `${ep.serviceId}:${ep.method}:${ep.routePattern}`,
          label: ep.routePattern,
          secondary: `${formatCompactNumber(ep.requestCount)} req`,
          value: ep.requestCount,
          valueLabel: ep.p95Ms !== null ? formatMs(ep.p95Ms) : `${ep.errorRatePct}%`,
          href: `${logsHref}&route=${encodeURIComponent(ep.routePattern)}`,
          mono: true,
        })),
        emptyMessage: "No route traffic recorded yet.",
      };
    }

    return {
      title: "Stack distribution",
      subtitle: "Mapped services by runtime layer",
      actionLabel: "Board",
      actionHref: boardHref,
      rows: scopedContainers.slice(0, 5).map((c) => ({
        id: c.serviceId,
        label: c.serviceName,
        secondary: c.kind,
        value: c.cpuPct ?? (c.status === "healthy" ? 1 : 0.25),
        valueLabel:
          c.cpuPct !== null ? `${c.cpuPct}% CPU` : c.status === "healthy" ? "Online" : c.status,
      })),
      emptyMessage: "Map services on the Infra Board to see live distribution.",
    };
  }, [view, summary, dateSelection, logsHref, projectId, boardHref, scopedContainers, scopedServiceIds]);

  // Compute 4 focused KPI cards tailored strictly to the active tab
  const kpiSpec = useMemo(() => {
    if (!summary) return null;

    const onlineScoped = scopedServices.filter((s) => s.status === "healthy").length;
    const totalScoped = scopedServices.length;
    const depSpark = summary.series.deployments.map((p) => p.ready + p.error);
    const reqSpark = summary.httpApi.series.map((p) => p.requests);
    const cpuSpark = summary.compute.series
      .map((p) => p.cpuPct)
      .filter((v): v is number => v !== null);
    const latSpark = summary.dailyLatency
      .map((d) => d.p95Ms ?? d.p50Ms)
      .filter((v): v is number => v !== null);

    if (view === "api") {
      const successRate =
        summary.httpApi.errorRatePct !== null
          ? Number((100 - summary.httpApi.errorRatePct).toFixed(1))
          : totalScoped > 0
            ? Math.round((onlineScoped / totalScoped) * 100)
            : 100;
      return {
        hero: {
          label: "API success rate",
          value: `${successRate}`,
          unit: "%",
          badgeText:
            summary.httpApi.count5xx > 0 ? `${summary.httpApi.count5xx} 5xx` : "Healthy",
          note: `${onlineScoped}/${totalScoped} online`,
          icon: <ShieldCheck className="size-4" aria-hidden />,
        },
        cards: [
          {
            label: "Total requests",
            value: formatCompactNumber(summary.httpApi.totalRequests),
            unit: "req",
            deltaText:
              summary.httpApi.requestsPerMin !== null
                ? `${summary.httpApi.requestsPerMin}/min`
                : "No traffic yet",
            deltaTone: "neutral" as const,
            note: rangePhrase(dateSelection),
            icon: <Server className="size-4" aria-hidden />,
            sparkline: reqSpark,
          },
          {
            label: "Tail latency (p95)",
            value:
              summary.httpApi.p95Ms !== null
                ? String(Math.round(summary.httpApi.p95Ms))
                : summary.synthetic.avgTtfbMs !== null
                  ? String(Math.round(summary.synthetic.avgTtfbMs))
                  : "—",
            unit: summary.httpApi.p95Ms !== null || summary.synthetic.avgTtfbMs !== null ? "ms" : undefined,
            deltaText:
              summary.httpApi.p50Ms !== null ? `p50 ${formatMs(summary.httpApi.p50Ms)}` : "Edge TTFB",
            deltaTone:
              (summary.httpApi.p95Ms ?? 0) >= 800 ? ("negative" as const) : ("positive" as const),
            note: summary.httpApi.p99Ms !== null ? `p99 ${formatMs(summary.httpApi.p99Ms)}` : undefined,
            icon: <Gauge className="size-4" aria-hidden />,
            sparkline: latSpark,
          },
          {
            label: "Peak CPU",
            value: summary.compute.peakCpuPct !== null ? `${summary.compute.peakCpuPct}` : "—",
            unit: summary.compute.peakCpuPct !== null ? "%" : undefined,
            deltaText:
              summary.compute.avgCpuPct !== null
                ? `avg ${summary.compute.avgCpuPct}%`
                : "Awaiting metrics",
            deltaTone:
              (summary.compute.peakCpuPct ?? 0) >= 85 ? ("negative" as const) : ("neutral" as const),
            note:
              summary.compute.avgMemoryMb !== null
                ? `${summary.compute.avgMemoryMb} MB RAM`
                : undefined,
            icon: <Cpu className="size-4" aria-hidden />,
            sparkline: cpuSpark,
          },
        ],
      };
    }

    if (view === "frontend") {
      const avail = summary.synthetic.availabilityPct ?? summary.kpis.uptimePct;
      return {
        hero: {
          label: "Availability",
          value: avail !== null ? `${avail}` : "100",
          unit: "%",
          badgeText: `${onlineScoped}/${totalScoped} online`,
          note: rangePhrase(dateSelection),
          icon: <Globe className="size-4" aria-hidden />,
        },
        cards: [
          {
            label: summary.kpis.pageviews !== null ? "Pageviews" : "Edge requests",
            value: formatCompactNumber(
              summary.kpis.pageviews ?? summary.httpApi.totalRequests,
            ),
            unit: summary.kpis.pageviews !== null ? "views" : "req",
            deltaText:
              summary.kpis.uniqueVisitors !== null
                ? `${formatCompactNumber(summary.kpis.uniqueVisitors)} unique`
                : "Live edge",
            deltaTone: "neutral" as const,
            note: rangePhrase(dateSelection),
            icon: <Activity className="size-4" aria-hidden />,
            sparkline:
              summary.series.traffic.length > 1
                ? summary.series.traffic.map((p) => p.pageviews)
                : reqSpark,
          },
          {
            label: "Avg. TTFB",
            value:
              summary.synthetic.avgTtfbMs !== null
                ? String(Math.round(summary.synthetic.avgTtfbMs))
                : "—",
            unit: summary.synthetic.avgTtfbMs !== null ? "ms" : undefined,
            deltaText:
              summary.httpApi.cacheHitRatioPct !== null
                ? `${summary.httpApi.cacheHitRatioPct}% cache hit`
                : "Synthetic probe",
            deltaTone:
              (summary.synthetic.avgTtfbMs ?? 0) >= 600
                ? ("negative" as const)
                : ("positive" as const),
            icon: <Gauge className="size-4" aria-hidden />,
            sparkline: latSpark,
          },
          {
            label: "TLS certificate",
            value:
              summary.synthetic.lowestSslDays !== null
                ? String(summary.synthetic.lowestSslDays)
                : "—",
            unit: summary.synthetic.lowestSslDays !== null ? "days" : undefined,
            deltaText:
              summary.synthetic.lowestSslDays !== null && summary.synthetic.lowestSslDays <= 14
                ? "Renewing soon"
                : "Valid",
            deltaTone:
              summary.synthetic.lowestSslDays !== null && summary.synthetic.lowestSslDays <= 14
                ? ("negative" as const)
                : ("positive" as const),
            note: "Nearest expiry",
            icon: <ShieldCheck className="size-4" aria-hidden />,
          },
        ],
      };
    }

    if (view === "database") {
      const dbs = summary.database.services;
      const hottest = [...dbs].sort((a, b) => (b.quotaPct ?? -1) - (a.quotaPct ?? -1))[0];
      const totalConns = dbs.reduce((s, d) => s + (d.activeConnections ?? 0), 0);
      const hasConns = dbs.some((d) => d.activeConnections !== null);
      const cacheHits = dbs.map((d) => d.cacheHitRatioPct).filter((v): v is number => v !== null);
      const avgHit =
        cacheHits.length > 0
          ? Number((cacheHits.reduce((a, b) => a + b, 0) / cacheHits.length).toFixed(1))
          : null;
      const deadlocks = dbs.reduce((s, d) => s + (d.deadlocks ?? 0), 0);
      const dbConnSpark = summary.database.series
        .map((p) => p.activeConnections)
        .filter((v): v is number => v !== null);

      return {
        hero: {
          label: hottest?.quotaPct !== null && hottest?.quotaPct !== undefined ? "Peak quota" : "Database status",
          value:
            hottest?.quotaPct !== null && hottest?.quotaPct !== undefined
              ? `${hottest.quotaPct}`
              : `${onlineScoped}/${totalScoped}`,
          unit: hottest?.quotaPct !== null && hottest?.quotaPct !== undefined ? "%" : "online",
          badgeText: hottest?.serviceName ?? "Synced",
          note:
            hottest?.projectedDaysToLimit !== null && hottest?.projectedDaysToLimit !== undefined
              ? `~${hottest.projectedDaysToLimit}d runway`
              : `${dbs.length} instance${dbs.length === 1 ? "" : "s"}`,
          icon: <Database className="size-4" aria-hidden />,
        },
        cards: [
          {
            label: "Active connections",
            value: hasConns ? String(totalConns) : "—",
            unit: hasConns ? "conn" : undefined,
            deltaText:
              hottest?.maxConnections !== null && hottest?.maxConnections !== undefined
                ? `of ${hottest.maxConnections} max`
                : "Pool telemetry",
            deltaTone: "neutral" as const,
            icon: <Activity className="size-4" aria-hidden />,
            sparkline: dbConnSpark,
          },
          {
            label: "Buffer cache hit",
            value: avgHit !== null ? `${avgHit}` : "—",
            unit: avgHit !== null ? "%" : undefined,
            deltaText:
              avgHit !== null ? (avgHit >= 95 ? "Optimal" : "Low cache hit") : "Awaiting stats",
            deltaTone: avgHit !== null && avgHit < 90 ? ("negative" as const) : ("positive" as const),
            icon: <Zap className="size-4" aria-hidden />,
          },
          {
            label: "Storage & locks",
            value:
              hottest?.storageBytes !== null && hottest?.storageBytes !== undefined
                ? formatBytesCompact(hottest.storageBytes)
                : String(deadlocks),
            unit:
              hottest?.storageBytes !== null && hottest?.storageBytes !== undefined
                ? undefined
                : "deadlocks",
            deltaText: deadlocks > 0 ? `${deadlocks} deadlocks` : "0 deadlocks",
            deltaTone: deadlocks > 0 ? ("negative" as const) : ("positive" as const),
            icon: <HardDrive className="size-4" aria-hidden />,
          },
        ],
      };
    }

    if (view === "cache") {
      const primary = summary.cache.services[0];
      const opsSpark = summary.cache.series.map((p) => p.throughput);
      return {
        hero: {
          label: "Cache hit ratio",
          value:
            primary?.hitRatioPct !== null && primary?.hitRatioPct !== undefined
              ? `${primary.hitRatioPct}`
              : `${onlineScoped}/${totalScoped}`,
          unit:
            primary?.hitRatioPct !== null && primary?.hitRatioPct !== undefined ? "%" : "online",
          badgeText: primary?.serviceName ?? "Redis",
          note: rangePhrase(dateSelection),
          icon: <Zap className="size-4" aria-hidden />,
        },
        cards: [
          {
            label: "Throughput",
            value:
              primary?.throughputOps !== null && primary?.throughputOps !== undefined
                ? formatCompactNumber(primary.throughputOps)
                : "—",
            unit: primary?.throughputOps !== null && primary?.throughputOps !== undefined ? "ops" : undefined,
            deltaText:
              primary?.activeConnections !== null && primary?.activeConnections !== undefined
                ? `${primary.activeConnections} clients`
                : "Commands",
            deltaTone: "neutral" as const,
            icon: <Activity className="size-4" aria-hidden />,
            sparkline: opsSpark,
          },
          {
            label: "Tail latency (p99)",
            value:
              primary?.latencyP99Ms !== null && primary?.latencyP99Ms !== undefined
                ? String(primary.latencyP99Ms)
                : "—",
            unit:
              primary?.latencyP99Ms !== null && primary?.latencyP99Ms !== undefined
                ? "ms"
                : undefined,
            deltaText:
              primary?.latencyP50Ms !== null && primary?.latencyP50Ms !== undefined
                ? `p50 ${primary.latencyP50Ms}ms`
                : "Response time",
            deltaTone:
              (primary?.latencyP99Ms ?? 0) >= 50 ? ("negative" as const) : ("positive" as const),
            icon: <Gauge className="size-4" aria-hidden />,
          },
          {
            label: "Memory used",
            value: formatBytesCompact(primary?.memoryBytes),
            deltaText:
              primary?.maxMemoryBytes !== null && primary?.maxMemoryBytes !== undefined
                ? `of ${formatBytesCompact(primary.maxMemoryBytes)}`
                : "Instance RAM",
            deltaTone: "neutral" as const,
            icon: <HardDrive className="size-4" aria-hidden />,
          },
        ],
      };
    }

    if (view === "jobs") {
      const successRate =
        summary.jobs.failureRatePct !== null
          ? Number((100 - summary.jobs.failureRatePct).toFixed(1))
          : 100;
      const runSpark = summary.jobs.series.map((p) => p.completed + p.failed);
      return {
        hero: {
          label: "Completion rate",
          value: `${successRate}`,
          unit: "%",
          badgeText: `${summary.jobs.failedRuns} failed`,
          note: rangePhrase(dateSelection),
          icon: <Workflow className="size-4" aria-hidden />,
        },
        cards: [
          {
            label: "Total runs",
            value: formatCompactNumber(summary.jobs.totalRuns),
            unit: "runs",
            deltaText: `${summary.jobs.functions.length} functions`,
            deltaTone: "neutral" as const,
            icon: <Activity className="size-4" aria-hidden />,
            sparkline: runSpark,
          },
          {
            label: "Duration (p95)",
            value:
              summary.jobs.p95DurationMs !== null ? String(summary.jobs.p95DurationMs) : "—",
            unit: summary.jobs.p95DurationMs !== null ? "ms" : undefined,
            deltaText: "Execution tail",
            deltaTone: "neutral" as const,
            icon: <Gauge className="size-4" aria-hidden />,
          },
          {
            label: "Retries",
            value: formatCompactNumber(summary.jobs.retriedRuns),
            unit: "retried",
            deltaText: summary.jobs.failedRuns > 0 ? `${summary.jobs.failedRuns} errors` : "Clean",
            deltaTone: summary.jobs.failedRuns > 0 ? ("negative" as const) : ("positive" as const),
            icon: <AlertTriangle className="size-4" aria-hidden />,
          },
        ],
      };
    }

    // Default: Project Overview
    const uptimeVal = summary.kpis.uptimePct ?? summary.synthetic.availabilityPct;
    return {
      hero: {
        label: "Services online",
        value: `${summary.kpis.onlineServices}/${summary.kpis.totalServices}`,
        badgeText: uptimeVal !== null ? `${uptimeVal}% uptime` : "Healthy",
        note:
          summary.kpis.openIncidents > 0
            ? `${summary.kpis.openIncidents} open alert${summary.kpis.openIncidents === 1 ? "" : "s"}`
            : "All tracked healthy",
        icon: <Server className="size-4" aria-hidden />,
      },
      cards: [
        {
          label: summary.httpApi.totalRequests > 0 ? "Total requests" : "Deployments",
          value:
            summary.httpApi.totalRequests > 0
              ? formatCompactNumber(summary.httpApi.totalRequests)
              : String(summary.kpis.totalDeployments),
          unit: summary.httpApi.totalRequests > 0 ? "req" : "runs",
          deltaText:
            summary.httpApi.totalRequests > 0
              ? `${summary.httpApi.errorRatePct ?? 0}% err`
              : summary.kpis.deploySuccessRate !== null
                ? `${summary.kpis.deploySuccessRate}% ready`
                : `${summary.dora.deployFrequencyPerDay}/day`,
          deltaTone:
            (summary.httpApi.errorRatePct ?? 0) >= 2 ? ("negative" as const) : ("positive" as const),
          note: rangePhrase(dateSelection),
          icon:
            summary.httpApi.totalRequests > 0 ? (
              <Globe className="size-4" aria-hidden />
            ) : (
              <Rocket className="size-4" aria-hidden />
            ),
          sparkline: summary.httpApi.totalRequests > 0 ? reqSpark : depSpark,
        },
        {
          label: summary.httpApi.p95Ms !== null ? "Avg. latency (p95)" : "Edge TTFB",
          value:
            summary.httpApi.p95Ms !== null
              ? String(Math.round(summary.httpApi.p95Ms))
              : summary.synthetic.avgTtfbMs !== null
                ? String(Math.round(summary.synthetic.avgTtfbMs))
                : "—",
          unit:
            summary.httpApi.p95Ms !== null || summary.synthetic.avgTtfbMs !== null
              ? "ms"
              : undefined,
          deltaText:
            summary.httpApi.p50Ms !== null
              ? `p50 ${formatMs(summary.httpApi.p50Ms)}`
              : "Synthetic check",
          deltaTone:
            (summary.httpApi.p95Ms ?? summary.synthetic.avgTtfbMs ?? 0) >= 800
              ? ("negative" as const)
              : ("positive" as const),
          icon: <Gauge className="size-4" aria-hidden />,
          sparkline: latSpark,
        },
        {
          label: "Peak CPU",
          value: summary.compute.peakCpuPct !== null ? `${summary.compute.peakCpuPct}` : "—",
          unit: summary.compute.peakCpuPct !== null ? "%" : undefined,
          deltaText:
            summary.compute.avgCpuPct !== null
              ? `avg ${summary.compute.avgCpuPct}%`
              : summary.kpis.openIncidents > 0
                ? `${summary.kpis.openIncidents} incidents`
                : "No spikes",
          deltaTone:
            (summary.compute.peakCpuPct ?? 0) >= 85
              ? ("negative" as const)
              : summary.compute.avgCpuPct !== null
                ? ("positive" as const)
                : ("neutral" as const),
          note:
            summary.compute.avgMemoryMb !== null
              ? `${summary.compute.avgMemoryMb} MB avg RAM`
              : undefined,
          icon: <Cpu className="size-4" aria-hidden />,
          sparkline: cpuSpark,
        },
      ],
    };
  }, [summary, view, scopedServices, dateSelection]);

  const windowShortLabel = rangeShort(dateSelection);

  return (
    <div className="@container space-y-4">
      {/* Single-Row Header: Static Heading Left, Tabs + Date Range + Rectangular Actions Right */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sf-line pb-3">
        <div className="min-w-0">
          <h1 className="truncate text-[18px]/tight font-semibold tracking-[-0.02em] text-foreground">
            {projectName}
          </h1>
          <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
            {totalRuntimeCount} service{totalRuntimeCount === 1 ? "" : "s"}
          </p>
        </div>

        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {stackTabs.length > 1 ? (
            <SegmentedTabs
              ariaLabel="Detected stack layers"
              size="sm"
              items={stackTabs}
              value={view}
              onValueChange={onChangeView}
            />
          ) : null}

          <DateRangePicker
            value={dateSelection}
            onChange={handleDateSelectionChange}
          />

          <div className="flex shrink-0 items-center gap-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="secondary"
                  size="icon-sm"
                  aria-label="Refresh telemetry"
                  disabled={refreshMutation.isPending}
                  onClick={() => refreshMutation.mutate()}
                  className="border-sf-line-strong bg-sf-control hover:bg-sf-hover"
                >
                  <RefreshCw
                    className={`size-3.5 ${refreshMutation.isPending ? "animate-spin" : ""}`}
                    aria-hidden
                  />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">Refresh telemetry</TooltipContent>
            </Tooltip>

            <Button variant="primary" size="sm" onClick={onOpenAddService}>
              <Plus className="size-3.5" aria-hidden />
              Map service
            </Button>
          </div>
        </div>
      </div>

      {/* Slim Single-Line Provider Notice (only when a provider is blocked) */}
      {summary?.providerNotices && summary.providerNotices.length > 0 ? (
        <ProviderNoticeStrip
          notices={summary.providerNotices}
          connectionsHref={connectionsHref}
        />
      ) : null}

      {analyticsQuery.isLoading || !summary || !kpiSpec || !trend ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading project telemetry">
          <div className="grid grid-cols-2 gap-3 @3xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="flex h-28 flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-4"
              >
                <div className="flex items-center justify-between">
                  <Skeleton className="h-3.5 w-24 rounded-full" delayMs={i * 65} />
                  <Skeleton className="h-4 w-12 rounded-md" delayMs={i * 65 + 30} />
                </div>
                <Skeleton className="h-6 w-20 rounded-md" delayMs={i * 65 + 55} />
                <Skeleton className="h-3 w-28 rounded-full" delayMs={i * 65 + 85} />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 gap-3 @3xl:grid-cols-12">
            <div className="flex h-80 flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-4 @3xl:col-span-8">
              <div className="flex items-start justify-between gap-2">
                <div className="space-y-1.5">
                  <Skeleton className="h-4 w-36 rounded-full" />
                  <Skeleton className="h-3 w-52 max-w-full rounded-full" delayMs={50} />
                </div>
                <Skeleton className="h-7 w-40 rounded-lg" delayMs={90} />
              </div>
              <div className="mt-4 flex flex-1 items-end gap-2.5 border-b border-sf-line px-2 pb-2">
                {["h-14", "h-24", "h-18", "h-32", "h-26", "h-36", "h-22", "h-28"].map(
                  (h, idx) => (
                    <Skeleton
                      key={idx}
                      className={`${h} flex-1 rounded-t-md`}
                      delayMs={idx * 50}
                    />
                  ),
                )}
              </div>
            </div>
            <div className="flex flex-col gap-3 @3xl:col-span-4">
              <div className="flex h-44 flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-4">
                <div className="flex items-center justify-between">
                  <Skeleton className="h-4 w-24 rounded-full" />
                  <Skeleton className="h-3 w-12 rounded-full" delayMs={45} />
                </div>
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <Skeleton className="h-3 w-32 rounded-full" delayMs={65} />
                    <Skeleton className="h-3 w-10 rounded-full" delayMs={95} />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <Skeleton className="h-3 w-28 rounded-full" delayMs={120} />
                    <Skeleton className="h-3 w-12 rounded-full" delayMs={150} />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <Skeleton className="h-3 w-24 rounded-full" delayMs={175} />
                    <Skeleton className="h-3 w-14 rounded-full" delayMs={205} />
                  </div>
                </div>
                <Skeleton className="h-2.5 w-full rounded-full" delayMs={220} />
              </div>
              <div className="flex h-33 flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-4">
                <div className="space-y-1.5">
                  <Skeleton className="h-3.5 w-28 rounded-full" delayMs={80} />
                  <Skeleton className="h-3 w-44 max-w-full rounded-full" delayMs={125} />
                </div>
                <Skeleton className="h-8 w-full rounded-xl" delayMs={170} />
              </div>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 @2xl:grid-cols-2 @4xl:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div
                key={i}
                className="flex h-56 flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-4"
              >
                <div className="space-y-1.5">
                  <Skeleton className="h-4 w-28 rounded-full" delayMs={i * 70} />
                  <Skeleton className="h-3 w-40 rounded-full" delayMs={i * 70 + 35} />
                </div>
                <Skeleton className="mt-4 h-30 w-full rounded-lg" delayMs={i * 70 + 70} />
              </div>
            ))}
          </div>
        </div>
      ) : (
        <>
          {/* Row 1: Domain-Tailored 4-Card Hero KPI Strip */}
          <section
            aria-label="Key metrics"
            className="grid grid-cols-2 items-stretch gap-3 @3xl:grid-cols-4"
          >
            <BentoKpiHeroCard {...kpiSpec.hero} />
            {kpiSpec.cards.map((card) => (
              <BentoKpiCard key={card.label} {...card} />
            ))}
          </section>

          {/* Specialized Per-Layer Visualizations (distinct per domain, zero cookie-cutter cloning) */}
          {view === "api" ? (
            <>
              <section className="grid grid-cols-1 items-stretch gap-3 @3xl:grid-cols-12">
                <div className="@3xl:col-span-7">
                  <ApiTrafficStatusCard
                    httpApi={summary.httpApi}
                    granularity={granularity}
                    onGranularityChange={handleGranularityChange}
                    windowLabel={windowShortLabel}
                  />
                </div>
                <div className="flex flex-col gap-3 @3xl:col-span-5">
                  <HatchedLatencyBarCard
                    title="Tail latency"
                    subtitle="p50 / p95 per day (ms)"
                    bars={summary.dailyLatency}
                  />
                  <ServicesAnchorCard
                    title="API services"
                    actionHref={boardHref}
                    containers={scopedContainers}
                    latestDeploy={latestDeploy}
                  />
                </div>
              </section>

              {summary.httpApi.endpoints.length > 0 ? (
                <EndpointPerformanceTable
                  endpoints={summary.httpApi.endpoints}
                  logsHref={logsHref}
                  projectId={projectId}
                />
              ) : (
                <section className="grid grid-cols-1 items-stretch gap-3 @3xl:grid-cols-2">
                  <ProportionalBreakdownCard
                    title={breakdownConfig.title}
                    subtitle={breakdownConfig.subtitle}
                    actionLabel={breakdownConfig.actionLabel}
                    actionHref={breakdownConfig.actionHref}
                    rows={breakdownConfig.rows}
                    emptyMessage={breakdownConfig.emptyMessage}
                  />
                  <FocusRailCard
                    spikes={scopedSpikes}
                    logsHref={logsHref}
                    mcpHref={mcpHref}
                    projectId={projectId}
                    mcpUrl={CONSOLE_CONFIG.mcpUrl}
                  />
                </section>
              )}
            </>
          ) : view === "frontend" ? (
            <>
              <section className="grid grid-cols-1 items-stretch gap-3 @3xl:grid-cols-12">
                <div className="@3xl:col-span-8">
                  <PrimaryTrendCard
                    title={trend.title}
                    subtitle={trend.subtitle}
                    headlineValue={trend.headlineValue}
                    headlineUnit={trend.headlineUnit}
                    deltaText={trend.deltaText}
                    deltaTone={trend.deltaTone}
                    series={trend.series}
                    valueFormatter={trend.valueFormatter}
                    granularity={granularity}
                    onGranularityChange={handleGranularityChange}
                    emptyMessage={trend.emptyMessage}
                  />
                </div>
                <div className="flex flex-col gap-3 @3xl:col-span-4">
                  <ServicesAnchorCard
                    title="Frontend services"
                    actionHref={boardHref}
                    containers={scopedContainers}
                    latestDeploy={latestDeploy}
                  />
                  <EdgeCacheSslCard
                    cacheHitRatioPct={summary.httpApi.cacheHitRatioPct}
                    synthetic={summary.synthetic}
                  />
                </div>
              </section>

              <section className="grid grid-cols-1 items-stretch gap-3 @3xl:grid-cols-12">
                <div className="@3xl:col-span-7">
                  <UptimeStripCard synthetic={summary.synthetic} />
                </div>
                <div className="@3xl:col-span-5">
                  <ProportionalBreakdownCard
                    title={breakdownConfig.title}
                    subtitle={breakdownConfig.subtitle}
                    actionLabel={breakdownConfig.actionLabel}
                    actionHref={breakdownConfig.actionHref}
                    rows={breakdownConfig.rows}
                    emptyMessage={breakdownConfig.emptyMessage}
                  />
                </div>
              </section>
            </>
          ) : view === "database" ? (
            <>
              <section className="grid grid-cols-1 items-stretch gap-3 @3xl:grid-cols-12">
                <div className="@3xl:col-span-7">
                  <PrimaryTrendCard
                    title={trend.title}
                    subtitle={trend.subtitle}
                    headlineValue={trend.headlineValue}
                    headlineUnit={trend.headlineUnit}
                    deltaText={trend.deltaText}
                    deltaTone={trend.deltaTone}
                    series={trend.series}
                    valueFormatter={trend.valueFormatter}
                    granularity={granularity}
                    onGranularityChange={handleGranularityChange}
                    emptyMessage={trend.emptyMessage}
                  />
                </div>
                <div className="@3xl:col-span-5">
                  <DatabaseCapacityCard database={summary.database} />
                </div>
              </section>

              <DatabaseInstancesTable database={summary.database} boardHref={boardHref} />
            </>
          ) : view === "cache" ? (
            <>
              <section className="grid grid-cols-1 items-stretch gap-3 @3xl:grid-cols-12">
                <div className="@3xl:col-span-7">
                  <CacheHitMissCard
                    cache={summary.cache}
                    granularity={granularity}
                    onGranularityChange={handleGranularityChange}
                    windowLabel={windowShortLabel}
                  />
                </div>
                <div className="flex flex-col gap-3 @3xl:col-span-5">
                  <CacheResourcesCard cache={summary.cache} />
                  <ServicesAnchorCard
                    title="Cache instances"
                    actionHref={boardHref}
                    containers={scopedContainers}
                    latestDeploy={null}
                  />
                </div>
              </section>
            </>
          ) : view === "jobs" ? (
            <>
              <section className="grid grid-cols-1 items-stretch gap-3 @3xl:grid-cols-12">
                <div className="@3xl:col-span-7">
                  <JobsOutcomeCard
                    jobs={summary.jobs}
                    granularity={granularity}
                    onGranularityChange={handleGranularityChange}
                    windowLabel={windowShortLabel}
                  />
                </div>
                <div className="flex flex-col gap-3 @3xl:col-span-5">
                  <ServicesAnchorCard
                    title="Worker & queue services"
                    actionHref={boardHref}
                    containers={scopedContainers}
                    latestDeploy={latestDeploy}
                  />
                  <ProportionalBreakdownCard
                    title={breakdownConfig.title}
                    subtitle={breakdownConfig.subtitle}
                    actionLabel={breakdownConfig.actionLabel}
                    actionHref={breakdownConfig.actionHref}
                    rows={breakdownConfig.rows}
                    emptyMessage={breakdownConfig.emptyMessage}
                  />
                </div>
              </section>

              <JobsFunctionsTable jobs={summary.jobs} />
            </>
          ) : (
            /* Executive Project Overview Bento */
            <>
              <section className="grid grid-cols-1 items-stretch gap-3 @3xl:grid-cols-12">
                <div className="@3xl:col-span-8">
                  <PrimaryTrendCard
                    title={trend.title}
                    subtitle={trend.subtitle}
                    headlineValue={trend.headlineValue}
                    headlineUnit={trend.headlineUnit}
                    deltaText={trend.deltaText}
                    deltaTone={trend.deltaTone}
                    series={trend.series}
                    valueFormatter={trend.valueFormatter}
                    granularity={granularity}
                    onGranularityChange={handleGranularityChange}
                    emptyMessage={trend.emptyMessage}
                  />
                </div>

                <div className="flex flex-col gap-3 @3xl:col-span-4">
                  <ServicesAnchorCard
                    title="Live stack"
                    actionHref={boardHref}
                    containers={scopedContainers}
                    latestDeploy={latestDeploy}
                  />
                  <FocusRailCard
                    spikes={scopedSpikes}
                    logsHref={logsHref}
                    mcpHref={mcpHref}
                    projectId={projectId}
                    mcpUrl={CONSOLE_CONFIG.mcpUrl}
                  />
                </div>
              </section>

              <section className="grid grid-cols-1 items-stretch gap-3 @2xl:grid-cols-2 @4xl:grid-cols-3">
                <ProportionalBreakdownCard
                  title={breakdownConfig.title}
                  subtitle={breakdownConfig.subtitle}
                  actionLabel={breakdownConfig.actionLabel}
                  actionHref={breakdownConfig.actionHref}
                  rows={breakdownConfig.rows}
                  emptyMessage={breakdownConfig.emptyMessage}
                />
                <ActivityHeatmapCard
                  title="Activity"
                  heatmap={summary.activityHeatmap}
                  rangeLabel={formatDateRangeLabel(dateSelection)}
                />
                <HatchedLatencyBarCard
                  title="Latency"
                  subtitle="p50 / p95 per day (ms)"
                  bars={summary.dailyLatency}
                />
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}
