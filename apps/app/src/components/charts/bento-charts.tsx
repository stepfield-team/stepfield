import type {
  ActivityHeatmap,
  ActiveSpike,
  AnalyticsGranularity,
  ContainerTelemetryRow,
  DailyLatencyBar,
  ProviderTelemetryNotice,
} from "@stepfield/contracts";
import { Button, SegmentedTabs } from "@stepfield/ui";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Check,
  Copy,
  ExternalLink,
  ShieldAlert,
} from "lucide-react";
import { useId, useMemo, useState, type ReactNode } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { WorkspaceLink } from "~/components/workspace-link";

const BENTO_TOOLTIP_STYLE = {
  backgroundColor: "var(--sf-popover)",
  border: "1px solid var(--sf-line-strong)",
  borderRadius: "8px",
  fontSize: 12,
  color: "var(--foreground)",
  boxShadow: "0 10px 24px -8px rgba(0, 0, 0, 0.32)",
};

const BENTO_TOOLTIP_LABEL_STYLE = {
  color: "var(--foreground)",
  fontWeight: 600,
  marginBottom: 2,
};

const BENTO_TOOLTIP_ITEM_STYLE = {
  color: "var(--muted-foreground)",
};

const BENTO_AXIS_TICK = {
  fill: "var(--muted-foreground)",
  fontSize: 12,
};

const GRANULARITY_TAB_ITEMS: ReadonlyArray<{ id: AnalyticsGranularity; label: string }> = [
  { id: "hour", label: "Hourly" },
  { id: "day", label: "Daily" },
  { id: "week", label: "Weekly" },
];

export type DeltaTone = "positive" | "negative" | "neutral";

/**
 * Compact pure-SVG micro-sparkline for KPI tiles (60x20px, zero layout shift).
 */
function InlineSparkline({
  values,
  stroke = "var(--accent)",
}: {
  values: readonly number[];
  stroke?: string;
}) {
  const path = useMemo(() => {
    const clean = values.filter((v) => Number.isFinite(v));
    if (clean.length < 2) return null;
    const w = 60;
    const h = 20;
    const pad = 2;
    const min = Math.min(...clean);
    const max = Math.max(...clean);
    const span = max - min || 1;
    const pts = clean.map((v, i) => ({
      x: pad + (i / (clean.length - 1)) * (w - pad * 2),
      y: h - pad - ((v - min) / span) * (h - pad * 2),
    }));
    let d = `M ${pts[0]!.x.toFixed(1)} ${pts[0]!.y.toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1]!;
      const cur = pts[i]!;
      const cx = ((prev.x + cur.x) / 2).toFixed(1);
      d += ` Q ${prev.x.toFixed(1)} ${prev.y.toFixed(1)}, ${cx} ${((prev.y + cur.y) / 2).toFixed(1)}`;
    }
    const last = pts[pts.length - 1]!;
    d += ` T ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
    return d;
  }, [values]);

  if (!path) return null;

  return (
    <svg
      width={60}
      height={20}
      viewBox="0 0 60 20"
      fill="none"
      aria-hidden="true"
      className="shrink-0 overflow-visible"
    >
      <path
        d={path}
        stroke={stroke}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Compact Hero Accent KPI Tile (top-left of the 4-card strip).
 */
export function BentoKpiHeroCard({
  label,
  value,
  unit,
  badgeText,
  note,
  icon,
}: {
  label: string;
  value: string;
  unit?: string;
  badgeText?: string;
  note?: string;
  icon: ReactNode;
}) {
  return (
    <div className="relative flex h-full flex-col justify-between overflow-hidden rounded-xl bg-accent p-4 text-accent-foreground">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-8 -right-8 size-28 rounded-full bg-white/14 blur-2xl"
      />
      <div className="relative flex items-center gap-2">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-accent-foreground/14 text-accent-foreground">
          {icon}
        </span>
        <span className="truncate text-xs font-medium text-accent-foreground/90">{label}</span>
      </div>

      <div className="relative mt-3 flex items-baseline gap-1">
        <span className="text-[24px]/none font-semibold tracking-[-0.03em] tabular-nums">
          {value}
        </span>
        {unit ? (
          <span className="text-xs font-medium text-accent-foreground/80">{unit}</span>
        ) : null}
      </div>

      {badgeText || note ? (
        <div className="relative mt-2.5 flex items-center gap-2 text-xs">
          {badgeText ? (
            <span className="inline-flex shrink-0 items-center rounded-full bg-accent-foreground/15 px-2 py-0.5 font-medium tabular-nums text-accent-foreground">
              {badgeText}
            </span>
          ) : null}
          {note ? <span className="truncate text-accent-foreground/80">{note}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Compact Minimal Bento KPI Tile with inline sparkline and single delta line.
 */
export function BentoKpiCard({
  label,
  value,
  unit,
  deltaText,
  deltaTone = "neutral",
  note,
  icon,
  sparkline,
  sparklineColor = "var(--accent)",
}: {
  label: string;
  value: string;
  unit?: string;
  deltaText?: string;
  deltaTone?: DeltaTone;
  note?: string;
  icon: ReactNode;
  sparkline?: readonly number[];
  sparklineColor?: string;
}) {
  const pillClass =
    deltaTone === "positive"
      ? "bg-status-ok/12 text-status-ok"
      : deltaTone === "negative"
        ? "bg-status-alert/12 text-status-alert"
        : "bg-sf-chip text-muted-foreground";

  return (
    <div className="flex h-full flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-sf-inset text-muted-foreground">
            {icon}
          </span>
          <span className="truncate text-xs font-medium text-muted-foreground">{label}</span>
        </div>
        {sparkline && sparkline.length >= 2 ? (
          <InlineSparkline values={sparkline} stroke={sparklineColor} />
        ) : null}
      </div>

      <div className="mt-3 flex items-baseline gap-1">
        <span className="text-[24px]/none font-semibold tracking-[-0.03em] tabular-nums text-foreground">
          {value}
        </span>
        {unit ? <span className="text-xs font-normal text-muted-foreground">{unit}</span> : null}
      </div>

      {deltaText || note ? (
        <div className="mt-2.5 flex items-center gap-2 text-xs">
          {deltaText ? (
            <span
              className={`inline-flex shrink-0 items-center gap-0.5 rounded-full px-2 py-0.5 font-medium tabular-nums ${pillClass}`}
            >
              {deltaTone === "positive" ? (
                <ArrowUpRight className="size-3" aria-hidden />
              ) : deltaTone === "negative" ? (
                <ArrowDownRight className="size-3" aria-hidden />
              ) : null}
              {deltaText}
            </span>
          ) : null}
          {note ? <span className="truncate text-muted-foreground">{note}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

export interface TrendChartPoint {
  label: string;
  current: number;
  previous?: number | null;
}

/**
 * Primary Focal Area Chart Card (8-col middle left).
 * Uses `h-full flex-col` with `flex-1` chart body so top & bottom edges match the right rail exactly.
 */
export function PrimaryTrendCard({
  title,
  subtitle,
  headlineValue,
  headlineUnit,
  deltaText,
  deltaTone = "neutral",
  series,
  valueFormatter,
  granularity,
  onGranularityChange,
  emptyMessage,
}: {
  title: string;
  subtitle: string;
  headlineValue: string;
  headlineUnit?: string;
  deltaText?: string;
  deltaTone?: DeltaTone;
  series: readonly TrendChartPoint[];
  valueFormatter?: (v: number) => string;
  granularity: AnalyticsGranularity;
  onGranularityChange: (next: AnalyticsGranularity) => void;
  emptyMessage?: string;
}) {
  const uid = useId().replace(/:/g, "");
  const hasPrevious = series.some(
    (p) => typeof p.previous === "number" && Number.isFinite(p.previous) && p.previous > 0,
  );
  const hasAnySignal = series.some((p) => p.current > 0);

  const peakPoint = useMemo(() => {
    let best: TrendChartPoint | null = null;
    for (const pt of series) {
      if (!best || pt.current > best.current) best = pt;
    }
    return best && best.current > 0 ? best : null;
  }, [series]);

  const fmt = valueFormatter ?? ((v: number) => String(Math.round(v)));
  const pillClass =
    deltaTone === "positive"
      ? "bg-status-ok/12 text-status-ok"
      : deltaTone === "negative"
        ? "bg-status-alert/12 text-status-alert"
        : "bg-sf-chip text-muted-foreground";

  return (
    <div className="flex h-full flex-col rounded-xl border border-sf-line bg-sf-panel p-4">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="min-w-0">
          <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-foreground">
            {title}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="hidden items-center gap-2.5 text-xs text-muted-foreground sm:flex">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-1.5 rounded-full bg-accent" />
              Current
            </span>
            {hasPrevious ? (
              <span className="inline-flex items-center gap-1.5">
                <span className="size-1.5 rounded-full bg-muted-foreground/45" />
                Baseline
              </span>
            ) : null}
          </div>

          <SegmentedTabs
            ariaLabel="Chart period"
            size="xs"
            items={GRANULARITY_TAB_ITEMS}
            value={granularity}
            onValueChange={onGranularityChange}
          />
        </div>
      </div>

      {/* Compact headline stat row + peak pill */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-[22px]/none font-semibold tracking-[-0.03em] tabular-nums text-foreground">
            {headlineValue}
          </span>
          {deltaText ? (
            <span
              className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium tabular-nums ${pillClass}`}
            >
              {deltaText}
            </span>
          ) : null}
          {headlineUnit ? (
            <span className="text-xs text-muted-foreground">{headlineUnit}</span>
          ) : null}
        </div>

        {peakPoint ? (
          <div className="inline-flex items-center gap-1.5 rounded-md border border-sf-line bg-sf-inset px-2 py-0.5 text-xs">
            <span className="text-muted-foreground">{peakPoint.label} peak</span>
            <span className="font-mono font-semibold tabular-nums text-foreground">
              {fmt(peakPoint.current)}
            </span>
          </div>
        ) : null}
      </div>

      <div className="mt-3 min-h-48 w-full flex-1">
        {!hasAnySignal ? (
          <div className="flex h-full min-h-48 items-center justify-center rounded-lg border border-dashed border-sf-line bg-sf-inset/35 px-4 text-center text-xs text-muted-foreground">
            {emptyMessage ?? "No samples recorded in this window yet."}
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={[...series]} margin={{ top: 8, right: 6, left: -18, bottom: 0 }}>
              <defs>
                <linearGradient id={`sf-bento-area-${uid}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.24} />
                  <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="var(--sf-line)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                tick={BENTO_AXIS_TICK}
                tickLine={false}
                axisLine={false}
                minTickGap={24}
              />
              <YAxis
                tick={BENTO_AXIS_TICK}
                tickLine={false}
                axisLine={false}
                allowDecimals={false}
                width={40}
              />
              <RechartsTooltip
                contentStyle={BENTO_TOOLTIP_STYLE}
                labelStyle={BENTO_TOOLTIP_LABEL_STYLE}
                itemStyle={BENTO_TOOLTIP_ITEM_STYLE}
                formatter={(val, name) => [
                  fmt(Number(val ?? 0)),
                  name === "previous" ? "Baseline" : "Current",
                ]}
              />
              {peakPoint ? (
                <ReferenceLine
                  x={peakPoint.label}
                  stroke="var(--accent)"
                  strokeDasharray="3 3"
                  strokeOpacity={0.4}
                />
              ) : null}
              {hasPrevious ? (
                <Area
                  type="monotone"
                  dataKey="previous"
                  stroke="var(--muted-foreground)"
                  strokeWidth={1.4}
                  strokeDasharray="4 4"
                  strokeOpacity={0.42}
                  fill="none"
                  dot={false}
                  activeDot={false}
                  connectNulls
                />
              ) : null}
              <Area
                type="monotone"
                dataKey="current"
                stroke="var(--accent)"
                strokeWidth={1.9}
                fill={`url(#sf-bento-area-${uid})`}
                dot={false}
                activeDot={{
                  r: 4,
                  fill: "var(--accent)",
                  stroke: "var(--sf-panel)",
                  strokeWidth: 2,
                }}
              />
              {peakPoint ? (
                <ReferenceDot
                  x={peakPoint.label}
                  y={peakPoint.current}
                  r={3.5}
                  fill="var(--accent)"
                  stroke="var(--sf-panel)"
                  strokeWidth={1.75}
                />
              ) : null}
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}

/**
 * Compact High-Contrast Anchor Card in the right rail (zero nested inner cards).
 */
export function ServicesAnchorCard({
  title,
  actionLabel = "Infra Board",
  actionHref,
  containers,
  latestDeploy,
}: {
  title: string;
  actionLabel?: string;
  actionHref: string;
  containers: readonly ContainerTelemetryRow[];
  latestDeploy?: {
    sha: string | null;
    status: string;
    message: string | null;
    relativeTime: string;
  } | null;
}) {
  const visible = containers.slice(0, 4);

  return (
    <div className="flex flex-1 flex-col justify-between rounded-xl border border-sf-line-strong bg-sf-elevated p-4 text-foreground [html[data-theme=light]_&]:border-[#272725] [html[data-theme=light]_&]:bg-[#141413] [html[data-theme=light]_&]:text-[#f6f5f2]">
      <div>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold tracking-[-0.015em]">{title}</h3>
          <WorkspaceLink
            href={actionHref}
            className="text-xs font-medium text-muted-foreground transition-colors hover:text-foreground [html[data-theme=light]_&]:text-[#a4a29c] [html[data-theme=light]_&]:hover:text-[#f6f5f2]"
          >
            {actionLabel}
          </WorkspaceLink>
        </div>

        {visible.length === 0 ? (
          <p className="mt-3 text-xs text-muted-foreground [html[data-theme=light]_&]:text-[#a4a29c]">
            No services mapped for this layer yet.
          </p>
        ) : (
          <ul className="mt-2.5 divide-y divide-white/8">
            {visible.map((svc) => {
              const dotClass =
                svc.status === "down"
                  ? "bg-status-alert"
                  : svc.status === "degraded" || svc.activeSpikeCount > 0
                    ? "bg-status-warn"
                    : "bg-status-ok";
              const hasMetrics = svc.cpuPct !== null || svc.memoryPct !== null;
              return (
                <li
                  key={svc.serviceId}
                  className="flex items-center justify-between gap-2 py-2 first:pt-1 last:pb-1"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <BrandMark
                      id={svc.provider as BrandMarkId}
                      className="size-3.5 shrink-0 opacity-90"
                    />
                    <span className="truncate text-xs font-medium">{svc.serviceName}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 font-mono text-xs tabular-nums text-muted-foreground [html[data-theme=light]_&]:text-[#a4a29c]">
                    {hasMetrics ? (
                      <span>
                        {svc.cpuPct !== null ? `${svc.cpuPct}%` : "—"} ·{" "}
                        {svc.memoryPct !== null ? `${svc.memoryPct}%` : "—"}
                      </span>
                    ) : (
                      <span>{svc.provider}</span>
                    )}
                    <span className={`size-1.5 rounded-full ${dotClass}`} />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {latestDeploy ? (
        <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/10 pt-2.5 text-xs">
          <span className="truncate font-mono text-muted-foreground [html[data-theme=light]_&]:text-[#a4a29c]">
            {latestDeploy.sha ? `rev ${latestDeploy.sha.slice(0, 7)}` : latestDeploy.status}
          </span>
          <span className="shrink-0 font-mono tabular-nums text-muted-foreground [html[data-theme=light]_&]:text-[#a4a29c]">
            {latestDeploy.relativeTime}
          </span>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Compact Secondary Right-Rail Card: active spike callout or Remote MCP endpoint copy.
 */
export function FocusRailCard({
  spikes,
  onTraces,
  logsHref,
  mcpHref,
  projectId,
  mcpUrl = "https://api.stepfield.dev/mcp",
}: {
  spikes: readonly ActiveSpike[];
  onTraces?: (serviceId: string, route: string) => void;
  logsHref: string;
  mcpHref: string;
  projectId?: string | null;
  mcpUrl?: string;
}) {
  const [copied, setCopied] = useState(false);
  const topSpike = spikes[0] ?? null;

  if (topSpike) {
    const targetUrl = topSpike.routePattern
      ? `${logsHref}?route=${encodeURIComponent(topSpike.routePattern)}${projectId ? `&projectId=${encodeURIComponent(projectId)}` : ""}`
      : projectId
        ? `${logsHref}?projectId=${encodeURIComponent(projectId)}`
        : logsHref;

    return (
      <div className="rounded-xl border border-status-alert/35 bg-sf-panel p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
            <AlertTriangle className="size-3.5 text-status-alert" aria-hidden />
            Active spike
          </span>
          <span className="rounded-full bg-status-alert/12 px-2 py-0.5 font-mono text-xs font-medium text-status-alert">
            {topSpike.metricBadge}
          </span>
        </div>
        <p className="mt-1.5 truncate text-xs font-medium text-foreground">{topSpike.title}</p>
        <div className="mt-2 flex items-center justify-between gap-2 text-xs">
          <span className="truncate text-muted-foreground">
            {topSpike.suspectedCommitSha
              ? `commit ${topSpike.suspectedCommitSha.slice(0, 7)}`
              : topSpike.serviceName}
          </span>
          {topSpike.routePattern && onTraces && (
            <Button size="xs" variant="secondary" onClick={() => onTraces(topSpike.serviceId, topSpike.routePattern!)}>
              Traces
            </Button>
          )}
          <WorkspaceLink
            href={targetUrl}
            className="inline-flex shrink-0 items-center gap-1 font-medium text-accent-ink hover:underline"
          >
            Logs
            <ExternalLink className="size-3" aria-hidden />
          </WorkspaceLink>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-sf-line bg-sf-panel p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[13px] font-semibold tracking-[-0.015em] text-foreground">
          Connect an agent
        </h3>
        <WorkspaceLink
          href={mcpHref}
          className="text-xs font-medium text-accent-ink hover:underline"
        >
          Setup →
        </WorkspaceLink>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Read-only production context for Claude, Cursor, or Codex.
      </p>
      <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-sf-line bg-sf-inset px-2.5 py-1.5 font-mono text-xs text-foreground">
        <span className="truncate">{mcpUrl}</span>
        <button
          type="button"
          aria-label="Copy MCP endpoint"
          onClick={() => {
            void navigator.clipboard?.writeText(mcpUrl);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1800);
          }}
          className="flex size-5.5 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
        >
          {copied ? <Check className="size-3.5 text-status-ok" /> : <Copy className="size-3.5" />}
        </button>
      </div>
    </div>
  );
}

export interface BreakdownRow {
  id: string;
  label: string;
  secondary?: string;
  value: number;
  valueLabel: string;
  href?: string;
  mono?: boolean;
}

const SEGMENT_COLORS = [
  "var(--accent)",
  "color-mix(in srgb, var(--accent) 55%, var(--sf-panel))",
  "var(--foreground)",
  "var(--muted-foreground)",
  "var(--border)",
];

/**
 * Compact Proportional Horizontal Bar + Ranked List Card (Bottom-left).
 */
export function ProportionalBreakdownCard({
  title,
  subtitle,
  actionLabel,
  actionHref,
  rows,
  emptyMessage,
}: {
  title: string;
  subtitle: string;
  actionLabel?: string;
  actionHref?: string;
  rows: readonly BreakdownRow[];
  emptyMessage?: string;
}) {
  const top = rows.slice(0, 5);
  const total = top.reduce((sum, r) => sum + Math.max(0, r.value), 0);

  return (
    <div className="flex h-full flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-4">
      <div>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-[13px] font-semibold tracking-[-0.015em] text-foreground">
              {title}
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>
          </div>
          {actionLabel && actionHref ? (
            <WorkspaceLink
              href={actionHref}
              className="shrink-0 rounded-md border border-sf-line bg-sf-control px-2 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:border-sf-line-strong hover:text-foreground"
            >
              {actionLabel}
            </WorkspaceLink>
          ) : null}
        </div>

        {top.length === 0 ? (
          <div className="mt-3 flex h-36 items-center justify-center rounded-lg border border-dashed border-sf-line bg-sf-inset/35 px-3 text-center text-xs text-muted-foreground">
            {emptyMessage ?? "No activity in this window."}
          </div>
        ) : (
          <>
            <div className="mt-3 flex h-2 w-full gap-1 overflow-hidden">
              {top.map((row, idx) => {
                const pct =
                  total > 0 ? Math.max(5, (Math.max(0, row.value) / total) * 100) : 100 / top.length;
                return (
                  <div
                    key={row.id}
                    title={`${row.label}: ${row.valueLabel}`}
                    className="h-full rounded-full"
                    style={{
                      width: `${pct}%`,
                      backgroundColor: SEGMENT_COLORS[idx % SEGMENT_COLORS.length],
                    }}
                  />
                );
              })}
            </div>

            <div className="mt-3 divide-y divide-sf-line/70">
              {top.map((row, idx) => {
                const dotColor = SEGMENT_COLORS[idx % SEGMENT_COLORS.length];
                const inner = (
                  <div className="flex items-center justify-between gap-2 py-1.5 text-xs">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="size-1.5 shrink-0 rounded-full"
                        style={{ backgroundColor: dotColor }}
                      />
                      <span
                        className={`truncate font-medium text-foreground ${
                          row.mono ? "font-mono" : ""
                        }`}
                      >
                        {row.label}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-2.5">
                      {row.secondary ? (
                        <span className="tabular-nums text-muted-foreground">{row.secondary}</span>
                      ) : null}
                      <span className="min-w-9 text-right font-mono font-semibold tabular-nums text-foreground">
                        {row.valueLabel}
                      </span>
                    </div>
                  </div>
                );
                return row.href ? (
                  <WorkspaceLink
                    key={row.id}
                    href={row.href}
                    className="-mx-1 block rounded-md px-1 transition-colors hover:bg-sf-hover"
                  >
                    {inner}
                  </WorkspaceLink>
                ) : (
                  <div key={row.id}>{inner}</div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const HEATMAP_DAYS = ["M", "T", "W", "T", "F", "S", "S"] as const;
const HEATMAP_LEVEL_CLASSES: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: "bg-sf-inset",
  1: "bg-accent/20",
  2: "bg-accent/45",
  3: "bg-accent/70",
  4: "bg-accent",
};

/**
 * Compact 7x24 UTC Activity Heatmap Card (Bottom-middle).
 * Uses fixed 12px (`h-3`) cell rows so height aligns cleanly with adjacent Row 3 cards.
 */
export function ActivityHeatmapCard({
  title = "Activity",
  subtitle,
  heatmap,
  rangeLabel = "This week",
}: {
  title?: string;
  subtitle?: string;
  heatmap: ActivityHeatmap;
  rangeLabel?: string;
}) {
  const grid = useMemo(() => {
    const rows = Array.from({ length: 7 }, () =>
      Array<{ count: number; level: 0 | 1 | 2 | 3 | 4 }>(24).fill({ count: 0, level: 0 }),
    );
    for (const c of heatmap.cells) {
      if (c.day >= 0 && c.day < 7 && c.hour >= 0 && c.hour < 24) {
        rows[c.day]![c.hour] = { count: c.count, level: c.level };
      }
    }
    return rows;
  }, [heatmap.cells]);

  const effectiveSubtitle =
    subtitle ??
    (heatmap.source === "http"
      ? "Requests by hour · UTC"
      : heatmap.source === "probes"
        ? "Checks by hour · UTC"
        : "Deploys by hour · UTC");

  return (
    <div className="flex h-full flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-4">
      <div>
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-[13px] font-semibold tracking-[-0.015em] text-foreground">
              {title}
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">{effectiveSubtitle}</p>
          </div>
          <span className="shrink-0 rounded-md border border-sf-line bg-sf-control px-2 py-0.5 text-xs font-medium text-muted-foreground">
            {rangeLabel}
          </span>
        </div>

        <div className="mt-3 space-y-1">
          {grid.map((hours, dayIdx) => (
            <div key={dayIdx} className="flex items-center gap-1.5">
              <span className="w-3 shrink-0 text-xs text-muted-foreground">
                {HEATMAP_DAYS[dayIdx]}
              </span>
              <div className="grid flex-1 grid-cols-24 gap-0.5">
                {hours.map((cell, hourIdx) => (
                  <div
                    key={hourIdx}
                    title={`${HEATMAP_DAYS[dayIdx]} ${String(hourIdx).padStart(2, "0")}:00 UTC · ${cell.count}`}
                    className={`h-3 rounded-[2px] ${HEATMAP_LEVEL_CLASSES[cell.level]}`}
                  />
                ))}
              </div>
            </div>
          ))}

          <div className="flex items-center justify-between pt-1 pl-4.5 font-mono text-xs text-muted-foreground">
            <span>00h</span>
            <span>06h</span>
            <span>12h</span>
            <span>18h</span>
            <span>23h</span>
          </div>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex items-center gap-1">
          <span>Less</span>
          <div className="flex items-center gap-0.5">
            {([0, 1, 2, 3, 4] as const).map((lvl) => (
              <span
                key={lvl}
                className={`size-2 rounded-[2px] ${HEATMAP_LEVEL_CLASSES[lvl]}`}
              />
            ))}
          </div>
          <span>More</span>
        </div>
        <span className="truncate font-medium tabular-nums text-foreground">
          {heatmap.busiestLabel ? `Busiest: ${heatmap.busiestLabel}` : "No peak yet"}
        </span>
      </div>
    </div>
  );
}

/**
 * Compact Stacked Solid + Diagonally Hatched Latency Bar Card (Bottom-right).
 */
export function HatchedLatencyBarCard({
  title = "Latency",
  subtitle = "p50 / p95 per day (ms)",
  bars,
}: {
  title?: string;
  subtitle?: string;
  bars: readonly DailyLatencyBar[];
}) {
  const uid = useId().replace(/:/g, "");
  const chartData = useMemo(
    () =>
      bars.map((b) => {
        const p50 = b.p50Ms ?? 0;
        const p95 = b.p95Ms ?? p50;
        return {
          label: b.label,
          p50,
          tail: Math.max(0, p95 - p50),
          p95,
          isPeak: b.isPeak,
        };
      }),
    [bars],
  );

  const hasData = chartData.some((d) => d.p95 > 0 || d.p50 > 0);
  const peakRow = chartData.find((d) => d.isPeak && d.p95 > 0);

  return (
    <div className="flex h-full flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-[13px] font-semibold tracking-[-0.015em] text-foreground">
            {title}
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>
        </div>
        <div className="flex flex-col items-end gap-1 text-xs">
          {peakRow ? (
            <span className="font-medium tabular-nums text-foreground">
              Peak {peakRow.p95}ms {peakRow.label}
            </span>
          ) : null}
          <div className="flex items-center gap-2.5 text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <span className="size-1.5 rounded-xs bg-foreground" />
              p50
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="size-1.5 rounded-xs bg-accent" />
              p95
            </span>
          </div>
        </div>
      </div>

      <div className="mt-3 h-36 w-full">
        {!hasData ? (
          <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-sf-line bg-sf-inset/35 px-3 text-center text-xs text-muted-foreground">
            Waiting for latency samples.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 6, right: 0, left: 0, bottom: 0 }} barSize={18}>
              <defs>
                <pattern
                  id={`sf-hatch-p95-${uid}`}
                  width="6"
                  height="6"
                  patternUnits="userSpaceOnUse"
                  patternTransform="rotate(45)"
                >
                  <rect width="6" height="6" fill="var(--accent)" fillOpacity="0.16" />
                  <line x1="0" y1="0" x2="0" y2="6" stroke="var(--accent)" strokeWidth="2.2" />
                </pattern>
              </defs>
              <XAxis
                dataKey="label"
                tick={BENTO_AXIS_TICK}
                tickLine={false}
                axisLine={false}
              />
              <RechartsTooltip
                cursor={{ fill: "var(--sf-hover)" }}
                contentStyle={BENTO_TOOLTIP_STYLE}
                labelStyle={BENTO_TOOLTIP_LABEL_STYLE}
                itemStyle={BENTO_TOOLTIP_ITEM_STYLE}
                formatter={(_val, _name, item) => {
                  const row = item?.payload as { p50: number; p95: number } | undefined;
                  if (!row) return ["—", ""];
                  return [`p50 ${row.p50}ms · p95 ${row.p95}ms`, "Latency"];
                }}
              />
              <Bar dataKey="p50" stackId="lat" radius={[3, 3, 3, 3]}>
                {chartData.map((entry, idx) => (
                  <Cell
                    key={idx}
                    fill={entry.isPeak ? "var(--accent)" : "var(--foreground)"}
                    fillOpacity={entry.isPeak ? 0.92 : 0.85}
                  />
                ))}
              </Bar>
              <Bar dataKey="tail" stackId="lat" radius={[4, 4, 0, 0]}>
                {chartData.map((entry, idx) => (
                  <Cell
                    key={idx}
                    fill={entry.isPeak ? "var(--accent)" : `url(#sf-hatch-p95-${uid})`}
                    fillOpacity={entry.isPeak ? 0.65 : 1}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}

/**
 * Slim single-line provider notice bar (compact, non-intrusive).
 */
export function ProviderNoticeStrip({
  notices,
  connectionsHref,
}: {
  notices: readonly ProviderTelemetryNotice[];
  connectionsHref: string;
}) {
  if (notices.length === 0) return null;

  return (
    <div className="space-y-1.5">
      {notices.map((n) => {
        const shortMsg = /cloudflare access/i.test(n.message)
          ? `${n.displayName} is blocked by Cloudflare Access on /api/v1/* — add a Service Token or bypass rule.`
          : `${n.displayName}: ${n.message}`;
        return (
          <div
            key={`${n.provider}-${n.displayName}`}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-warn/30 bg-status-warn/8 px-3 py-2 text-xs"
          >
            <div className="flex min-w-0 items-center gap-2">
              <ShieldAlert className="size-3.5 shrink-0 text-status-warn" aria-hidden />
              <span className="truncate text-foreground/90">{shortMsg}</span>
            </div>
            <WorkspaceLink
              href={connectionsHref}
              className="shrink-0 font-medium text-accent-ink hover:underline"
            >
              Fix in Connections →
            </WorkspaceLink>
          </div>
        );
      })}
    </div>
  );
}
