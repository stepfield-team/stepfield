import type { AnalyticsSummary } from "@stepfield/contracts";
import { Badge, Button, Card } from "@stepfield/ui";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import { WorkspaceLink } from "./workspace-link";
import { formatCompactNumber, formatUsdFromCents } from "./analytics-charts";
import { formatMs } from "./charts/telemetry-charts";

interface InsightItem {
  id: string;
  tone: "critical" | "warn" | "ok" | "info";
  title: string;
  detail: string;
  badge?: string | null;
  actionLabel?: string;
  actionHref?: string;
  onAction?: () => void;
}

function buildLiveInsights({
  summary,
  scope,
  projectName,
  connectionsHref,
  incidentsHref,
  deploymentsHref,
  spendHref,
  onLinkService,
}: {
  summary: AnalyticsSummary;
  scope: "workspace" | "project";
  projectName?: string;
  connectionsHref: string;
  incidentsHref?: string;
  deploymentsHref?: string;
  spendHref?: string;
  onLinkService?: () => void;
}): InsightItem[] {
  const items: InsightItem[] = [];
  const subject = scope === "project" && projectName ? projectName : "your workspace";
  const { kpis, httpApi, database, cache, synthetic, dora, riskRadar } = summary;

  // 1. Prioritize real evidence-backed items from the deterministic Risk Radar
  for (const risk of riskRadar.slice(0, 3)) {
    items.push({
      id: risk.id,
      tone: risk.severity === "critical" ? "critical" : "warn",
      title: risk.title,
      detail: risk.detail,
      badge: risk.metricBadge,
      actionLabel:
        risk.category === "incident" && incidentsHref
          ? "Inspect"
          : risk.category === "deploy" && deploymentsHref
            ? "Deployments"
            : undefined,
      actionHref:
        risk.category === "incident"
          ? incidentsHref
          : risk.category === "deploy"
            ? deploymentsHref
            : undefined,
    });
  }

  // 2. Surface HTTP / Endpoint telemetry summary when live
  if (items.length < 4 && httpApi.hasData && httpApi.totalRequests > 0) {
    const slowest = httpApi.endpoints[0];
    items.push({
      id: "http-telemetry",
      tone: (httpApi.errorRatePct ?? 0) >= 2 ? "warn" : "ok",
      title: `${formatCompactNumber(httpApi.totalRequests)} requests observed (${httpApi.errorRatePct ?? 0}% error rate)`,
      detail: slowest
        ? `Top watched route ${slowest.method} ${slowest.routePattern} at p95 ${formatMs(slowest.p95Ms)} across ${slowest.requestCount} calls.`
        : `p95 latency holding at ${formatMs(httpApi.p95Ms)}${httpApi.cacheHitRatioPct !== null ? ` · edge cache hit ${httpApi.cacheHitRatioPct}%` : ""}.`,
      badge: httpApi.p95Ms !== null ? `p95 ${formatMs(httpApi.p95Ms)}` : null,
    });
  }

  // 3. Database capacity & quota intelligence
  if (items.length < 4 && database.services.length > 0) {
    const topDb = database.services.find((d) => d.quotaPct !== null) ?? database.services[0];
    if (topDb && !items.some((i) => i.id.includes(topDb.serviceId))) {
      items.push({
        id: `db-health:${topDb.serviceId}`,
        tone: topDb.status === "down" ? "critical" : topDb.status === "degraded" ? "warn" : "ok",
        title: `${topDb.serviceName} (${topDb.provider}) ${topDb.status === "healthy" ? "healthy" : topDb.status}`,
        detail:
          topDb.computeHoursUsed !== null && topDb.computeHoursLimit
            ? `Using ${topDb.computeHoursUsed}h / ${topDb.computeHoursLimit}h compute${topDb.projectedDaysToLimit !== null ? ` (~${topDb.projectedDaysToLimit}d runway)` : ""}.`
            : topDb.activeConnections !== null
              ? `${topDb.activeConnections} active connections${topDb.cacheHitRatioPct !== null ? ` · ${topDb.cacheHitRatioPct}% buffer cache hit` : ""}.`
              : "Connected database telemetry active and monitored for quota or endpoint stops.",
        badge: topDb.quotaPct !== null ? `${topDb.quotaPct}% quota` : null,
      });
    }
  }

  // 4. Cache efficiency readout
  if (items.length < 4 && cache.services.length > 0) {
    const topCache = cache.services[0]!;
    if (!items.some((i) => i.id.includes(topCache.serviceId))) {
      items.push({
        id: `cache-health:${topCache.serviceId}`,
        tone: topCache.status === "healthy" ? "ok" : "warn",
        title: `${topCache.serviceName} cache ${topCache.hitRatioPct !== null ? `at ${topCache.hitRatioPct}% hit rate` : topCache.status}`,
        detail:
          topCache.latencyP99Ms !== null
            ? `Redis command latency p50 ${formatMs(topCache.latencyP50Ms)} / p99 ${formatMs(topCache.latencyP99Ms)}.`
            : "Monitored for throughput, memory limits, and monthly budget cap.",
        badge: topCache.hitRatioPct !== null ? `${topCache.hitRatioPct}% hit` : null,
      });
    }
  }

  // 5. DORA & Synthetic availability baseline when healthy
  if (items.length < 4 && (kpis.totalDeployments > 0 || synthetic.hasData)) {
    items.push({
      id: "dora-baseline",
      tone: "ok",
      title:
        synthetic.availabilityPct !== null
          ? `${synthetic.availabilityPct}% live edge availability · ${dora.deployFrequencyPerDay} deploys/day`
          : `${kpis.deploySuccessRate ?? 100}% deployment success across ${kpis.totalDeployments} release${kpis.totalDeployments === 1 ? "" : "s"}`,
      detail: `${kpis.onlineServices}/${kpis.totalServices} mapped services online across ${subject}${synthetic.lowestSslDays !== null ? ` · nearest TLS renewal in ${synthetic.lowestSslDays}d` : ""}.`,
      badge: synthetic.avgTtfbMs !== null ? `TTFB ${formatMs(synthetic.avgTtfbMs)}` : null,
      actionLabel: deploymentsHref ? "Deployments" : undefined,
      actionHref: deploymentsHref,
    });
  }

  // 6. Spend rollup if space remains
  if (items.length < 4 && kpis.totalSpendCents !== null && kpis.totalSpendCents > 0) {
    items.push({
      id: "spend-rollup",
      tone: "info",
      title: `${formatUsdFromCents(kpis.totalSpendCents)} tracked cloud spend (${summary.range})`,
      detail: "Aggregated directly from connected provider billing APIs with zero Stepfield markup.",
      actionLabel: spendHref ? "Spend" : undefined,
      actionHref: spendHref,
    });
  }

  // 7. Gentle onboarding nudge ONLY when the project genuinely has zero services yet
  if (items.length === 0) {
    items.push({
      id: "map-stack",
      tone: "info",
      title: "Map live services to activate production intelligence",
      detail:
        "Stepfield automatically derives endpoint latency, edge availability, TLS expiry, and database quota forecasts directly from your connected hosting, database, and cache accounts.",
      actionLabel: scope === "project" && onLinkService ? "Map service" : "Connect providers",
      actionHref: scope === "project" && onLinkService ? undefined : connectionsHref,
      onAction: scope === "project" ? onLinkService : undefined,
    });
  }

  return items.slice(0, 4);
}

const TONE_ICON = {
  critical: AlertTriangle,
  warn: ShieldAlert,
  ok: CheckCircle2,
  info: TrendingUp,
} as const;

const TONE_CLASS = {
  critical: "border-status-alert/30 bg-status-alert/8 text-status-alert",
  warn: "border-status-warn/30 bg-status-warn/8 text-status-warn",
  ok: "border-status-ok/30 bg-status-ok/8 text-status-ok",
  info: "border-sf-line bg-sf-inset text-muted-foreground",
} as const;

export function ProductionInsightsCard({
  summary,
  scope,
  projectName,
  connectionsHref,
  incidentsHref,
  deploymentsHref,
  spendHref,
  onLinkService,
}: {
  summary: AnalyticsSummary;
  scope: "workspace" | "project";
  projectName?: string;
  connectionsHref: string;
  incidentsHref?: string;
  deploymentsHref?: string;
  spendHref?: string;
  onLinkService?: () => void;
}) {
  const insights = buildLiveInsights({
    summary,
    scope,
    projectName,
    connectionsHref,
    incidentsHref,
    deploymentsHref,
    spendHref,
    onLinkService,
  });

  const activeSignalSources = [
    summary.connectedSignals.http.length > 0 ? "HTTP / APM" : null,
    summary.synthetic.hasData ? "Edge probes" : null,
    summary.connectedSignals.database.length > 0 ? "Database" : null,
    summary.connectedSignals.cache.length > 0 ? "Cache" : null,
    summary.connectedSignals.jobs.length > 0 ? "Jobs" : null,
    summary.connectedSignals.traffic.length > 0 ? "Traffic" : null,
    summary.connectedSignals.errors.length > 0 ? "Errors" : null,
    summary.connectedSignals.spend.length > 0 ? "Spend" : null,
  ].filter(Boolean) as string[];

  return (
    <Card
      padding="default"
      className="border-sf-line bg-sf-panel transition-colors hover:border-sf-line-strong"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-lg border border-sf-line-strong bg-sf-chip text-foreground">
            <Cpu className="size-4" aria-hidden />
          </span>
          <div>
            <h2 className="text-[14px] font-medium text-foreground">
              Production intelligence brief
            </h2>
            <p className="text-xs text-muted-foreground">
              {scope === "project" && projectName
                ? `${summary.stackProfile.archetypeLabel} analysis for ${projectName} (${summary.range})`
                : `Cross-stack operational intelligence (${summary.range})`}
            </p>
          </div>
        </div>
        <Badge variant="accent" size="sm">
          <Activity className="size-3" aria-hidden />
          {activeSignalSources.length > 0
            ? `${activeSignalSources.length} active signal${activeSignalSources.length === 1 ? "" : "s"}`
            : "Sentinel"}
        </Badge>
      </div>

      <ul className="mt-4 space-y-2.5">
        {insights.map((item) => {
          const Icon = TONE_ICON[item.tone];
          return (
            <li
              key={item.id}
              className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-sf-line bg-sf-inset/60 p-3"
            >
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <span
                  className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border ${TONE_CLASS[item.tone]}`}
                >
                  <Icon className="size-3.5" aria-hidden />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-xs font-medium text-foreground">{item.title}</p>
                    {item.badge ? (
                      <span className="rounded-md border border-sf-line bg-sf-panel px-1.5 py-0.5 font-mono text-xs tabular-nums text-muted-foreground">
                        {item.badge}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-xs/relaxed text-muted-foreground">
                    {item.detail}
                  </p>
                </div>
              </div>

              {item.actionLabel && item.onAction ? (
                <Button variant="secondary" size="xs" onClick={item.onAction}>
                  {item.actionLabel}
                </Button>
              ) : item.actionLabel && item.actionHref ? (
                <WorkspaceLink
                  href={item.actionHref}
                  className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-foreground hover:text-accent"
                >
                  {item.actionLabel}
                  <ArrowRight className="size-3" aria-hidden />
                </WorkspaceLink>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
