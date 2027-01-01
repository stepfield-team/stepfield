import type {
  AnalyticsGranularity,
  CacheAnalytics,
  DatabaseAnalytics,
  HttpApiAnalytics,
  JobsAnalytics,
  SyntheticAnalytics,
} from "@stepfield/contracts";
import { SegmentedTabs } from "@stepfield/ui";
import { Lock, ShieldCheck } from "lucide-react";
import { useId, useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatCompactNumber } from "~/components/analytics-charts";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { StatusPill } from "~/components/ui";
import { WorkspaceLink } from "~/components/workspace-link";

const CHART_TOOLTIP_STYLE = {
  backgroundColor: "var(--sf-popover)",
  border: "1px solid var(--sf-line-strong)",
  borderRadius: "8px",
  fontSize: 12,
  color: "var(--foreground)",
  boxShadow: "0 10px 24px -8px rgba(0, 0, 0, 0.32)",
};

const CHART_TOOLTIP_LABEL = {
  color: "var(--foreground)",
  fontWeight: 600,
  marginBottom: 2,
};

const CHART_TOOLTIP_ITEM = {
  color: "var(--muted-foreground)",
};

const AXIS_TICK = {
  fill: "var(--muted-foreground)",
  fontSize: 12,
};

const GRANULARITY_TABS: ReadonlyArray<{ id: AnalyticsGranularity; label: string }> = [
  { id: "hour", label: "Hourly" },
  { id: "day", label: "Daily" },
  { id: "week", label: "Weekly" },
];

function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return "—";
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
}

function formatDurationMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
}

function GaugeRow({
  label,
  valueLabel,
  pct,
  tone = "accent",
}: {
  label: string;
  valueLabel: string;
  pct: number | null;
  tone?: "accent" | "ok" | "warn" | "alert" | "neutral";
}) {
  const safePct = pct === null ? 0 : Math.min(100, Math.max(0, pct));
  const fillClass =
    tone === "alert"
      ? "bg-status-alert"
      : tone === "warn"
        ? "bg-status-warn"
        : tone === "ok"
          ? "bg-status-ok"
          : tone === "neutral"
            ? "bg-foreground/75"
            : "bg-accent";

  return (
    <div>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-mono font-medium tabular-nums text-foreground">{valueLabel}</span>
      </div>
      <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-sf-inset">
        <div
          className={`h-full rounded-full transition-[width] duration-300 ${fillClass}`}
          style={{ width: pct === null ? "0%" : `${Math.max(3, safePct)}%` }}
        />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  API Tab: Stacked 2xx / 4xx / 5xx Request & Error Distribution Chart       */
/* -------------------------------------------------------------------------- */

export function ApiTrafficStatusCard({
  httpApi,
  granularity,
  onGranularityChange,
  windowLabel,
}: {
  httpApi: HttpApiAnalytics;
  granularity: AnalyticsGranularity;
  onGranularityChange: (next: AnalyticsGranularity) => void;
  windowLabel: string;
}) {
  const hasTraffic = httpApi.series.some(
    (pt) => pt.count2xx > 0 || pt.count4xx > 0 || pt.count5xx > 0 || pt.requests > 0,
  );

  const data = useMemo(
    () =>
      httpApi.series.map((pt) => {
        const splitSum = pt.count2xx + pt.count4xx + pt.count5xx;
        return {
          label: pt.label,
          ok2xx: splitSum > 0 ? pt.count2xx : pt.requests,
          warn4xx: pt.count4xx,
          err5xx: pt.count5xx,
        };
      }),
    [httpApi.series],
  );

  return (
    <div className="flex h-full flex-col rounded-xl border border-sf-line bg-sf-panel p-4">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div>
          <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-foreground">
            HTTP status distribution
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            2xx healthy responses vs 4xx client and 5xx server errors
          </p>
        </div>

        <SegmentedTabs
          ariaLabel="API chart period"
          size="xs"
          items={GRANULARITY_TABS}
          value={granularity}
          onValueChange={onGranularityChange}
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-[22px]/none font-semibold tracking-[-0.03em] tabular-nums text-foreground">
            {formatCompactNumber(httpApi.totalRequests)}
          </span>
          <span className="text-muted-foreground">requests in {windowLabel}</span>
        </div>

        <div className="flex items-center gap-3 font-mono tabular-nums text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-xs bg-foreground/80" />
            2xx {formatCompactNumber(httpApi.count2xx)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-xs bg-status-warn" />
            4xx {formatCompactNumber(httpApi.count4xx)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-xs bg-status-alert" />
            5xx {formatCompactNumber(httpApi.count5xx)}
          </span>
        </div>
      </div>

      <div className="mt-3 min-h-48 w-full flex-1">
        {!hasTraffic ? (
          <div className="flex h-full min-h-48 items-center justify-center rounded-lg border border-dashed border-sf-line bg-sf-inset/35 px-4 text-center text-xs text-muted-foreground">
            No HTTP status samples yet. Runtime access logs and provider metrics populate this automatically.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 6, left: -18, bottom: 0 }} barSize={16}>
              <CartesianGrid stroke="var(--sf-line)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                tick={AXIS_TICK}
                tickLine={false}
                axisLine={false}
                minTickGap={20}
              />
              <YAxis
                tick={AXIS_TICK}
                tickLine={false}
                axisLine={false}
                allowDecimals={false}
                width={40}
              />
              <RechartsTooltip
                cursor={{ fill: "var(--sf-hover)" }}
                contentStyle={CHART_TOOLTIP_STYLE}
                labelStyle={CHART_TOOLTIP_LABEL}
                itemStyle={CHART_TOOLTIP_ITEM}
              />
              <Bar dataKey="ok2xx" name="2xx OK" stackId="http" fill="var(--foreground)" fillOpacity={0.8} radius={[2, 2, 0, 0]} />
              <Bar dataKey="warn4xx" name="4xx Client" stackId="http" fill="var(--status-warn)" radius={[0, 0, 0, 0]} />
              <Bar dataKey="err5xx" name="5xx Server" stackId="http" fill="var(--status-alert)" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Frontend Tab: 30-Day Uptime Availability Strip + Edge Cache & TLS Card    */
/* -------------------------------------------------------------------------- */

export function UptimeStripCard({ synthetic }: { synthetic: SyntheticAnalytics }) {
  const days = synthetic.heatmap.slice(-30);
  const totalChecks = days.reduce((s, d) => s + d.checks, 0);
  const totalFailures = days.reduce((s, d) => s + d.failures, 0);

  return (
    <div className="flex h-full flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-4">
      <div>
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-[13px] font-semibold tracking-[-0.015em] text-foreground">
              30-day availability
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Daily synthetic edge reachability checks
            </p>
          </div>
          <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
            {synthetic.availabilityPct !== null ? `${synthetic.availabilityPct}%` : "100%"}
          </span>
        </div>

        <div className="mt-4 flex items-end gap-1" role="list" aria-label="30-day availability">
          {days.length === 0 ? (
            <div className="flex h-14 w-full items-center justify-center rounded-lg border border-dashed border-sf-line bg-sf-inset/35 text-xs text-muted-foreground">
              Waiting for synthetic edge probes.
            </div>
          ) : (
            days.map((day) => {
              const barColor =
                day.checks === 0
                  ? "bg-sf-inset"
                  : (day.uptimePct ?? 100) < 95 || day.incidents > 0
                    ? "bg-status-alert"
                    : (day.uptimePct ?? 100) < 99.5
                      ? "bg-status-warn"
                      : "bg-status-ok";
              return (
                <div
                  key={day.date}
                  role="listitem"
                  title={`${day.label}: ${day.checks > 0 ? `${day.uptimePct ?? 100}% (${day.checks} checks, ${day.failures} failed)` : "No checks"}`}
                  className={`h-11 flex-1 rounded-[3px] transition-opacity hover:opacity-80 ${barColor}`}
                />
              );
            })
          )}
        </div>

        <div className="mt-2 flex items-center justify-between font-mono text-xs text-muted-foreground">
          <span>{days[0]?.label ?? "30d ago"}</span>
          <span>Today</span>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-sf-line pt-2.5 text-xs text-muted-foreground">
        <span className="font-mono tabular-nums">
          {formatCompactNumber(totalChecks)} checks · {totalFailures} failed
        </span>
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center gap-1">
            <span className="size-2 rounded-xs bg-status-ok" />
            Up
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="size-2 rounded-xs bg-status-alert" />
            Down
          </span>
        </div>
      </div>
    </div>
  );
}

export function EdgeCacheSslCard({
  cacheHitRatioPct,
  synthetic,
}: {
  cacheHitRatioPct: number | null;
  synthetic: SyntheticAnalytics;
}) {
  const probes = synthetic.probes.slice(0, 4);

  return (
    <div className="rounded-xl border border-sf-line bg-sf-panel p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[13px] font-semibold tracking-[-0.015em] text-foreground">
          Edge cache &amp; TLS
        </h3>
        <ShieldCheck className="size-3.5 text-status-ok" aria-hidden />
      </div>

      <div className="mt-3 space-y-3">
        <GaugeRow
          label="Edge cache hit"
          valueLabel={cacheHitRatioPct !== null ? `${cacheHitRatioPct}%` : "No edge cache header"}
          pct={cacheHitRatioPct}
          tone={cacheHitRatioPct !== null && cacheHitRatioPct < 60 ? "warn" : "ok"}
        />

        {probes.length > 0 ? (
          <div className="divide-y divide-sf-line/70 border-t border-sf-line pt-2">
            {probes.map((p) => (
              <div
                key={p.serviceId}
                className="flex items-center justify-between gap-2 py-1.5 text-xs"
              >
                <span className="inline-flex min-w-0 items-center gap-1.5 truncate text-foreground">
                  <Lock className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="truncate">{p.serviceName}</span>
                </span>
                <div className="flex shrink-0 items-center gap-2 font-mono tabular-nums">
                  {p.statusCode !== null ? (
                    <span
                      className={
                        p.ok ? "text-status-ok" : "font-medium text-status-alert"
                      }
                    >
                      {p.statusCode}
                    </span>
                  ) : null}
                  {p.sslDaysRemaining !== null ? (
                    <span
                      className={
                        p.sslDaysRemaining <= 14
                          ? "font-medium text-status-alert"
                          : "text-muted-foreground"
                      }
                    >
                      {p.sslDaysRemaining}d TLS
                    </span>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            TLS expiry tracks automatically on HTTPS frontend domains.
          </p>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Database Tab: Saturation Gauges + Database Instances Ledger               */
/* -------------------------------------------------------------------------- */

export function DatabaseCapacityCard({ database }: { database: DatabaseAnalytics }) {
  const dbs = database.services;
  const hottest = [...dbs].sort((a, b) => (b.quotaPct ?? -1) - (a.quotaPct ?? -1))[0];
  const activeConns = dbs.reduce((s, d) => s + (d.activeConnections ?? 0), 0);
  const maxConns = dbs.reduce((s, d) => s + (d.maxConnections ?? 0), 0);
  const poolPct = maxConns > 0 ? Math.round((activeConns / maxConns) * 100) : null;
  const cacheHits = dbs.map((d) => d.cacheHitRatioPct).filter((v): v is number => v !== null);
  const avgCacheHit =
    cacheHits.length > 0
      ? Number((cacheHits.reduce((a, b) => a + b, 0) / cacheHits.length).toFixed(1))
      : null;
  const cpuVals = dbs.map((d) => d.cpuPct).filter((v): v is number => typeof v === "number");
  const peakCpu = cpuVals.length > 0 ? Math.max(...cpuVals) : null;
  const txidVals = dbs
    .map((d) => d.txidExhaustionPct)
    .filter((v): v is number => typeof v === "number");
  const peakTxid = txidVals.length > 0 ? Math.max(...txidVals) : null;

  return (
    <div className="flex h-full flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-4">
      <div>
        <h3 className="text-[13px] font-semibold tracking-[-0.015em] text-foreground">
          Capacity &amp; saturation
        </h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Storage quota, connection pool, buffer cache, and host headroom
        </p>

        <div className="mt-4 space-y-3.5">
          <GaugeRow
            label="Storage quota"
            valueLabel={
              hottest?.quotaPct !== null && hottest?.quotaPct !== undefined
                ? `${hottest.quotaPct}%${hottest.storageBytes !== null ? ` (${formatBytes(hottest.storageBytes)})` : ""}`
                : hottest?.storageBytes !== null && hottest?.storageBytes !== undefined
                  ? formatBytes(hottest.storageBytes)
                  : "Awaiting telemetry"
            }
            pct={hottest?.quotaPct ?? null}
            tone={
              (hottest?.quotaPct ?? 0) >= 90
                ? "alert"
                : (hottest?.quotaPct ?? 0) >= 75
                  ? "warn"
                  : "accent"
            }
          />

          <GaugeRow
            label="Connection pool"
            valueLabel={
              maxConns > 0
                ? `${activeConns} / ${maxConns} (${poolPct}%)`
                : activeConns > 0
                  ? `${activeConns} active`
                  : "Awaiting pool stats"
            }
            pct={poolPct}
            tone={(poolPct ?? 0) >= 85 ? "alert" : (poolPct ?? 0) >= 70 ? "warn" : "neutral"}
          />

          <GaugeRow
            label="Buffer cache hit"
            valueLabel={avgCacheHit !== null ? `${avgCacheHit}%` : "Awaiting stats"}
            pct={avgCacheHit}
            tone={avgCacheHit !== null && avgCacheHit < 90 ? "warn" : "ok"}
          />

          <GaugeRow
            label={peakTxid !== null ? "TXID wraparound" : "Database CPU"}
            valueLabel={
              peakTxid !== null
                ? `${peakTxid}%`
                : peakCpu !== null
                  ? `${peakCpu}%`
                  : "Awaiting host stats"
            }
            pct={peakTxid ?? peakCpu}
            tone={(peakTxid ?? peakCpu ?? 0) >= 80 ? "alert" : "accent"}
          />
        </div>
      </div>

      {hottest?.projectedDaysToLimit !== null && hottest?.projectedDaysToLimit !== undefined ? (
        <div className="mt-4 flex items-center justify-between border-t border-sf-line pt-2.5 text-xs">
          <span className="text-muted-foreground">Projected runway</span>
          <span className="font-mono font-medium tabular-nums text-foreground">
            ~{hottest.projectedDaysToLimit} days
          </span>
        </div>
      ) : null}
    </div>
  );
}

export function DatabaseInstancesTable({
  database,
  boardHref,
}: {
  database: DatabaseAnalytics;
  boardHref: string;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
      <div className="flex items-center justify-between gap-2 border-b border-sf-line px-4 py-3">
        <div>
          <h3 className="text-[13px] font-semibold tracking-[-0.015em] text-foreground">
            Database instances ({database.services.length})
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Per-instance pool, storage, cache hit, and lock health
          </p>
        </div>
        <WorkspaceLink
          href={boardHref}
          className="text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          Infra Board →
        </WorkspaceLink>
      </div>

      {database.services.length === 0 ? (
        <p className="px-4 py-6 text-center text-xs text-muted-foreground">
          No database services mapped to this project yet.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-sf-line bg-sf-inset/50 text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">Instance</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 text-right font-medium">Storage</th>
                <th className="px-4 py-2 text-right font-medium">Connections</th>
                <th className="px-4 py-2 text-right font-medium">Cache hit</th>
                <th className="px-4 py-2 text-right font-medium">Deadlocks</th>
                <th className="px-4 py-2 text-right font-medium">Seq scans</th>
                <th className="px-4 py-2 text-right font-medium">Advisors</th>
                <th className="px-4 py-2 text-right font-medium">CPU / RAM</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sf-line">
              {database.services.map((db) => (
                <tr key={db.serviceId} className="hover:bg-sf-hover">
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <BrandMark id={db.provider as BrandMarkId} className="size-3.5 shrink-0" />
                      <span className="font-medium text-foreground">{db.serviceName}</span>
                      <span className="font-mono text-muted-foreground">{db.provider}</span>
                    </div>
                  </td>
                  <td className="px-4 py-2.5">
                    <StatusPill status={db.status} />
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-foreground">
                    {db.storageBytes !== null
                      ? `${formatBytes(db.storageBytes)}${db.quotaPct !== null ? ` (${db.quotaPct}%)` : ""}`
                      : "—"}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-foreground">
                    {db.activeConnections !== null
                      ? `${db.activeConnections}${db.maxConnections ? ` / ${db.maxConnections}` : ""}`
                      : "—"}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-foreground">
                    {db.cacheHitRatioPct !== null ? `${db.cacheHitRatioPct}%` : "—"}
                  </td>
                  <td
                    className={`px-4 py-2.5 text-right font-mono tabular-nums ${
                      (db.deadlocks ?? 0) > 0 ? "font-semibold text-status-alert" : "text-muted-foreground"
                    }`}
                  >
                    {db.deadlocks !== null && db.deadlocks !== undefined ? db.deadlocks : "—"}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                    {db.seqScans !== null && db.seqScans !== undefined
                      ? formatCompactNumber(db.seqScans)
                      : "—"}
                  </td>
                  <td
                    className={`px-4 py-2.5 text-right font-mono tabular-nums ${
                      (db.advisorsCount ?? 0) > 0 ? "text-status-warn" : "text-muted-foreground"
                    }`}
                  >
                    {db.advisorsCount !== null && db.advisorsCount !== undefined
                      ? db.advisorsCount
                      : "—"}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                    {db.cpuPct !== null && db.cpuPct !== undefined
                      ? `${db.cpuPct}%${db.memoryPct !== null && db.memoryPct !== undefined ? ` · ${db.memoryPct}%` : ""}`
                      : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Cache Tab: Hits vs Misses Stacked Chart + Read/Write & Memory Pressure    */
/* -------------------------------------------------------------------------- */

export function CacheHitMissCard({
  cache,
  granularity,
  onGranularityChange,
  windowLabel,
}: {
  cache: CacheAnalytics;
  granularity: AnalyticsGranularity;
  onGranularityChange: (next: AnalyticsGranularity) => void;
  windowLabel: string;
}) {
  const uid = useId().replace(/:/g, "");
  const hasSeries = cache.series.some((p) => p.hits > 0 || p.misses > 0 || p.throughput > 0);
  const totalHits = cache.series.reduce((s, p) => s + p.hits, 0);
  const totalMisses = cache.series.reduce((s, p) => s + p.misses, 0);
  const totalOps = cache.series.reduce((s, p) => s + p.throughput, 0);

  const data = useMemo(
    () =>
      cache.series.map((p) => ({
        label: p.label,
        hits: p.hits > 0 || p.misses > 0 ? p.hits : p.throughput,
        misses: p.misses,
      })),
    [cache.series],
  );

  return (
    <div className="flex h-full flex-col rounded-xl border border-sf-line bg-sf-panel p-4">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div>
          <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-foreground">
            Cache hits vs misses
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Command efficiency and miss volume over time
          </p>
        </div>

        <SegmentedTabs
          ariaLabel="Cache chart period"
          size="xs"
          items={GRANULARITY_TABS}
          value={granularity}
          onValueChange={onGranularityChange}
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-baseline gap-2">
          <span className="text-[22px]/none font-semibold tracking-[-0.03em] tabular-nums text-foreground">
            {formatCompactNumber(totalOps || totalHits + totalMisses)}
          </span>
          <span className="text-muted-foreground">commands in {windowLabel}</span>
        </div>
        <div className="flex items-center gap-3 font-mono tabular-nums text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-xs bg-foreground/85" />
            Hits {formatCompactNumber(totalHits)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-xs bg-accent" />
            Misses {formatCompactNumber(totalMisses)}
          </span>
        </div>
      </div>

      <div className="mt-3 min-h-48 w-full flex-1">
        {!hasSeries ? (
          <div className="flex h-full min-h-48 items-center justify-center rounded-lg border border-dashed border-sf-line bg-sf-inset/35 px-4 text-center text-xs text-muted-foreground">
            No Redis command metrics recorded yet. Connect Upstash or enable Coolify Sentinel.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 6, left: -18, bottom: 0 }} barSize={16}>
              <defs>
                <pattern
                  id={`sf-cache-miss-${uid}`}
                  width="6"
                  height="6"
                  patternUnits="userSpaceOnUse"
                  patternTransform="rotate(45)"
                >
                  <rect width="6" height="6" fill="var(--accent)" fillOpacity="0.18" />
                  <line x1="0" y1="0" x2="0" y2="6" stroke="var(--accent)" strokeWidth="2.2" />
                </pattern>
              </defs>
              <CartesianGrid stroke="var(--sf-line)" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} minTickGap={20} />
              <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} allowDecimals={false} width={40} />
              <RechartsTooltip
                cursor={{ fill: "var(--sf-hover)" }}
                contentStyle={CHART_TOOLTIP_STYLE}
                labelStyle={CHART_TOOLTIP_LABEL}
                itemStyle={CHART_TOOLTIP_ITEM}
              />
              <Bar dataKey="hits" name="Hits" stackId="c" fill="var(--foreground)" fillOpacity={0.84} radius={[2, 2, 0, 0]} />
              <Bar dataKey="misses" name="Misses" stackId="c" fill={`url(#sf-cache-miss-${uid})`} radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}

export function CacheResourcesCard({ cache }: { cache: CacheAnalytics }) {
  const primary = cache.services[0];
  const reads = primary?.readOps ?? primary?.dailyReadCommands ?? null;
  const writes = primary?.writeOps ?? primary?.dailyWriteCommands ?? null;
  const rwTotal = (reads ?? 0) + (writes ?? 0);
  const readPct = rwTotal > 0 && reads !== null ? Math.round((reads / rwTotal) * 100) : null;
  const memPct =
    primary?.memoryBytes !== null &&
    primary?.memoryBytes !== undefined &&
    primary?.maxMemoryBytes &&
    primary.maxMemoryBytes > 0
      ? Math.round((primary.memoryBytes / primary.maxMemoryBytes) * 100)
      : null;

  return (
    <div className="flex h-full flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-4">
      <div>
        <h3 className="text-[13px] font-semibold tracking-[-0.015em] text-foreground">
          Memory, latency &amp; limits
        </h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {primary ? `${primary.serviceName} (${primary.provider})` : "Cache instance health"}
        </p>

        <div className="mt-4 space-y-3.5">
          <GaugeRow
            label="Memory saturation"
            valueLabel={
              primary?.memoryBytes !== null && primary?.memoryBytes !== undefined
                ? `${formatBytes(primary.memoryBytes)}${primary.maxMemoryBytes ? ` / ${formatBytes(primary.maxMemoryBytes)}` : ""}`
                : "Awaiting telemetry"
            }
            pct={memPct}
            tone={(memPct ?? 0) >= 85 ? "alert" : (memPct ?? 0) >= 70 ? "warn" : "accent"}
          />

          <GaugeRow
            label="Read / write ratio"
            valueLabel={
              readPct !== null
                ? `${readPct}% reads · ${100 - readPct}% writes`
                : "Awaiting command split"
            }
            pct={readPct}
            tone="ok"
          />

          <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 border-t border-sf-line pt-3 text-xs">
            <div>
              <span className="text-muted-foreground">Clients (TCP / REST)</span>
              <p className="mt-0.5 font-mono text-[13px] font-semibold tabular-nums text-foreground">
                {primary?.activeConnections !== null && primary?.activeConnections !== undefined
                  ? primary.activeConnections
                  : "—"}
                {primary?.restConnections !== null && primary?.restConnections !== undefined
                  ? ` / ${primary.restConnections}`
                  : ""}
              </p>
            </div>
            <div>
              <span className="text-muted-foreground">Total keys</span>
              <p className="mt-0.5 font-mono text-[13px] font-semibold tabular-nums text-foreground">
                {primary?.keysTotal !== null && primary?.keysTotal !== undefined
                  ? formatCompactNumber(primary.keysTotal)
                  : "—"}
              </p>
            </div>
            <div>
              <span className="text-muted-foreground">Read / write p99</span>
              <p className="mt-0.5 font-mono text-[13px] font-semibold tabular-nums text-foreground">
                {primary?.readLatencyP99Ms != null || primary?.writeLatencyP99Ms != null
                  ? `${primary?.readLatencyP99Ms != null ? `${primary.readLatencyP99Ms}ms` : "—"} / ${primary?.writeLatencyP99Ms != null ? `${primary.writeLatencyP99Ms}ms` : "—"}`
                  : "—"}
              </p>
            </div>
            <div>
              <span className="text-muted-foreground">Bandwidth (day / mo)</span>
              <p className="mt-0.5 font-mono text-[13px] font-semibold tabular-nums text-foreground">
                {primary?.dailyBandwidthBytes != null || primary?.monthlyBandwidthBytes != null
                  ? `${formatBytes(primary?.dailyBandwidthBytes)} / ${formatBytes(primary?.monthlyBandwidthBytes)}`
                  : "—"}
              </p>
            </div>
          </div>

          {primary &&
          (primary.maxCommandsPerSec != null ||
            primary.replicas != null ||
            primary.tlsEnabled != null ||
            primary.evictionEnabled != null) ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-sf-line pt-2.5 font-mono text-xs text-muted-foreground">
              {primary.maxCommandsPerSec != null ? (
                <span>Max {formatCompactNumber(primary.maxCommandsPerSec)} cmd/s</span>
              ) : null}
              {primary.resourceSize ? <span>Tier {primary.resourceSize}</span> : null}
              {primary.replicas != null ? <span>{primary.replicas} replicas</span> : null}
              {primary.tlsEnabled != null ? <span>TLS {primary.tlsEnabled ? "on" : "off"}</span> : null}
              {primary.evictionEnabled != null ? (
                <span>Eviction {primary.evictionEnabled ? "on" : "off"}</span>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function CacheCommandsCard({ cache }: { cache: CacheAnalytics }) {
  const primary = cache.services[0];
  const topCommands = primary?.topCommands ?? [];
  const slowCommands = primary?.slowCommands ?? [];
  const luaScripts = primary?.luaScripts ?? [];
  const maxCmdCount = topCommands[0]?.count ?? 1;

  return (
    <div className="grid grid-cols-1 gap-3 @3xl:grid-cols-12">
      {/* Top Redis commands breakdown */}
      <div className="rounded-xl border border-sf-line bg-sf-panel p-4 @3xl:col-span-7">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h3 className="text-[13px] font-semibold tracking-[-0.015em] text-foreground">
              Top Redis commands
            </h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Command mix from read-only provider stats (key names are omitted by Upstash&apos;s zero-data-read API)
            </p>
          </div>
          {primary?.dailyCommands != null ? (
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              {formatCompactNumber(primary.dailyCommands)} today
            </span>
          ) : null}
        </div>

        {topCommands.length === 0 ? (
          <div className="mt-3 rounded-lg border border-dashed border-sf-line bg-sf-inset/35 px-4 py-6 text-center text-xs text-muted-foreground">
            No per-command breakdown reported yet. Refresh telemetry after Redis traffic runs.
          </div>
        ) : (
          <div className="mt-3.5 space-y-2.5">
            {topCommands.slice(0, 8).map((item) => {
              const pct = Math.max(4, Math.round((item.count / Math.max(1, maxCmdCount)) * 100));
              return (
                <div key={item.command} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 font-mono text-xs">
                    <span className="font-medium text-foreground">{item.command}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {formatCompactNumber(item.count)}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-sf-inset">
                    <div
                      className="h-full rounded-full bg-foreground/75"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Slow commands & Lua scripts */}
      <div className="flex flex-col gap-3 @3xl:col-span-5">
        <div className="flex-1 rounded-xl border border-sf-line bg-sf-panel p-4">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-[13px] font-semibold tracking-[-0.015em] text-foreground">
              Slow commands
            </h3>
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              {slowCommands.length}
            </span>
          </div>
          {slowCommands.length === 0 ? (
            <p className="mt-3 text-xs text-muted-foreground">
              No slow commands recorded today. (Available on Upstash Pro and Production Pack plans.)
            </p>
          ) : (
            <div className="mt-3 divide-y divide-sf-line/70 text-xs">
              {slowCommands.slice(0, 6).map((sc) => (
                <div
                  key={sc.command}
                  className="flex items-center justify-between gap-2 py-1.5 font-mono"
                >
                  <span className="font-medium text-foreground">{sc.command}</span>
                  <span className="tabular-nums text-muted-foreground">
                    {sc.count}× · max {sc.maxMs}ms
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {luaScripts.length > 0 ? (
          <div className="rounded-xl border border-sf-line bg-sf-panel p-4">
            <h3 className="text-[13px] font-semibold tracking-[-0.015em] text-foreground">
              Lua scripts ({luaScripts.length})
            </h3>
            <div className="mt-2.5 divide-y divide-sf-line/70 text-xs">
              {luaScripts.slice(0, 4).map((sc) => (
                <div
                  key={sc.name}
                  className="flex items-center justify-between gap-2 py-1.5 font-mono"
                >
                  <span className="truncate text-foreground">{sc.name}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {sc.count}× · {sc.avgDurationMs}ms
                    {sc.failures > 0 ? (
                      <span className="ml-1.5 text-status-alert">{sc.failures} err</span>
                    ) : null}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Jobs Tab: Completed / Retried / Failed Stacked Bars + Functions Table     */
/* -------------------------------------------------------------------------- */

export function JobsOutcomeCard({
  jobs,
  granularity,
  onGranularityChange,
  windowLabel,
}: {
  jobs: JobsAnalytics;
  granularity: AnalyticsGranularity;
  onGranularityChange: (next: AnalyticsGranularity) => void;
  windowLabel: string;
}) {
  const hasRuns = jobs.series.some((p) => p.completed > 0 || p.failed > 0 || p.retried > 0);

  return (
    <div className="flex h-full flex-col rounded-xl border border-sf-line bg-sf-panel p-4">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div>
          <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-foreground">
            Execution outcomes
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Completed, retried, and failed background job runs
          </p>
        </div>

        <SegmentedTabs
          ariaLabel="Jobs chart period"
          size="xs"
          items={GRANULARITY_TABS}
          value={granularity}
          onValueChange={onGranularityChange}
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-baseline gap-2">
          <span className="text-[22px]/none font-semibold tracking-[-0.03em] tabular-nums text-foreground">
            {formatCompactNumber(jobs.totalRuns)}
          </span>
          <span className="text-muted-foreground">runs in {windowLabel}</span>
        </div>
        <div className="flex items-center gap-3 font-mono tabular-nums text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-xs bg-foreground/80" />
            Completed
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-xs bg-status-warn" />
            Retried {jobs.retriedRuns}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-xs bg-status-alert" />
            Failed {jobs.failedRuns}
          </span>
        </div>
      </div>

      <div className="mt-3 min-h-48 w-full flex-1">
        {!hasRuns ? (
          <div className="flex h-full min-h-48 items-center justify-center rounded-lg border border-dashed border-sf-line bg-sf-inset/35 px-4 text-center text-xs text-muted-foreground">
            No durable job executions recorded in this window.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={jobs.series} margin={{ top: 8, right: 6, left: -18, bottom: 0 }} barSize={16}>
              <CartesianGrid stroke="var(--sf-line)" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={false} minTickGap={20} />
              <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} allowDecimals={false} width={40} />
              <RechartsTooltip
                cursor={{ fill: "var(--sf-hover)" }}
                contentStyle={CHART_TOOLTIP_STYLE}
                labelStyle={CHART_TOOLTIP_LABEL}
                itemStyle={CHART_TOOLTIP_ITEM}
              />
              <Bar dataKey="completed" name="Completed" stackId="j" fill="var(--foreground)" fillOpacity={0.8} radius={[2, 2, 0, 0]} />
              <Bar dataKey="retried" name="Retried" stackId="j" fill="var(--status-warn)" />
              <Bar dataKey="failed" name="Failed" stackId="j" fill="var(--status-alert)" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
}

export function JobsUsageCard({ jobs }: { jobs: JobsAnalytics }) {
  const usage = jobs.accountUsage;
  if (!usage) return null;
  const pct =
    usage.monthlyLimit && usage.monthlyLimit > 0
      ? Math.round((usage.monthlyExecutions / usage.monthlyLimit) * 100)
      : null;

  return (
    <div className="rounded-xl border border-sf-line bg-sf-panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[13px] font-semibold tracking-[-0.015em] text-foreground">
            Monthly execution quota
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Current UTC billing month usage across Inngest Cloud
          </p>
        </div>
        {usage.seatsUsed != null ? (
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {usage.seatsUsed}
            {usage.seatLimit != null ? ` / ${usage.seatLimit}` : ""} seats
          </span>
        ) : null}
      </div>
      <div className="mt-3">
        <GaugeRow
          label="Executions"
          valueLabel={
            usage.monthlyLimit && usage.monthlyLimit > 0
              ? `${formatCompactNumber(usage.monthlyExecutions)} / ${formatCompactNumber(usage.monthlyLimit)} (${pct}%)`
              : formatCompactNumber(usage.monthlyExecutions)
          }
          pct={pct}
          tone={(pct ?? 0) >= 90 ? "alert" : (pct ?? 0) >= 75 ? "warn" : "accent"}
        />
      </div>
    </div>
  );
}

export function JobsFunctionsTable({ jobs }: { jobs: JobsAnalytics }) {
  if (jobs.functions.length === 0) return null;

  return (
    <div className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
      <div className="flex items-center justify-between gap-2 border-b border-sf-line px-4 py-3">
        <div>
          <h3 className="text-[13px] font-semibold tracking-[-0.015em] text-foreground">
            Registered functions ({jobs.functions.length})
          </h3>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Includes active and paused functions even with zero recent executions
          </p>
        </div>
        {jobs.runsPerMin != null ? (
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {jobs.runsPerMin}/min
          </span>
        ) : null}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-sf-line bg-sf-inset/50 text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Function</th>
              <th className="px-4 py-2 font-medium">Trigger</th>
              <th className="px-4 py-2 font-medium">Status</th>
              <th className="px-4 py-2 text-right font-medium">Runs</th>
              <th className="px-4 py-2 text-right font-medium">Retried</th>
              <th className="px-4 py-2 text-right font-medium">Failure rate</th>
              <th className="px-4 py-2 text-right font-medium">p95 duration</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-sf-line">
            {jobs.functions.map((fn) => (
              <tr key={`${fn.provider}:${fn.name}`} className="hover:bg-sf-hover">
                <td className="px-4 py-2.5">
                  <div className="font-mono font-medium text-foreground">{fn.name}</div>
                  {fn.appName ? (
                    <div className="text-xs text-muted-foreground">{fn.appName}</div>
                  ) : null}
                </td>
                <td className="max-w-52 truncate px-4 py-2.5 font-mono text-muted-foreground">
                  {fn.trigger ?? "—"}
                </td>
                <td className="px-4 py-2.5">
                  <StatusPill
                    status={fn.paused ? "warning" : "active"}
                    label={fn.paused ? "Paused" : "Active"}
                  />
                </td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums text-foreground">
                  {formatCompactNumber(fn.runs)}
                </td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                  {fn.retried}
                </td>
                <td
                  className={`px-4 py-2.5 text-right font-mono tabular-nums ${
                    fn.failureRatePct > 2 ? "font-semibold text-status-alert" : "text-muted-foreground"
                  }`}
                >
                  {fn.failureRatePct}%
                </td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums text-muted-foreground">
                  {formatDurationMs(fn.p95DurationMs)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
