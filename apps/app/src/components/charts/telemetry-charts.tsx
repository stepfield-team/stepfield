import type {
  ActiveSpike,
  AnalyticsSummary,
  CacheAnalytics,
  ComputeAnalytics,
  ContainerTelemetryRow,
  DatabaseAnalytics,
  EndpointMetricRow,
  HttpApiAnalytics,
  JobsAnalytics,
  RiskRadarItem,
  SyntheticAnalytics,
} from "@stepfield/contracts";
import { Badge, Button, Card, SegmentedTabs } from "@stepfield/ui";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Cpu,
  Database,
  Flame,
  Gauge,
  GitCommitHorizontal,
  Globe,
  HardDrive,
  Lock,
  Network,
  Server,
  ShieldAlert,
  TrendingUp,
  Workflow,
  Zap,
} from "lucide-react";
import { useId, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatCompactNumber } from "~/components/analytics-charts";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { StatusPill } from "~/components/ui";
import { WorkspaceLink } from "~/components/workspace-link";

const CHART_TOOLTIP_STYLE = {
  background: "var(--sf-popover)",
  border: "1px solid var(--sf-line-strong)",
  borderRadius: 10,
  color: "var(--foreground)",
  fontSize: 12,
  boxShadow: "0 14px 32px -12px rgba(0,0,0,0.52)",
};

export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return "—";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${Math.round(bytes)} B`;
}

export function formatBps(bps: number | null | undefined): string {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) return "—";
  if (bps >= 1024 ** 2) return `${(bps / 1024 ** 2).toFixed(1)} MB/s`;
  if (bps >= 1024) return `${(bps / 1024).toFixed(1)} KB/s`;
  return `${Math.round(bps)} B/s`;
}

function methodBadgeClass(method: string): string {
  switch (method.toUpperCase()) {
    case "GET":
      return "border-status-ok/30 bg-status-ok/10 text-status-ok";
    case "POST":
      return "border-accent/30 bg-accent/10 text-accent";
    case "PUT":
    case "PATCH":
      return "border-status-warn/30 bg-status-warn/10 text-status-warn";
    case "DELETE":
      return "border-status-alert/30 bg-status-alert/10 text-status-alert";
    default:
      return "border-sf-line bg-sf-inset text-muted-foreground";
  }
}

/**
 * Compact EvilCharts-inspired mini glowing sparkline for container CPU / RAM cards.
 */
export function MiniGlowSparkline({
  values,
  color = "var(--accent)",
  label,
}: {
  values: readonly number[];
  color?: string;
  label: string;
}) {
  const uid = useId().replace(/:/g, "");
  const data = useMemo(
    () => values.map((v, idx) => ({ idx, v })),
    [values],
  );

  if (data.length < 2) {
    return (
      <div
        aria-label={`${label} sparkline awaiting samples`}
        className="flex h-9 w-full items-center justify-center rounded-md border border-dashed border-sf-line bg-sf-inset/40 font-mono text-xs text-muted-foreground/70"
      >
        —
      </div>
    );
  }

  return (
    <div className="h-9 w-full" aria-label={label}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 3, right: 2, left: 2, bottom: 2 }}>
          <defs>
            <linearGradient id={`spark-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.34} />
              <stop offset="100%" stopColor={color} stopOpacity={0.02} />
            </linearGradient>
            <filter id={`spark-glow-${uid}`} x="-10%" y="-20%" width="120%" height="140%">
              <feGaussianBlur stdDeviation="1.6" result="b" />
              <feMerge>
                <feMergeNode in="b" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          <Area
            type="monotone"
            dataKey="v"
            stroke={color}
            strokeWidth={1.75}
            fill={`url(#spark-${uid})`}
            isAnimationActive={false}
            filter={`url(#spark-glow-${uid})`}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/**
 * Active Telemetry Spikes Banner — highlights CPU surges, Postgres stress, and slow routes
 * (e.g. GET /filter) alongside suspected deploy SHAs and direct route-log deep links.
 */
export function ActiveSpikesBanner({
  spikes,
  logsHref,
  projectId,
}: {
  spikes: ActiveSpike[];
  logsHref?: string;
  projectId?: string | null;
}) {
  if (spikes.length === 0) return null;

  return (
    <Card padding="compact" className="border-status-alert/35 bg-status-alert/6">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5">
        <div className="flex items-center gap-2">
          <TrendingUp className="size-4 text-status-alert" aria-hidden />
          <h3 className="text-[13px] font-medium text-foreground">
            Active telemetry spikes ({spikes.length})
          </h3>
        </div>
        <span className="font-mono text-xs text-muted-foreground">
          Auto-correlated with recent deploys
        </span>
      </div>

      <div className="grid gap-2 md:grid-cols-2">
        {spikes.slice(0, 6).map((sp) => {
          const isCrit = sp.severity === "critical";
          const routeLogsUrl =
            logsHref && sp.routePattern
              ? `${logsHref}?route=${encodeURIComponent(sp.routePattern)}${projectId ? `&projectId=${encodeURIComponent(projectId)}` : ""}`
              : null;

          return (
            <div
              key={sp.id}
              className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2.5 text-xs ${
                isCrit
                  ? "border-status-alert/35 bg-sf-panel"
                  : "border-status-warn/35 bg-sf-panel"
              }`}
            >
              <div className="flex min-w-0 items-start gap-2">
                <AlertTriangle
                  className={`mt-0.5 size-3.5 shrink-0 ${
                    isCrit ? "text-status-alert" : "text-status-warn"
                  }`}
                  aria-hidden
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-foreground">{sp.title}</span>
                    {sp.suspectedCommitSha ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-sf-line bg-sf-inset px-1.5 py-0.5 font-mono text-xs text-accent-ink">
                        <GitCommitHorizontal className="size-3" aria-hidden />
                        {sp.suspectedCommitSha}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-xs/relaxed text-muted-foreground">{sp.summary}</p>
                  {routeLogsUrl ? (
                    <WorkspaceLink
                      href={routeLogsUrl}
                      className="mt-1 inline-flex items-center gap-1 font-medium text-accent hover:text-accent-hover"
                    >
                      Inspect {sp.routePattern} logs
                      <ArrowUpRight className="size-3" aria-hidden />
                    </WorkspaceLink>
                  ) : null}
                </div>
              </div>

              <span
                className={`shrink-0 rounded-md border px-2 py-0.5 font-mono text-xs font-medium tabular-nums ${
                  isCrit
                    ? "border-status-alert/30 bg-status-alert/12 text-status-alert"
                    : "border-status-warn/30 bg-status-warn/12 text-status-warn"
                }`}
              >
                {sp.metricBadge}
              </span>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/**
 * EvilCharts-inspired hatched quota / resource saturation meter.
 */
export function QuotaRunwayBar({
  label,
  usedLabel,
  limitLabel,
  pct,
  projectedDays,
}: {
  label: string;
  usedLabel: string;
  limitLabel: string | null;
  pct: number | null;
  projectedDays?: number | null;
}) {
  const clamped = pct !== null ? Math.min(100, Math.max(0, pct)) : null;
  const tone =
    clamped === null
      ? "bg-foreground/45"
      : clamped >= 90
        ? "bg-status-alert"
        : clamped >= 75
          ? "bg-status-warn"
          : "bg-status-ok";

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-muted-foreground">{label}</span>
        <div className="flex items-center gap-2 font-mono tabular-nums">
          <span className="text-foreground">
            {usedLabel}
            {limitLabel ? <span className="text-muted-foreground"> / {limitLabel}</span> : null}
          </span>
          {projectedDays !== null && projectedDays !== undefined && projectedDays <= 25 ? (
            <span
              className={`rounded-md px-1.5 py-0.5 text-xs font-medium ${
                projectedDays <= 3
                  ? "bg-status-alert/15 text-status-alert"
                  : "bg-status-warn/15 text-status-warn"
              }`}
            >
              {projectedDays <= 0 ? "Exhausted" : `~${projectedDays}d left`}
            </span>
          ) : clamped !== null ? (
            <span className="text-muted-foreground">{Math.round(clamped)}%</span>
          ) : null}
        </div>
      </div>

      {clamped !== null ? (
        <div className="relative h-2 w-full overflow-hidden rounded-full bg-sf-inset ring-1 ring-inset ring-sf-line">
          <div
            className={`h-full rounded-full transition-[width] duration-300 ${tone}`}
            style={{
              width: `${Math.max(clamped > 0 ? 4 : 0, clamped)}%`,
              backgroundImage:
                "repeating-linear-gradient(-55deg, rgba(255,255,255,0.14) 0 4px, transparent 4px 8px)",
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * Container, Server & Datastore Fleet Telemetry Grid.
 * Shows live CPU %, RAM, Disk, Network I/O, DB connections, and EvilCharts glowing sparklines
 * for every container/compute/database/cache service across Coolify, Railway, Fly, Render, Vercel, Supabase, Neon & Upstash.
 */
export function ContainerFleetGrid({
  containers,
  title = "Container & server fleet stats",
}: {
  containers: ContainerTelemetryRow[];
  title?: string;
}) {
  const [filterKind, setFilterKind] = useState<"all" | "compute" | "data">("all");

  const filtered = useMemo(() => {
    if (filterKind === "all") return containers;
    if (filterKind === "data") {
      return containers.filter((c) => c.kind === "database" || c.kind === "cache");
    }
    return containers.filter((c) => c.kind !== "database" && c.kind !== "cache");
  }, [containers, filterKind]);

  if (containers.length === 0) return null;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Server className="size-4 text-accent" aria-hidden />
          <div>
            <h3 className="text-[14px] font-medium text-foreground">
              {title} ({containers.length})
            </h3>
            <p className="text-xs text-muted-foreground">
              Live CPU, RAM, disk, network, and connection pool telemetry normalized across all hosting &amp; datastore providers.
            </p>
          </div>
        </div>

        <div className="inline-flex rounded-lg border border-sf-line bg-sf-inset p-0.5">
          {(
            [
              { id: "all" as const, label: "All" },
              { id: "compute" as const, label: "Containers" },
              { id: "data" as const, label: "DB & Redis" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilterKind(t.id)}
              className={`h-6.5 cursor-pointer rounded-md px-2.5 text-xs font-medium transition-colors ${
                filterKind === t.id
                  ? "bg-sf-elevated text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {filtered.map((c) => {
          const hasSpike = c.activeSpikeCount > 0;
          const connPct =
            c.activeConnections !== null && c.maxConnections && c.maxConnections > 0
              ? Math.round((c.activeConnections / c.maxConnections) * 100)
              : null;

          return (
            <Card
              key={c.serviceId}
              padding="compact"
              className={`flex flex-col justify-between bg-sf-panel transition-colors ${
                hasSpike
                  ? "border-status-alert/45"
                  : "border-sf-line hover:border-sf-line-strong"
              }`}
            >
              <div>
                {/* Header */}
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-sf-line bg-sf-inset">
                      <BrandMark id={c.provider as BrandMarkId} className="size-3.5" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium text-foreground">
                        {c.serviceName}
                      </p>
                      <p className="truncate font-mono text-xs text-muted-foreground">
                        {c.provider} · {c.kind}
                        {c.region ? ` · ${c.region}` : ""}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {hasSpike ? (
                      <Badge variant="alert" size="sm">
                        {c.activeSpikeCount} spike{c.activeSpikeCount === 1 ? "" : "s"}
                      </Badge>
                    ) : null}
                    <StatusPill status={c.status} />
                  </div>
                </div>

                {c.statusReason && c.status !== "healthy" ? (
                  <p className="mt-2 truncate rounded-md border border-status-alert/25 bg-status-alert/8 px-2 py-1 text-xs text-status-alert">
                    {c.statusReason}
                  </p>
                ) : null}

                {/* Glowing CPU & Memory Sparklines */}
                <div className="mt-3 grid grid-cols-2 gap-2.5">
                  <div className="rounded-lg border border-sf-line bg-sf-inset/45 p-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-1 text-muted-foreground">
                        <Cpu className="size-3" aria-hidden />
                        CPU
                      </span>
                      <span
                        className={`font-mono font-medium tabular-nums ${
                          (c.cpuPct ?? 0) >= 85
                            ? "text-status-alert"
                            : (c.cpuPct ?? 0) >= 70
                              ? "text-status-warn"
                              : "text-foreground"
                        }`}
                      >
                        {c.cpuPct !== null ? `${c.cpuPct}%` : "—"}
                      </span>
                    </div>
                    <div className="mt-1.5">
                      <MiniGlowSparkline
                        values={c.cpuSparkline}
                        color={
                          (c.cpuPct ?? 0) >= 85 ? "var(--status-alert)" : "var(--accent)"
                        }
                        label={`${c.serviceName} CPU trend`}
                      />
                    </div>
                  </div>

                  <div className="rounded-lg border border-sf-line bg-sf-inset/45 p-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="inline-flex items-center gap-1 text-muted-foreground">
                        <HardDrive className="size-3" aria-hidden />
                        RAM
                      </span>
                      <span
                        className={`font-mono font-medium tabular-nums ${
                          (c.memoryPct ?? 0) >= 90
                            ? "text-status-alert"
                            : (c.memoryPct ?? 0) >= 75
                              ? "text-status-warn"
                              : "text-foreground"
                        }`}
                      >
                        {c.memoryPct !== null
                          ? `${c.memoryPct}%`
                          : c.memoryBytes !== null
                            ? formatBytes(c.memoryBytes)
                            : "—"}
                      </span>
                    </div>
                    <div className="mt-1.5">
                      <MiniGlowSparkline
                        values={c.memorySparkline}
                        color={
                          (c.memoryPct ?? 0) >= 90 ? "var(--status-alert)" : "var(--status-ok)"
                        }
                        label={`${c.serviceName} memory trend`}
                      />
                    </div>
                  </div>
                </div>

                {/* Hatched Headroom Bars for Disk / Memory Limit / Connections */}
                <div className="mt-2.5 space-y-2">
                  {c.memoryBytes !== null && c.memoryLimitBytes !== null ? (
                    <QuotaRunwayBar
                      label="Memory cap"
                      usedLabel={formatBytes(c.memoryBytes)}
                      limitLabel={formatBytes(c.memoryLimitBytes)}
                      pct={c.memoryPct}
                    />
                  ) : null}
                  {c.diskPct !== null ? (
                    <QuotaRunwayBar
                      label="Disk usage"
                      usedLabel={`${c.diskPct}%`}
                      limitLabel="100%"
                      pct={c.diskPct}
                    />
                  ) : null}
                  {c.activeConnections !== null ? (
                    <QuotaRunwayBar
                      label="Connections"
                      usedLabel={String(c.activeConnections)}
                      limitLabel={c.maxConnections ? String(c.maxConnections) : null}
                      pct={connPct}
                    />
                  ) : null}
                </div>
              </div>

              {/* Footer Telemetry Strip */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-sf-line pt-2 font-mono text-xs tabular-nums text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <Network className="size-3" aria-hidden />
                  {c.networkTxBps !== null
                    ? `TX ${formatBps(c.networkTxBps)}`
                    : c.peakCpuPct !== null
                      ? `Peak ${c.peakCpuPct}% CPU`
                      : "Polling active"}
                </span>
                {c.load1m !== null ? <span>Load {c.load1m}</span> : null}
              </div>
            </Card>
          );
        })}
      </div>
    </section>
  );
}

/**
 * Cross-Service Risk Radar Strip — surfaces real operational hazards & quota forecasts.
 */
export function RiskRadarStrip({
  items,
  title = "Production risk radar",
}: {
  items: RiskRadarItem[];
  title?: string;
}) {
  if (items.length === 0) return null;

  return (
    <Card padding="compact" className="border-sf-line bg-sf-panel">
      <div className="flex items-center justify-between gap-2 pb-2.5">
        <div className="flex items-center gap-2">
          <ShieldAlert className="size-4 text-accent" aria-hidden />
          <h3 className="text-[13px] font-medium text-foreground">{title}</h3>
        </div>
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {items.length} active signal{items.length === 1 ? "" : "s"}
        </span>
      </div>

      <div className="grid gap-2 md:grid-cols-2">
        {items.slice(0, 6).map((item) => {
          const isCrit = item.severity === "critical";
          return (
            <div
              key={item.id}
              className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2.5 text-xs ${
                isCrit
                  ? "border-status-alert/30 bg-status-alert/8"
                  : "border-status-warn/30 bg-status-warn/8"
              }`}
            >
              <div className="flex min-w-0 items-start gap-2">
                <AlertTriangle
                  className={`mt-0.5 size-3.5 shrink-0 ${
                    isCrit ? "text-status-alert" : "text-status-warn"
                  }`}
                  aria-hidden
                />
                <div className="min-w-0">
                  <p className="font-medium text-foreground">
                    {item.title}
                    {item.projectName ? (
                      <span className="ml-1.5 font-mono text-muted-foreground">
                        · {item.projectName}
                      </span>
                    ) : null}
                  </p>
                  <p className="mt-0.5 text-xs/relaxed text-muted-foreground">{item.detail}</p>
                </div>
              </div>
              {item.metricBadge ? (
                <span
                  className={`shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-xs font-medium tabular-nums ${
                    isCrit
                      ? "border-status-alert/30 bg-status-alert/15 text-status-alert"
                      : "border-status-warn/30 bg-status-warn/15 text-status-warn"
                  }`}
                >
                  {item.metricBadge}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/**
 * Primary EvilCharts-Styled HTTP & API Performance Chart:
 * glowing p95/p50/p99 latency curves, SVG hatched status bars, and vertical deploy overlays.
 */
export function DeployAnnotatedHttpChart({
  httpApi,
  title = "API requests, status codes & latency",
}: {
  httpApi: HttpApiAnalytics;
  title?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const [mode, setMode] = useState<"traffic" | "latency" | "errors">("traffic");

  const hasLatencySeries = useMemo(
    () => httpApi.series.some((pt) => pt.p50Ms !== null || pt.p95Ms !== null),
    [httpApi.series],
  );
  const deployBuckets = useMemo(
    () => httpApi.series.filter((pt) => pt.deployMarkers.length > 0),
    [httpApi.series],
  );

  return (
    <Card padding="default" className="border-sf-line bg-sf-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[14px] font-medium text-foreground">{title}</h3>
            {httpApi.sources.map((src) => (
              <Badge key={src} variant="neutral" size="sm">
                {src === "clickhouse_apm" ? "ClickHouse APM" : src === "log_apm" ? "Log APM" : src}
              </Badge>
            ))}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {httpApi.totalRequests > 0
              ? `${formatCompactNumber(httpApi.totalRequests)} requests · ${httpApi.errorRatePct ?? 0}% error rate${httpApi.p95Ms !== null ? ` · p95 ${formatMs(httpApi.p95Ms)}` : ""}${deployBuckets.length > 0 ? ` · ${deployBuckets.length} deploy markers` : ""}`
              : "Live HTTP volume, status codes, and latency collected automatically from connected hosts & ClickHouse."}
          </p>
        </div>

        <div
          role="tablist"
          aria-label="HTTP chart view"
          className="inline-flex rounded-lg border border-sf-line bg-sf-inset p-0.5"
        >
          {(
            [
              { id: "traffic" as const, label: "Requests" },
              { id: "latency" as const, label: "Latency" },
              { id: "errors" as const, label: "4xx / 5xx" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={mode === t.id}
              onClick={() => setMode(t.id)}
              className={`h-6.5 cursor-pointer rounded-md px-2.5 text-xs font-medium transition-colors ${
                mode === t.id
                  ? "bg-sf-elevated text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 h-64 w-full">
        {!httpApi.hasData || (mode === "latency" && !hasLatencySeries) ? (
          <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-sf-line bg-sf-inset/40 px-4 text-center">
            <p className="text-xs font-medium text-foreground">
              {mode === "latency"
                ? "Waiting for request duration samples"
                : "No HTTP request samples recorded in this window"}
            </p>
            <p className="mt-1 max-w-md text-xs/relaxed text-muted-foreground">
              Click Refresh or wait for the next scheduled telemetry poll to ingest HTTP access logs
              and edge metrics into ClickHouse &amp; VictoriaMetrics.
            </p>
          </div>
        ) : mode === "latency" ? (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={httpApi.series}>
              <defs>
                <linearGradient id={`p95Fill-${uid}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="var(--accent)" stopOpacity={0.01} />
                </linearGradient>
                <filter id={`glow-${uid}`} x="-10%" y="-15%" width="120%" height="130%">
                  <feGaussianBlur stdDeviation="2.6" result="blur" />
                  <feMerge>
                    <feMergeNode in="blur" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>
              <CartesianGrid stroke="var(--sf-line)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                stroke="var(--muted-foreground)"
                fontSize={12}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                stroke="var(--muted-foreground)"
                fontSize={12}
                tickLine={false}
                axisLine={false}
                width={46}
                tickFormatter={(v: number) => `${v}ms`}
              />
              <Tooltip
                contentStyle={CHART_TOOLTIP_STYLE}
                formatter={(val, name) => [
                  typeof val === "number" ? `${val} ms` : "—",
                  String(name),
                ]}
              />
              {deployBuckets.map((d) => (
                <ReferenceLine
                  key={d.bucket}
                  x={d.label}
                  stroke="var(--accent)"
                  strokeDasharray="2 3"
                  strokeOpacity={0.5}
                />
              ))}
              <Area
                type="monotone"
                dataKey="p95Ms"
                name="p95 latency"
                stroke="var(--accent)"
                fill={`url(#p95Fill-${uid})`}
                strokeWidth={2.25}
                connectNulls
                activeDot={{ r: 5, fill: "var(--accent)", stroke: "var(--sf-panel)", strokeWidth: 2 }}
                filter={`url(#glow-${uid})`}
              />
              <Line
                type="monotone"
                dataKey="p50Ms"
                name="p50 median"
                stroke="var(--status-ok)"
                strokeWidth={1.75}
                dot={false}
                activeDot={{ r: 4, fill: "var(--status-ok)", stroke: "var(--sf-panel)", strokeWidth: 2 }}
                connectNulls
              />
              <Line
                type="monotone"
                dataKey="p99Ms"
                name="p99 tail"
                stroke="var(--status-warn)"
                strokeWidth={1.45}
                strokeDasharray="4 4"
                dot={false}
                connectNulls
              />
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={httpApi.series} barCategoryGap="22%">
              <defs>
                <pattern
                  id={`hatch-ok-${uid}`}
                  width="6"
                  height="6"
                  patternUnits="userSpaceOnUse"
                  patternTransform="rotate(45)"
                >
                  <rect width="6" height="6" fill="var(--status-ok)" fillOpacity="0.82" />
                  <line x1="0" y1="0" x2="0" y2="6" stroke="rgba(255,255,255,0.18)" strokeWidth="2" />
                </pattern>
                <pattern
                  id={`hatch-err-${uid}`}
                  width="6"
                  height="6"
                  patternUnits="userSpaceOnUse"
                  patternTransform="rotate(45)"
                >
                  <rect width="6" height="6" fill="var(--status-alert)" fillOpacity="0.92" />
                  <line x1="0" y1="0" x2="0" y2="6" stroke="rgba(255,255,255,0.22)" strokeWidth="2" />
                </pattern>
              </defs>
              <CartesianGrid stroke="var(--sf-line)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                stroke="var(--muted-foreground)"
                fontSize={12}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                allowDecimals={false}
                stroke="var(--muted-foreground)"
                fontSize={12}
                tickLine={false}
                axisLine={false}
                width={38}
              />
              <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
              {deployBuckets.map((d) => (
                <ReferenceLine
                  key={d.bucket}
                  x={d.label}
                  stroke="var(--accent)"
                  strokeDasharray="2 3"
                  strokeOpacity={0.5}
                />
              ))}
              {mode === "traffic" ? (
                <Bar
                  dataKey="count2xx"
                  name="2xx / 3xx OK"
                  stackId="http"
                  fill={`url(#hatch-ok-${uid})`}
                  radius={[3, 3, 0, 0]}
                />
              ) : null}
              <Bar
                dataKey="count4xx"
                name="4xx Client"
                stackId="http"
                fill="var(--status-warn)"
                radius={[3, 3, 0, 0]}
              />
              <Bar
                dataKey="count5xx"
                name="5xx Server"
                stackId="http"
                fill={`url(#hatch-err-${uid})`}
                radius={[3, 3, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>

      {deployBuckets.length > 0 ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-sf-line pt-2.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-0.5 border-l border-dashed border-accent" aria-hidden />
            Deploy overlays:
          </span>
          {deployBuckets.slice(-4).map((b) => {
            const first = b.deployMarkers[0];
            return (
              <span
                key={b.bucket}
                className="rounded-md border border-sf-line bg-sf-inset px-1.5 py-0.5 font-mono text-xs text-foreground/85"
              >
                {b.label}
                {first?.sha ? ` · ${first.sha}` : ""}
              </span>
            );
          })}
        </div>
      ) : null}
    </Card>
  );
}

/**
 * Per-Endpoint Ranked Performance Table (ClickHouse APM + 24h Baseline Regression Delta)
 */
export function EndpointPerformanceTable({
  endpoints,
  onTraces,
  logsHref,
  projectId,
}: {
  endpoints: EndpointMetricRow[];
  onTraces?: (serviceId: string, route: string) => void;
  logsHref?: string;
  projectId?: string | null;
}) {
  const [sortBy, setSortBy] = useState<"errors" | "latency" | "volume">("latency");

  const sorted = useMemo(() => {
    const copy = [...endpoints];
    copy.sort((a, b) => {
      if (sortBy === "errors") {
        return (
          b.count5xx - a.count5xx ||
          b.errorRatePct - a.errorRatePct ||
          b.requestCount - a.requestCount
        );
      }
      if (sortBy === "volume") {
        return b.requestCount - a.requestCount;
      }
      return (b.p95Ms ?? -1) - (a.p95Ms ?? -1) || b.requestCount - a.requestCount;
    });
    return copy.slice(0, 12);
  }, [endpoints, sortBy]);

  const maxP95 = useMemo(() => Math.max(100, ...sorted.map((e) => e.p95Ms ?? 0)), [sorted]);

  return (
    <Card padding="none" className="overflow-hidden border-sf-line bg-sf-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sf-line px-4 py-3">
        <div className="flex items-center gap-2">
          <Flame className="size-4 text-accent" aria-hidden />
          <div>
            <h3 className="text-[13px] font-medium text-foreground">
              Endpoint performance ({endpoints.length})
            </h3>
            <p className="text-xs text-muted-foreground">
              ClickHouse route percentiles with 24h baseline regression deltas — click any route to inspect logs.
            </p>
          </div>
        </div>

        <SegmentedTabs
          ariaLabel="Sort endpoints"
          size="xs"
          value={sortBy}
          onValueChange={setSortBy}
          items={[
            { id: "latency", label: "Slowest" },
            { id: "errors", label: "Errors" },
            { id: "volume", label: "Volume" },
          ]}
        />
      </div>

      {sorted.length === 0 ? (
        <div className="px-4 py-8 text-center">
          <p className="text-xs font-medium text-foreground">No endpoint metrics indexed yet</p>
          <p className="mx-auto mt-1 max-w-md text-xs/relaxed text-muted-foreground">
            Stepfield automatically extracts route timings (like <span className="font-mono">/filter</span>)
            from Coolify, Vercel, Railway, Render, and Fly logs into ClickHouse with zero user code changes.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-170 table-fixed text-left text-xs">
            <colgroup>
              <col className="w-[35%]" />
              <col className="w-[17%]" />
              <col className="w-[10%]" />
              <col className="w-[9%]" />
              <col className="w-[15%]" />
              <col className="w-[14%]" />
            </colgroup>
            <thead>
              <tr className="border-b border-sf-line bg-sf-inset/45 text-muted-foreground">
                <th className="px-4 py-2 font-medium">Endpoint</th>
                <th className="px-3 py-2 font-medium">Service</th>
                <th className="px-3 py-2 text-left font-medium">Calls</th>
                <th className="px-3 py-2 text-left font-medium">Err %</th>
                <th className="py-2 pr-6 pl-3 text-left font-medium">vs 24h</th>
                <th className="px-4 py-2 text-right font-medium">p50 / p95</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sf-line">
              {sorted.map((ep) => {
                const latRatio = ep.p95Ms
                  ? Math.min(100, Math.round((ep.p95Ms / maxP95) * 100))
                  : 0;
                const latBarTone =
                  ep.isRegressed || (ep.p95Ms ?? 0) >= 800
                    ? "bg-status-alert"
                    : (ep.p95Ms ?? 0) >= 350
                      ? "bg-status-warn"
                      : "bg-accent";
                const routeLogsUrl = logsHref
                  ? `${logsHref}?route=${encodeURIComponent(ep.routePattern)}${projectId ? `&projectId=${encodeURIComponent(projectId)}` : ""}`
                  : null;

                return (
                  <tr
                    key={`${ep.serviceId}:${ep.method}:${ep.routePattern}`}
                    className={`transition-colors hover:bg-sf-hover/50 ${
                      ep.isRegressed ? "bg-status-alert/4" : ""
                    }`}
                  >
                    <td className="px-4 py-2.5">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={`inline-flex w-13 shrink-0 justify-center rounded-md border px-1.5 py-0.5 font-mono text-xs font-medium ${methodBadgeClass(ep.method)}`}
                        >
                          {ep.method}
                        </span>
                        {routeLogsUrl ? (
                          <WorkspaceLink
                            href={routeLogsUrl}
                            title={`Inspect ${ep.routePattern} logs`}
                            className="inline-flex min-w-0 flex-1 items-center gap-1 font-mono font-medium text-foreground hover:text-accent"
                          >
                            <span className="truncate">{ep.routePattern}</span>
                            <ArrowUpRight className="size-3 shrink-0 opacity-60" aria-hidden />
                          </WorkspaceLink>
                        ) : (
                          <span
                            title={ep.routePattern}
                            className="min-w-0 flex-1 truncate font-mono font-medium text-foreground"
                          >
                            {ep.routePattern}
                          </span>
                        )}
                        {onTraces && (
                          <Button size="xs" variant="ghost" aria-label={`Inspect traces for ${ep.routePattern}`}
                            onClick={() => onTraces(ep.serviceId, ep.routePattern)}>
                            Traces
                          </Button>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        title={ep.repoFilePath ? `${ep.serviceName} · ${ep.repoFilePath}` : ep.serviceName}
                        className="block truncate font-mono text-xs text-muted-foreground"
                      >
                        {ep.serviceName}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-left font-mono tabular-nums text-foreground">
                      {formatCompactNumber(ep.requestCount)}
                    </td>
                    <td className="px-3 py-2.5 text-left font-mono tabular-nums">
                      <span
                        className={
                          ep.count5xx > 0
                            ? "font-medium text-status-alert"
                            : ep.errorRatePct > 0
                              ? "text-status-warn"
                              : "text-muted-foreground"
                        }
                      >
                        {ep.errorRatePct}%
                      </span>
                    </td>
                    <td className="py-2.5 pr-6 pl-3 text-left font-mono tabular-nums">
                      {ep.p95DeltaPct !== null && ep.p95DeltaPct !== undefined ? (
                        <span
                          className={`rounded-md px-1.5 py-0.5 ${
                            ep.p95DeltaPct >= 150
                              ? "bg-status-alert/15 font-medium text-status-alert"
                              : ep.p95DeltaPct >= 50
                                ? "bg-status-warn/15 text-status-warn"
                                : "text-muted-foreground"
                          }`}
                        >
                          {ep.p95DeltaPct > 0 ? `+${ep.p95DeltaPct}%` : `${ep.p95DeltaPct}%`}
                        </span>
                      ) : (
                        <span className="text-muted-foreground/70">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="font-mono tabular-nums text-foreground">
                        <span className="text-muted-foreground">{formatMs(ep.p50Ms)}</span>
                        <span className="mx-1 text-muted-foreground/60">/</span>
                        <span className="font-medium">{formatMs(ep.p95Ms)}</span>
                      </div>
                      {ep.p95Ms !== null ? (
                        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-sf-inset">
                          <div
                            className={`h-full rounded-full ${latBarTone}`}
                            style={{ width: `${Math.max(6, latRatio)}%` }}
                          />
                        </div>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/**
 * EvilCharts Multi-Metric Container & Server Headroom Stage
 * (CPU %, Memory % / MB, Disk %, Network TX KB/s with deploy markers & spike highlight bands)
 */
export function ComputeTelemetryCard({ compute }: { compute: ComputeAnalytics }) {
  const uid = useId().replace(/:/g, "");
  const [view, setView] = useState<"cpu_mem" | "disk_net">("cpu_mem");

  const deployBuckets = useMemo(
    () => compute.series.filter((pt) => (pt.deployMarkers?.length ?? 0) > 0),
    [compute.series],
  );
  const spikePoints = useMemo(
    () => compute.series.filter((pt) => pt.hasSpike),
    [compute.series],
  );

  return (
    <Card padding="default" className="border-sf-line bg-sf-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <Cpu className="size-4 text-accent" aria-hidden />
          <div>
            <h3 className="text-[14px] font-medium text-foreground">
              Container CPU, memory &amp; host headroom
            </h3>
            <p className="text-xs text-muted-foreground">
              {compute.hasData
                ? [
                    compute.avgCpuPct !== null
                      ? `Avg CPU ${compute.avgCpuPct}% (peak ${compute.peakCpuPct}%)`
                      : null,
                    compute.avgMemoryPct !== null && compute.avgMemoryPct !== undefined
                      ? `Avg RAM ${compute.avgMemoryPct}%`
                      : compute.avgMemoryMb !== null
                        ? `Avg RAM ${compute.avgMemoryMb} MB`
                        : null,
                    compute.peakDiskPct !== null && compute.peakDiskPct !== undefined
                      ? `Peak Disk ${compute.peakDiskPct}%`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : "High-resolution CPU, RAM, disk, and network time-series streamed into VictoriaMetrics."}
            </p>
          </div>
        </div>

        <div className="inline-flex rounded-lg border border-sf-line bg-sf-inset p-0.5">
          {(
            [
              { id: "cpu_mem" as const, label: "CPU & RAM" },
              { id: "disk_net" as const, label: "Disk & Net" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setView(t.id)}
              className={`h-6.5 cursor-pointer rounded-md px-2.5 text-xs font-medium transition-colors ${
                view === t.id
                  ? "bg-sf-elevated text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 h-60 w-full">
        {!compute.hasData ? (
          <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-sf-line bg-sf-inset/40 px-4 text-center">
            <p className="text-xs font-medium text-foreground">
              Waiting for container metrics in VictoriaMetrics
            </p>
            <p className="mt-1 max-w-md text-xs/relaxed text-muted-foreground">
              Click Refresh to pull live CPU, memory, disk, and network samples from Coolify Sentinel,
              Railway, Fly.io Prometheus, Render, and Vercel Observability.
            </p>
          </div>
        ) : view === "cpu_mem" ? (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={compute.series}>
              <defs>
                <linearGradient id={`cpuGrad-${uid}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.32} />
                  <stop offset="95%" stopColor="var(--accent)" stopOpacity={0.01} />
                </linearGradient>
                <linearGradient id={`memGrad-${uid}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--status-ok)" stopOpacity={0.2} />
                  <stop offset="95%" stopColor="var(--status-ok)" stopOpacity={0.01} />
                </linearGradient>
                <filter id={`cpuGlow-${uid}`} x="-10%" y="-15%" width="120%" height="130%">
                  <feGaussianBlur stdDeviation="2.5" result="b" />
                  <feMerge>
                    <feMergeNode in="b" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>
              <CartesianGrid stroke="var(--sf-line)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                stroke="var(--muted-foreground)"
                fontSize={12}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                domain={[0, 100]}
                stroke="var(--muted-foreground)"
                fontSize={12}
                tickLine={false}
                axisLine={false}
                width={42}
                tickFormatter={(v: number) => `${v}%`}
              />
              <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
              <ReferenceLine
                y={85}
                stroke="var(--status-alert)"
                strokeDasharray="3 4"
                strokeOpacity={0.45}
              />
              {spikePoints.map((sp) => (
                <ReferenceArea
                  key={`sp-${sp.bucket}`}
                  x1={sp.label}
                  x2={sp.label}
                  fill="var(--status-alert)"
                  fillOpacity={0.14}
                />
              ))}
              {deployBuckets.map((d) => (
                <ReferenceLine
                  key={d.bucket}
                  x={d.label}
                  stroke="var(--accent)"
                  strokeDasharray="2 3"
                  strokeOpacity={0.45}
                />
              ))}
              <Area
                type="monotone"
                dataKey="cpuPct"
                name="CPU %"
                stroke="var(--accent)"
                fill={`url(#cpuGrad-${uid})`}
                strokeWidth={2.2}
                connectNulls
                activeDot={{ r: 5, fill: "var(--accent)", stroke: "var(--sf-panel)", strokeWidth: 2 }}
                filter={`url(#cpuGlow-${uid})`}
              />
              <Area
                type="monotone"
                dataKey="memoryPct"
                name="Memory %"
                stroke="var(--status-ok)"
                fill={`url(#memGrad-${uid})`}
                strokeWidth={1.85}
                connectNulls
                activeDot={{ r: 4, fill: "var(--status-ok)", stroke: "var(--sf-panel)", strokeWidth: 2 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={compute.series}>
              <defs>
                <linearGradient id={`diskGrad-${uid}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--status-warn)" stopOpacity={0.26} />
                  <stop offset="95%" stopColor="var(--status-warn)" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--sf-line)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                stroke="var(--muted-foreground)"
                fontSize={12}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                stroke="var(--muted-foreground)"
                fontSize={12}
                tickLine={false}
                axisLine={false}
                width={44}
              />
              <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
              <Area
                type="monotone"
                dataKey="diskPct"
                name="Disk %"
                stroke="var(--status-warn)"
                fill={`url(#diskGrad-${uid})`}
                strokeWidth={2}
                connectNulls
              />
              <Line
                type="monotone"
                dataKey="networkTxKbps"
                name="Network TX (KB/s)"
                stroke="var(--accent)"
                strokeWidth={1.85}
                dot={false}
                connectNulls
              />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>
    </Card>
  );
}

/**
 * Database Health, Postgres Deep Telemetry & Quota Runway Card
 */
export function DatabaseTelemetryCard({
  database,
}: {
  database: DatabaseAnalytics;
}) {
  const uid = useId().replace(/:/g, "");
  const hasSeries = database.series.some(
    (s) => s.computeSeconds > 0 || (s.activeConnections ?? 0) > 0 || (s.storageMb ?? 0) > 0,
  );
  const useConnectionsSeries = database.series.some((s) => (s.activeConnections ?? 0) > 0);

  return (
    <Card padding="default" className="border-sf-line bg-sf-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Database className="size-4 text-accent" aria-hidden />
          <div>
            <h3 className="text-[14px] font-medium text-foreground">
              Postgres health, pool pressure &amp; quota runway
            </h3>
            <p className="text-xs text-muted-foreground">
              DB CPU, RAM, active connections, buffer cache hit, deadlocks, sequential scans, and storage growth.
            </p>
          </div>
        </div>
        <span className="font-mono text-xs text-muted-foreground">
          {database.services.length} instance{database.services.length === 1 ? "" : "s"}
        </span>
      </div>

      <div className="mt-4 space-y-3">
        {database.services.map((db) => {
          const computePct =
            db.computeHoursUsed !== null && db.computeHoursLimit && db.computeHoursLimit > 0
              ? Math.round((db.computeHoursUsed / db.computeHoursLimit) * 100)
              : null;
          const storagePct =
            db.storageBytes !== null && db.storageLimitBytes && db.storageLimitBytes > 0
              ? Math.round((db.storageBytes / db.storageLimitBytes) * 100)
              : null;
          const connPct =
            db.activeConnections !== null && db.maxConnections && db.maxConnections > 0
              ? Math.round((db.activeConnections / db.maxConnections) * 100)
              : null;

          return (
            <div
              key={db.serviceId}
              className="rounded-xl border border-sf-line bg-sf-inset/50 p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <BrandMark id={db.provider as BrandMarkId} className="size-4 shrink-0" />
                  <span className="truncate text-[13px] font-medium text-foreground">
                    {db.serviceName}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">{db.provider}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {db.cacheHitRatioPct !== null ? (
                    <Badge
                      variant={db.cacheHitRatioPct < 88 ? "warn" : "neutral"}
                      size="sm"
                    >
                      Cache hit {db.cacheHitRatioPct}%
                    </Badge>
                  ) : null}
                  {typeof db.deadlocks === "number" && db.deadlocks > 0 ? (
                    <Badge variant="alert" size="sm">
                      {db.deadlocks} deadlocks
                    </Badge>
                  ) : null}
                  {typeof db.advisorsCount === "number" && db.advisorsCount > 0 ? (
                    <Badge variant="warn" size="sm">
                      {db.advisorsCount} perf lints
                    </Badge>
                  ) : null}
                  <StatusPill status={db.status} />
                </div>
              </div>

              {db.statusReason ? (
                <p className="mt-2 rounded-md border border-status-alert/25 bg-status-alert/8 px-2.5 py-1.5 text-xs text-status-alert">
                  {db.statusReason}
                </p>
              ) : null}

              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {typeof db.cpuPct === "number" ? (
                  <QuotaRunwayBar
                    label="DB CPU"
                    usedLabel={`${db.cpuPct}%`}
                    limitLabel="100%"
                    pct={db.cpuPct}
                  />
                ) : null}
                {typeof db.memoryPct === "number" ? (
                  <QuotaRunwayBar
                    label="DB Memory"
                    usedLabel={`${db.memoryPct}%`}
                    limitLabel="100%"
                    pct={db.memoryPct}
                  />
                ) : null}
                {db.activeConnections !== null ? (
                  <QuotaRunwayBar
                    label="Active connections"
                    usedLabel={String(db.activeConnections)}
                    limitLabel={db.maxConnections ? String(db.maxConnections) : null}
                    pct={connPct}
                  />
                ) : null}
                {db.computeHoursUsed !== null ? (
                  <QuotaRunwayBar
                    label="Compute hours"
                    usedLabel={`${db.computeHoursUsed}h`}
                    limitLabel={db.computeHoursLimit ? `${db.computeHoursLimit}h` : null}
                    pct={computePct}
                    projectedDays={db.projectedDaysToLimit}
                  />
                ) : null}
                {db.storageBytes !== null ? (
                  <QuotaRunwayBar
                    label="Storage"
                    usedLabel={formatBytes(db.storageBytes)}
                    limitLabel={db.storageLimitBytes ? formatBytes(db.storageLimitBytes) : null}
                    pct={storagePct}
                  />
                ) : null}
                {typeof db.txidExhaustionPct === "number" ? (
                  <QuotaRunwayBar
                    label="TXID wraparound"
                    usedLabel={`${db.txidExhaustionPct}%`}
                    limitLabel="100%"
                    pct={db.txidExhaustionPct}
                  />
                ) : null}
              </div>

              {(typeof db.seqScans === "number" || typeof db.replicationLagBytes === "number") ? (
                <div className="mt-2.5 flex flex-wrap items-center gap-3 border-t border-sf-line pt-2 font-mono text-xs tabular-nums text-muted-foreground">
                  {typeof db.seqScans === "number" ? (
                    <span>Seq scans: {formatCompactNumber(db.seqScans)}</span>
                  ) : null}
                  {typeof db.replicationLagBytes === "number" ? (
                    <span>Repl lag: {formatBytes(db.replicationLagBytes)}</span>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {hasSeries ? (
        <div className="mt-4 h-44 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={database.series}>
              <defs>
                <linearGradient id={`dbFill-${uid}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.28} />
                  <stop offset="95%" stopColor="var(--accent)" stopOpacity={0.01} />
                </linearGradient>
                <filter id={`dbGlow-${uid}`} x="-10%" y="-15%" width="120%" height="130%">
                  <feGaussianBlur stdDeviation="2.2" result="b" />
                  <feMerge>
                    <feMergeNode in="b" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>
              <CartesianGrid stroke="var(--sf-line)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                stroke="var(--muted-foreground)"
                fontSize={12}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                stroke="var(--muted-foreground)"
                fontSize={12}
                tickLine={false}
                axisLine={false}
                width={42}
              />
              <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
              <Area
                type="monotone"
                dataKey={useConnectionsSeries ? "activeConnections" : "computeSeconds"}
                name={useConnectionsSeries ? "Active connections" : "Compute sec"}
                stroke="var(--accent)"
                fill={`url(#dbFill-${uid})`}
                strokeWidth={2.1}
                connectNulls
                filter={`url(#dbGlow-${uid})`}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : null}
    </Card>
  );
}

/**
 * Cache / Redis Efficiency & Latency Card (Upstash, Render KV, Railway/Coolify Redis)
 */
export function CacheTelemetryCard({ cache }: { cache: CacheAnalytics }) {
  const uid = useId().replace(/:/g, "");
  const hasSeries = cache.series.some((s) => s.throughput > 0 || s.hitRatioPct !== null);

  return (
    <Card padding="default" className="border-sf-line bg-sf-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Zap className="size-4 text-accent" aria-hidden />
          <div>
            <h3 className="text-[14px] font-medium text-foreground">
              Cache efficiency &amp; Redis latency
            </h3>
            <p className="text-xs text-muted-foreground">
              Hit ratio, read/write throughput, p50/p99 latency, active connections, and memory caps.
            </p>
          </div>
        </div>
        <span className="font-mono text-xs text-muted-foreground">
          {cache.services.length} store{cache.services.length === 1 ? "" : "s"}
        </span>
      </div>

      <div className="mt-4 space-y-3">
        {cache.services.map((c) => {
          const memPct =
            c.memoryBytes !== null && c.maxMemoryBytes && c.maxMemoryBytes > 0
              ? Math.round((c.memoryBytes / c.maxMemoryBytes) * 100)
              : null;
          const budgetPct =
            c.monthlyBillingUsd !== null && c.monthlyBudgetUsd && c.monthlyBudgetUsd > 0
              ? Math.round((c.monthlyBillingUsd / c.monthlyBudgetUsd) * 100)
              : null;

          return (
            <div
              key={c.serviceId}
              className="rounded-xl border border-sf-line bg-sf-inset/50 p-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <BrandMark id={c.provider as BrandMarkId} className="size-4 shrink-0" />
                  <span className="truncate text-[13px] font-medium text-foreground">
                    {c.serviceName}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {typeof c.activeConnections === "number" ? (
                    <Badge variant="neutral" size="sm">
                      {c.activeConnections} conns
                    </Badge>
                  ) : null}
                  <StatusPill status={c.status} />
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <p className="text-xs text-muted-foreground">Hit ratio</p>
                  <p className="mt-0.5 font-mono text-sm font-medium tabular-nums text-foreground">
                    {c.hitRatioPct !== null ? `${c.hitRatioPct}%` : "—"}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Throughput</p>
                  <p className="mt-0.5 font-mono text-sm font-medium tabular-nums text-foreground">
                    {c.throughputOps !== null ? formatCompactNumber(c.throughputOps) : "—"}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Latency p50 / p99</p>
                  <p className="mt-0.5 font-mono text-sm font-medium tabular-nums text-foreground">
                    {c.latencyP50Ms !== null || c.latencyP99Ms !== null
                      ? `${formatMs(c.latencyP50Ms)} / ${formatMs(c.latencyP99Ms)}`
                      : "—"}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Memory</p>
                  <p className="mt-0.5 font-mono text-sm font-medium tabular-nums text-foreground">
                    {formatBytes(c.memoryBytes)}
                  </p>
                </div>
              </div>

              {(typeof c.readOps === "number" || typeof c.keysTotal === "number") ? (
                <div className="mt-2.5 flex flex-wrap items-center gap-3 border-t border-sf-line pt-2 font-mono text-xs tabular-nums text-muted-foreground">
                  {typeof c.readOps === "number" ? (
                    <span>Reads {formatCompactNumber(c.readOps)}</span>
                  ) : null}
                  {typeof c.writeOps === "number" ? (
                    <span>Writes {formatCompactNumber(c.writeOps)}</span>
                  ) : null}
                  {typeof c.keysTotal === "number" ? (
                    <span>Keys {formatCompactNumber(c.keysTotal)}</span>
                  ) : null}
                </div>
              ) : null}

              {(memPct !== null || budgetPct !== null) ? (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {memPct !== null ? (
                    <QuotaRunwayBar
                      label="Memory / storage cap"
                      usedLabel={formatBytes(c.memoryBytes)}
                      limitLabel={formatBytes(c.maxMemoryBytes)}
                      pct={memPct}
                    />
                  ) : null}
                  {budgetPct !== null ? (
                    <QuotaRunwayBar
                      label="Monthly budget"
                      usedLabel={`$${(c.monthlyBillingUsd ?? 0).toFixed(2)}`}
                      limitLabel={`$${(c.monthlyBudgetUsd ?? 0).toFixed(2)}`}
                      pct={budgetPct}
                    />
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {hasSeries ? (
        <div className="mt-4 h-44 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={cache.series}>
              <defs>
                <linearGradient id={`cacheFill-${uid}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--status-ok)" stopOpacity={0.26} />
                  <stop offset="95%" stopColor="var(--status-ok)" stopOpacity={0.01} />
                </linearGradient>
                <filter id={`cacheGlow-${uid}`} x="-10%" y="-15%" width="120%" height="130%">
                  <feGaussianBlur stdDeviation="2" result="b" />
                  <feMerge>
                    <feMergeNode in="b" />
                    <feMergeNode in="SourceGraphic" />
                  </feMerge>
                </filter>
              </defs>
              <CartesianGrid stroke="var(--sf-line)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                stroke="var(--muted-foreground)"
                fontSize={12}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                stroke="var(--muted-foreground)"
                fontSize={12}
                tickLine={false}
                axisLine={false}
                width={38}
              />
              <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
              <Area
                type="monotone"
                dataKey="throughput"
                name="Commands"
                stroke="var(--status-ok)"
                fill={`url(#cacheFill-${uid})`}
                strokeWidth={2}
                filter={`url(#cacheGlow-${uid})`}
              />
              <Line
                type="monotone"
                dataKey="latencyP99Ms"
                name="p99 latency (ms)"
                stroke="var(--accent)"
                strokeWidth={1.6}
                dot={false}
                connectNulls
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      ) : null}
    </Card>
  );
}

/**
 * Durable Background Jobs & Queue Reliability Card (Inngest / Trigger.dev)
 */
export function JobsTelemetryCard({ jobs }: { jobs: JobsAnalytics }) {
  const hasSeries = jobs.series.some((s) => s.completed + s.failed + s.retried > 0);

  return (
    <Card padding="default" className="border-sf-line bg-sf-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Workflow className="size-4 text-accent" aria-hidden />
          <div>
            <h3 className="text-[14px] font-medium text-foreground">
              Background jobs &amp; queue reliability
            </h3>
            <p className="text-xs text-muted-foreground">
              {jobs.totalRuns > 0
                ? `${formatCompactNumber(jobs.totalRuns)} runs · ${jobs.failureRatePct ?? 0}% failure rate${jobs.p95DurationMs !== null ? ` · p95 ${formatMs(jobs.p95DurationMs)}` : ""}`
                : "Durable function throughput, retries, and failure rates across Inngest & Trigger.dev."}
            </p>
          </div>
        </div>
      </div>

      {hasSeries ? (
        <div className="mt-4 h-44 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={jobs.series} barCategoryGap="24%">
              <CartesianGrid stroke="var(--sf-line)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                stroke="var(--muted-foreground)"
                fontSize={12}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                allowDecimals={false}
                stroke="var(--muted-foreground)"
                fontSize={12}
                tickLine={false}
                axisLine={false}
                width={32}
              />
              <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
              <Bar dataKey="completed" name="Completed" stackId="j" fill="var(--status-ok)" radius={[3, 3, 0, 0]} />
              <Bar dataKey="retried" name="Retrying" stackId="j" fill="var(--status-warn)" radius={[3, 3, 0, 0]} />
              <Bar dataKey="failed" name="Failed" stackId="j" fill="var(--status-alert)" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : null}

      {jobs.functions.length > 0 ? (
        <div className="mt-4 overflow-hidden rounded-xl border border-sf-line">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-sf-line bg-sf-inset/50 text-muted-foreground">
                <th className="px-3 py-2 font-medium">Function</th>
                <th className="px-3 py-2 text-right font-medium">Runs</th>
                <th className="px-3 py-2 text-right font-medium">Failed</th>
                <th className="px-3 py-2 text-right font-medium">p95</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sf-line">
              {jobs.functions.slice(0, 8).map((fn) => (
                <tr key={`${fn.provider}:${fn.name}`}>
                  <td className="max-w-52 truncate px-3 py-2 font-mono text-foreground">
                    {fn.name}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-foreground">
                    {fn.runs}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                    <span className={fn.failed > 0 ? "text-status-alert" : "text-muted-foreground"}>
                      {fn.failed} ({fn.failureRatePct}%)
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums text-muted-foreground">
                    {formatMs(fn.p95DurationMs)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Card>
  );
}

/**
 * 28-Day Service Reliability Heatmap & Live Read-Only Synthetic Edge Probes
 */
export function ReliabilityHeatmapCard({
  synthetic,
  dora,
}: {
  synthetic: SyntheticAnalytics;
  dora: AnalyticsSummary["dora"];
}) {
  return (
    <Card padding="default" className="border-sf-line bg-sf-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Gauge className="size-4 text-accent" aria-hidden />
          <div>
            <h3 className="text-[14px] font-medium text-foreground">
              Edge availability, SSL &amp; DORA reliability
            </h3>
            <p className="text-xs text-muted-foreground">
              28-day synthetic check cadence &amp; release engineering health (zero extra uptime tools needed).
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums">
          <span className="rounded-md border border-sf-line bg-sf-inset px-2 py-0.5 text-foreground">
            {dora.deployFrequencyPerDay}/day deploys
          </span>
          {dora.changeFailureRatePct !== null ? (
            <span className="rounded-md border border-sf-line bg-sf-inset px-2 py-0.5 text-muted-foreground">
              CFR {dora.changeFailureRatePct}%
            </span>
          ) : null}
          {dora.mttrMinutes !== null ? (
            <span className="rounded-md border border-sf-line bg-sf-inset px-2 py-0.5 text-muted-foreground">
              MTTR {dora.mttrMinutes}m
            </span>
          ) : null}
        </div>
      </div>

      {/* 28-Day Contribution-Style Uptime Heatmap */}
      <div className="mt-4">
        <div className="mb-1.5 flex items-center justify-between text-xs text-muted-foreground">
          <span>28 days ago</span>
          <span>
            {synthetic.availabilityPct !== null
              ? `${synthetic.availabilityPct}% synthetic availability`
              : "Live checks building history"}
          </span>
          <span>Today</span>
        </div>
        <div
          className="grid grid-cols-14 gap-1 sm:grid-cols-28"
          aria-label="28-day service reliability heatmap"
        >
          {synthetic.heatmap.map((cell) => {
            let tone = "bg-sf-inset border-sf-line";
            if (cell.incidents > 0 || (cell.uptimePct !== null && cell.uptimePct < 95)) {
              tone = "bg-status-alert/80 border-status-alert";
            } else if (cell.failures > 0 || (cell.uptimePct !== null && cell.uptimePct < 100)) {
              tone = "bg-status-warn/80 border-status-warn";
            } else if (cell.checks > 0) {
              tone = "bg-status-ok/75 border-status-ok/80";
            }
            return (
              <div
                key={cell.date}
                title={`${cell.label}: ${
                  cell.checks > 0
                    ? `${cell.uptimePct}% (${cell.checks - cell.failures}/${cell.checks} checks)`
                    : "No checks"
                }${cell.incidents > 0 ? ` · ${cell.incidents} incident${cell.incidents === 1 ? "" : "s"}` : ""}`}
                className={`h-6 rounded-sm border transition-transform hover:scale-110 ${tone}`}
              />
            );
          })}
        </div>
      </div>

      {/* Live Synthetic Probes Table */}
      {synthetic.probes.length > 0 ? (
        <div className="mt-4 divide-y divide-sf-line overflow-hidden rounded-xl border border-sf-line">
          {synthetic.probes.slice(0, 8).map((p) => (
            <div
              key={p.serviceId}
              className="flex flex-wrap items-center justify-between gap-2 bg-sf-inset/40 px-3 py-2 text-xs"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className={`size-2 shrink-0 rounded-full ${
                    p.ok ? "bg-status-ok" : "bg-status-alert"
                  }`}
                />
                <Globe className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="truncate font-medium text-foreground">{p.serviceName}</span>
                <span className="hidden truncate font-mono text-muted-foreground sm:inline">
                  {p.url.replace(/^https?:\/\//, "")}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-2.5 font-mono tabular-nums">
                <span className={p.ok ? "text-status-ok" : "text-status-alert"}>
                  {p.statusCode ? `HTTP ${p.statusCode}` : "Unreachable"}
                </span>
                <span className="text-foreground">{formatMs(p.ttfbMs)}</span>
                {p.sslDaysRemaining !== null ? (
                  <span
                    className={`inline-flex items-center gap-1 ${
                      p.sslDaysRemaining <= 14 ? "text-status-warn" : "text-muted-foreground"
                    }`}
                  >
                    <Lock className="size-3" aria-hidden />
                    {p.sslDaysRemaining}d
                  </span>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-3 text-xs text-muted-foreground">
          <Activity className="mr-1 inline size-3.5 text-muted-foreground" aria-hidden />
          Click Refresh to run live read-only TTFB &amp; TLS certificate checks on mapped public URLs.
        </p>
      )}
    </Card>
  );
}
