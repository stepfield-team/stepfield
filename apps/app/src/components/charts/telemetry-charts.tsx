import type {
  AnalyticsSummary,
  CacheAnalytics,
  ComputeAnalytics,
  DatabaseAnalytics,
  EndpointMetricRow,
  HttpApiAnalytics,
  JobsAnalytics,
  RiskRadarItem,
  SyntheticAnalytics,
} from "@stepfield/contracts";
import { Badge, Card } from "@stepfield/ui";
import {
  Activity,
  AlertTriangle,
  Cpu,
  Database,
  Flame,
  Gauge,
  Globe,
  Lock,
  ShieldAlert,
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
  Line,
  ComposedChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatCompactNumber } from "~/components/analytics-charts";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { StatusPill } from "~/components/ui";

const CHART_TOOLTIP_STYLE = {
  background: "var(--sf-popover)",
  border: "1px solid var(--sf-line-strong)",
  borderRadius: 10,
  color: "var(--foreground)",
  fontSize: 12,
  boxShadow: "0 12px 28px -10px rgba(0,0,0,0.45)",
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
 * EvilCharts-inspired hatched quota / pool utilization bar with projected runway badge.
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
      : clamped >= 95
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
            <span className="text-muted-foreground">{clamped}%</span>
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
                "repeating-linear-gradient(-55deg, rgba(255,255,255,0.12) 0 4px, transparent 4px 8px)",
            }}
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * Cross-Service Risk Radar Strip — only surfaces real operational hazards & quota forecasts.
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
 * Primary HTTP & API Performance Chart with EvilCharts glowing latency strokes,
 * segmented status bars, and vertical Deployment Reference Markers.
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
                {src === "log_apm" ? "Log APM" : src}
              </Badge>
            ))}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {httpApi.totalRequests > 0
              ? `${formatCompactNumber(httpApi.totalRequests)} requests · ${httpApi.errorRatePct ?? 0}% error rate${httpApi.p95Ms !== null ? ` · p95 ${formatMs(httpApi.p95Ms)}` : ""}${deployBuckets.length > 0 ? ` · ${deployBuckets.length} deploy markers` : ""}`
              : "Live HTTP volume, status codes, and latency parsed from connected hosts & edge gateways."}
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
              Click Refresh to sync structured HTTP logs (Coolify, Vercel, Railway, Render) and
              Cloudflare edge analytics into your timeline.
            </p>
          </div>
        ) : mode === "latency" ? (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={httpApi.series}>
              <defs>
                <linearGradient id={`p95Fill-${uid}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.26} />
                  <stop offset="95%" stopColor="var(--accent)" stopOpacity={0.02} />
                </linearGradient>
                <filter id={`glow-${uid}`} x="-10%" y="-10%" width="120%" height="120%">
                  <feGaussianBlur stdDeviation="2.5" result="blur" />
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
                width={44}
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
                  strokeOpacity={0.45}
                />
              ))}
              <Area
                type="monotone"
                dataKey="p95Ms"
                name="p95 latency"
                stroke="var(--accent)"
                fill={`url(#p95Fill-${uid})`}
                strokeWidth={2.2}
                connectNulls
                filter={`url(#glow-${uid})`}
              />
              <Line
                type="monotone"
                dataKey="p50Ms"
                name="p50 median"
                stroke="var(--status-ok)"
                strokeWidth={1.75}
                dot={false}
                connectNulls
              />
              <Line
                type="monotone"
                dataKey="p99Ms"
                name="p99 tail"
                stroke="var(--status-warn)"
                strokeWidth={1.4}
                strokeDasharray="4 4"
                dot={false}
                connectNulls
              />
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={httpApi.series} barCategoryGap="22%">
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
                  strokeOpacity={0.45}
                />
              ))}
              {mode === "traffic" ? (
                <Bar
                  dataKey="count2xx"
                  name="2xx / 3xx OK"
                  stackId="http"
                  fill="var(--status-ok)"
                  fillOpacity={0.82}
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
                fill="var(--status-alert)"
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
 * Per-Endpoint Ranked Performance Table (Log-Derived APM & Provider HTTP Metrics)
 */
export function EndpointPerformanceTable({
  endpoints,
}: {
  endpoints: EndpointMetricRow[];
}) {
  const [sortBy, setSortBy] = useState<"errors" | "latency" | "volume">("latency");

  const sorted = useMemo(() => {
    const copy = [...endpoints];
    copy.sort((a, b) => {
      if (sortBy === "errors") {
        return b.count5xx - a.count5xx || b.errorRatePct - a.errorRatePct || b.requestCount - a.requestCount;
      }
      if (sortBy === "volume") {
        return b.requestCount - a.requestCount;
      }
      return (b.p95Ms ?? -1) - (a.p95Ms ?? -1) || b.requestCount - a.requestCount;
    });
    return copy.slice(0, 12);
  }, [endpoints, sortBy]);

  const maxP95 = useMemo(
    () => Math.max(100, ...sorted.map((e) => e.p95Ms ?? 0)),
    [sorted],
  );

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
              Normalized API routes parsed automatically from runtime logs &amp; edge traffic.
            </p>
          </div>
        </div>

        <div className="inline-flex rounded-lg border border-sf-line bg-sf-inset p-0.5">
          {(
            [
              { id: "latency" as const, label: "Slowest" },
              { id: "errors" as const, label: "Errors" },
              { id: "volume" as const, label: "Volume" },
            ] as const
          ).map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSortBy(s.id)}
              className={`h-6 cursor-pointer rounded-md px-2 text-xs font-medium transition-colors ${
                sortBy === s.id
                  ? "bg-sf-elevated text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {sorted.length === 0 ? (
        <div className="px-4 py-8 text-center">
          <p className="text-xs font-medium text-foreground">No endpoint metrics parsed yet</p>
          <p className="mx-auto mt-1 max-w-md text-xs/relaxed text-muted-foreground">
            Stepfield automatically parses structured JSON and standard HTTP access logs from
            Coolify, Vercel, Railway, and Render services—no APM agent install required.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-sf-line bg-sf-inset/45 text-muted-foreground">
                <th className="px-4 py-2 font-medium">Endpoint</th>
                <th className="px-3 py-2 text-right font-medium">Calls</th>
                <th className="px-3 py-2 text-right font-medium">Err %</th>
                <th className="px-4 py-2 text-right font-medium">p50 / p95</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sf-line">
              {sorted.map((ep) => {
                const latRatio = ep.p95Ms ? Math.min(100, Math.round((ep.p95Ms / maxP95) * 100)) : 0;
                const latBarTone =
                  (ep.p95Ms ?? 0) >= 800
                    ? "bg-status-alert"
                    : (ep.p95Ms ?? 0) >= 350
                      ? "bg-status-warn"
                      : "bg-accent";

                return (
                  <tr
                    key={`${ep.serviceId}:${ep.method}:${ep.routePattern}`}
                    className="transition-colors hover:bg-sf-hover/50"
                  >
                    <td className="max-w-72 px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex w-13 shrink-0 justify-center rounded-md border px-1.5 py-0.5 font-mono text-xs font-medium ${methodBadgeClass(ep.method)}`}
                        >
                          {ep.method}
                        </span>
                        <span
                          title={ep.routePattern}
                          className="truncate font-mono font-medium text-foreground"
                        >
                          {ep.routePattern}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate pl-15 font-mono text-xs text-muted-foreground">
                        {ep.serviceName}
                        {ep.repoFilePath ? ` · ${ep.repoFilePath}` : ""}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-foreground">
                      {formatCompactNumber(ep.requestCount)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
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
                    <td className="w-40 px-4 py-2.5 text-right">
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
 * Database Health, Quota Runway & Consumption Intelligence Module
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

  return (
    <Card padding="default" className="border-sf-line bg-sf-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Database className="size-4 text-accent" aria-hidden />
          <div>
            <h3 className="text-[14px] font-medium text-foreground">
              Database health &amp; quota runway
            </h3>
            <p className="text-xs text-muted-foreground">
              Compute CU burn, active connection pool pressure, storage growth, and limit forecasts.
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
                <div className="flex items-center gap-2">
                  {db.cacheHitRatioPct !== null ? (
                    <Badge variant="neutral" size="sm">
                      Cache hit {db.cacheHitRatioPct}%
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
                {db.activeConnections !== null ? (
                  <QuotaRunwayBar
                    label="Active connections"
                    usedLabel={String(db.activeConnections)}
                    limitLabel={db.maxConnections ? String(db.maxConnections) : null}
                    pct={connPct}
                  />
                ) : null}
                {db.transferBytes !== null ? (
                  <QuotaRunwayBar
                    label="Data transfer"
                    usedLabel={formatBytes(db.transferBytes)}
                    limitLabel={db.transferLimitBytes ? formatBytes(db.transferLimitBytes) : null}
                    pct={
                      db.transferLimitBytes && db.transferLimitBytes > 0
                        ? Math.round((db.transferBytes / db.transferLimitBytes) * 100)
                        : null
                    }
                  />
                ) : null}
              </div>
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
                  <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="var(--accent)" stopOpacity={0.02} />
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
                width={42}
              />
              <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
              <Area
                type="monotone"
                dataKey="computeSeconds"
                name="Compute sec"
                stroke="var(--accent)"
                fill={`url(#dbFill-${uid})`}
                strokeWidth={2}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      ) : null}
    </Card>
  );
}

/**
 * Cache / Redis Efficiency & Latency Card (Upstash, Render KV, Coolify Redis)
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
              Hit ratio, command throughput, tail latency, memory pressure, and budget caps.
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
                <StatusPill status={c.status} />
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

              {(memPct !== null || budgetPct !== null) ? (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {memPct !== null ? (
                    <QuotaRunwayBar
                      label="Storage cap"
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
            <AreaChart data={cache.series}>
              <defs>
                <linearGradient id={`cacheFill-${uid}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--status-ok)" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="var(--status-ok)" stopOpacity={0.02} />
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
              />
            </AreaChart>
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
 * Compute CPU & Memory Resource Headroom Card (Render / Railway / Fly)
 */
export function ComputeTelemetryCard({ compute }: { compute: ComputeAnalytics }) {
  if (!compute.hasData) return null;

  return (
    <Card padding="default" className="border-sf-line bg-sf-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Cpu className="size-4 text-accent" aria-hidden />
          <div>
            <h3 className="text-[14px] font-medium text-foreground">Compute headroom</h3>
            <p className="text-xs text-muted-foreground">
              {compute.avgCpuPct !== null ? `Avg CPU ${compute.avgCpuPct}% (peak ${compute.peakCpuPct}%)` : ""}
              {compute.avgMemoryMb !== null ? ` · Avg RAM ${compute.avgMemoryMb} MB (peak ${compute.peakMemoryMb} MB)` : ""}
            </p>
          </div>
        </div>
      </div>

      <div className="mt-4 h-44 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={compute.series}>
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
              width={40}
            />
            <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
            <Area
              type="monotone"
              dataKey="cpuPct"
              name="CPU %"
              stroke="var(--accent)"
              fill="var(--accent)"
              fillOpacity={0.14}
              strokeWidth={2}
              connectNulls
            />
            <Line
              type="monotone"
              dataKey="memoryMb"
              name="Memory (MB)"
              stroke="var(--status-ok)"
              strokeWidth={1.75}
              dot={false}
              connectNulls
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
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
