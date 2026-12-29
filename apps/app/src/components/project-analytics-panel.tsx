import type { AnalyticsRange, Service } from "@stepfield/contracts";
import { Badge, Button, Card, toast } from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  Coins,
  Cpu,
  Database,
  Gauge,
  Globe,
  RefreshCw,
  Rocket,
  Server,
  Workflow,
  Zap,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  DeploymentsAnalyticsCard,
  KpiMetricCard,
  SignalsAnalyticsCard,
  formatCompactNumber,
  formatUsdFromCents,
} from "~/components/analytics-charts";
import {
  CacheTelemetryCard,
  ComputeTelemetryCard,
  DatabaseTelemetryCard,
  DeployAnnotatedHttpChart,
  EndpointPerformanceTable,
  JobsTelemetryCard,
  ReliabilityHeatmapCard,
  RiskRadarStrip,
  formatMs,
} from "~/components/charts/telemetry-charts";
import { ProductionInsightsCard } from "~/components/production-insights-card";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { StatusPill } from "~/components/ui";
import { api } from "~/lib/api";
import { buildWorkspacePath } from "~/lib/workspace-routes";

type DomainTabId = "api" | "database" | "cache" | "jobs" | "compute" | "releases";

export function ProjectAnalyticsPanel({
  orgId,
  orgSlug,
  projectId,
  projectName,
  services,
  onOpenAddService,
}: {
  orgId: string;
  orgSlug: string;
  projectId: string;
  projectName: string;
  services: Service[];
  onOpenAddService: () => void;
}) {
  const queryClient = useQueryClient();
  const [range, setRange] = useState<AnalyticsRange>("7d");
  const [selectedDomainTab, setSelectedDomainTab] = useState<DomainTabId | null>(null);

  const analyticsQuery = useQuery({
    queryKey: ["analytics", orgId, projectId, range],
    queryFn: () => api.getAnalyticsSummary(range, projectId, orgId),
    enabled: Boolean(orgId && projectId),
  });

  const refreshMutation = useMutation({
    mutationFn: () => api.refreshAnalytics(range, projectId, orgId),
    onSuccess: (res) => {
      queryClient.setQueryData(["analytics", orgId, projectId, range], res.summary);
      toast.success(`${projectName} telemetry synced`, {
        description: `Refreshed logs, probes, and provider metrics for the last ${range}.`,
      });
    },
    onError: (err) => {
      toast.error("Could not refresh analytics", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

  const summary = analyticsQuery.data;
  const connectionsHref = buildWorkspacePath(orgSlug, "connections");

  // Build adaptive domain tabs strictly matching services mapped on this project's board
  const domainTabs = useMemo(() => {
    if (!summary) return [] as Array<{ id: DomainTabId; label: string; count?: number }>;
    const mods = new Set(summary.stackProfile.activeModules);
    const tabs: Array<{ id: DomainTabId; label: string; count?: number }> = [];

    if (mods.has("http_api") || summary.httpApi.hasData) {
      tabs.push({
        id: "api",
        label: "API & Endpoints",
        count: summary.httpApi.endpoints.length || undefined,
      });
    }
    if (mods.has("database") || summary.database.services.length > 0) {
      tabs.push({
        id: "database",
        label: "Database",
        count: summary.database.services.length || undefined,
      });
    }
    if (mods.has("cache") || summary.cache.services.length > 0) {
      tabs.push({
        id: "cache",
        label: "Cache",
        count: summary.cache.services.length || undefined,
      });
    }
    if (mods.has("jobs") || summary.jobs.hasData) {
      tabs.push({
        id: "jobs",
        label: "Jobs",
        count: summary.jobs.functions.length || undefined,
      });
    }
    if (summary.compute.hasData) {
      tabs.push({ id: "compute", label: "Compute" });
    }
    tabs.push({
      id: "releases",
      label: "Releases & Signals",
      count: summary.kpis.totalDeployments || undefined,
    });
    return tabs;
  }, [summary]);

  const defaultTab: DomainTabId = useMemo(() => {
    if (!summary) return "releases";
    const archetype = summary.stackProfile.archetype;
    if (archetype === "database_heavy" && domainTabs.some((t) => t.id === "database")) {
      return "database";
    }
    if (archetype === "worker_pipeline" && domainTabs.some((t) => t.id === "jobs")) {
      return "jobs";
    }
    if (domainTabs.some((t) => t.id === "api")) return "api";
    return domainTabs[0]?.id ?? "releases";
  }, [summary, domainTabs]);

  const activeTab: DomainTabId =
    selectedDomainTab && domainTabs.some((t) => t.id === selectedDomainTab)
      ? selectedDomainTab
      : defaultTab;

  // Build adaptive Mission KPI Strip (zero dead "— Not linked" filler cards!)
  const kpiCards = useMemo(() => {
    if (!summary) return [];
    const cards: Array<{
      id: string;
      label: string;
      value: string;
      sublabel: string;
      icon: React.ReactNode;
    }> = [];

    const mods = new Set(summary.stackProfile.activeModules);

    // 1. Live HTTP / API Throughput & Error Rate (whenever API/Frontend/Edge present)
    if (mods.has("http_api") || summary.httpApi.hasData) {
      cards.push({
        id: "http-requests",
        label: summary.stackProfile.archetype === "frontend_edge" ? "Edge requests" : "API requests",
        value:
          summary.httpApi.totalRequests > 0
            ? formatCompactNumber(summary.httpApi.totalRequests)
            : summary.kpis.pageviews !== null
              ? formatCompactNumber(summary.kpis.pageviews)
              : "0",
        sublabel:
          summary.httpApi.errorRatePct !== null
            ? `${summary.httpApi.errorRatePct}% error rate${summary.httpApi.count5xx > 0 ? ` · ${summary.httpApi.count5xx} 5xx` : ""}`
            : summary.httpApi.cacheHitRatioPct !== null
              ? `${summary.httpApi.cacheHitRatioPct}% edge cache hit`
              : "Log APM & edge sync",
        icon: <Globe className="size-4" aria-hidden />,
      });

      cards.push({
        id: "latency",
        label: summary.httpApi.p95Ms !== null ? "Tail latency (p95)" : "Edge TTFB",
        value: formatMs(summary.httpApi.p95Ms ?? summary.synthetic.avgTtfbMs),
        sublabel:
          summary.httpApi.p50Ms !== null
            ? `p50 ${formatMs(summary.httpApi.p50Ms)}${summary.httpApi.p99Ms !== null ? ` · p99 ${formatMs(summary.httpApi.p99Ms)}` : ""}`
            : summary.synthetic.availabilityPct !== null
              ? `${summary.synthetic.availabilityPct}% availability`
              : "Synthetic & log probes",
        icon: <Gauge className="size-4" aria-hidden />,
      });
    }

    // 2. Database Quota / Pool Health (when Database services mapped)
    if (summary.database.services.length > 0) {
      const hottestDb =
        [...summary.database.services].sort((a, b) => (b.quotaPct ?? -1) - (a.quotaPct ?? -1))[0]!;
      const healthyDbCount = summary.database.services.filter((d) => d.status === "healthy").length;
      cards.push({
        id: "database",
        label: "Database health",
        value:
          hottestDb.quotaPct !== null
            ? `${hottestDb.quotaPct}%`
            : `${healthyDbCount}/${summary.database.services.length}`,
        sublabel:
          hottestDb.projectedDaysToLimit !== null && hottestDb.projectedDaysToLimit <= 25
            ? `${hottestDb.serviceName} · ~${hottestDb.projectedDaysToLimit}d runway`
            : hottestDb.activeConnections !== null
              ? `${hottestDb.activeConnections} active connections`
              : `${healthyDbCount}/${summary.database.services.length} online`,
        icon: <Database className="size-4" aria-hidden />,
      });
    }

    // 3. Cache Hit Ratio (when Cache / Redis mapped)
    if (summary.cache.services.length > 0) {
      const primaryCache = summary.cache.services[0]!;
      cards.push({
        id: "cache",
        label: "Cache hit ratio",
        value:
          primaryCache.hitRatioPct !== null
            ? `${primaryCache.hitRatioPct}%`
            : primaryCache.status === "healthy"
              ? "Online"
              : primaryCache.status,
        sublabel:
          primaryCache.latencyP99Ms !== null
            ? `p99 ${formatMs(primaryCache.latencyP99Ms)} · ${primaryCache.serviceName}`
            : primaryCache.serviceName,
        icon: <Zap className="size-4" aria-hidden />,
      });
    }

    // 4. Jobs Reliability (when Inngest / Trigger.dev mapped)
    if (summary.jobs.hasData && cards.length < 5) {
      cards.push({
        id: "jobs",
        label: "Durable jobs",
        value: formatCompactNumber(summary.jobs.totalRuns),
        sublabel:
          summary.jobs.failureRatePct !== null
            ? `${summary.jobs.failureRatePct}% failed${summary.jobs.p95DurationMs !== null ? ` · p95 ${formatMs(summary.jobs.p95DurationMs)}` : ""}`
            : "Synced runs",
        icon: <Workflow className="size-4" aria-hidden />,
      });
    }

    // 5. Always include Services Online + Deployments & DORA
    cards.push({
      id: "services-online",
      label: "Services online",
      value: `${summary.kpis.onlineServices}/${summary.kpis.totalServices}`,
      sublabel:
        summary.kpis.openIncidents > 0
          ? `${summary.kpis.openIncidents} open incident${summary.kpis.openIncidents === 1 ? "" : "s"}`
          : summary.synthetic.availabilityPct !== null
            ? `${summary.synthetic.availabilityPct}% synthetic uptime`
            : "All tracked healthy",
      icon:
        summary.kpis.openIncidents > 0 ? (
          <AlertTriangle className="size-4 text-status-alert" aria-hidden />
        ) : (
          <Server className="size-4" aria-hidden />
        ),
    });

    cards.push({
      id: "deployments",
      label: "Deployments",
      value: String(summary.kpis.totalDeployments),
      sublabel:
        summary.kpis.deploySuccessRate !== null
          ? `${summary.kpis.deploySuccessRate}% ready · ${summary.dora.deployFrequencyPerDay}/day`
          : `${summary.dora.deployFrequencyPerDay}/day release pace`,
      icon: <Rocket className="size-4" aria-hidden />,
    });

    // 6. Include Project Spend only when spend data actually exists
    if (summary.kpis.totalSpendCents !== null && cards.length < 6) {
      cards.push({
        id: "spend",
        label: "Project spend",
        value: formatUsdFromCents(summary.kpis.totalSpendCents),
        sublabel: "Linked cloud accounts",
        icon: <Coins className="size-4" aria-hidden />,
      });
    }

    return cards.slice(0, 6);
  }, [summary]);

  const hasExternalSignals = Boolean(
    summary &&
      (summary.connectedSignals.traffic.length > 0 ||
        summary.connectedSignals.errors.length > 0 ||
        summary.connectedSignals.email.length > 0 ||
        summary.series.spendByProvider.length > 0),
  );

  return (
    <div className="space-y-5">
      {/* Adaptive Stack Header + Range Switcher */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[15px] font-medium text-foreground">
              {projectName} intelligence
            </h2>
            {summary ? (
              <Badge variant="accent" size="sm">
                {summary.stackProfile.archetypeLabel}
              </Badge>
            ) : null}
            {summary?.stackProfile.frameworks.slice(0, 3).map((fw) => (
              <Badge key={fw} variant="neutral" size="sm">
                {fw}
              </Badge>
            ))}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Adaptive observability tailored to your mapped services, runtime logs, edge probes, and provider telemetry.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label="Analytics time range"
            className="inline-flex rounded-lg border border-sf-line bg-sf-inset p-0.5"
          >
            {(["24h", "7d", "30d"] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={`h-7 cursor-pointer rounded-md px-2.5 font-mono text-xs font-medium transition-colors ${
                  range === r
                    ? "bg-sf-elevated text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {r}
              </button>
            ))}
          </div>

          <Button
            variant="secondary"
            size="sm"
            disabled={refreshMutation.isPending}
            onClick={() => refreshMutation.mutate()}
          >
            <RefreshCw
              className={`size-3.5 ${refreshMutation.isPending ? "animate-spin" : ""}`}
              aria-hidden
            />
            {refreshMutation.isPending ? "Syncing…" : "Refresh"}
          </Button>
        </div>
      </div>

      {analyticsQuery.isLoading || !summary ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {Array.from({ length: 5 }).map((_, i) => (
            <div
              key={i}
              className="sf-skeleton-soft h-24 rounded-xl border border-sf-line bg-sf-panel"
            />
          ))}
        </div>
      ) : (
        <>
          {/* Adaptive Mission KPI Strip */}
          <div
            className={`grid gap-3 sm:grid-cols-2 ${
              kpiCards.length >= 6
                ? "lg:grid-cols-3 xl:grid-cols-6"
                : kpiCards.length === 5
                  ? "lg:grid-cols-5"
                  : "lg:grid-cols-4"
            }`}
          >
            {kpiCards.map((card) => (
              <KpiMetricCard
                key={card.id}
                label={card.label}
                value={card.value}
                sublabel={card.sublabel}
                icon={card.icon}
              />
            ))}
          </div>

          {/* Real Operational Risk Radar (hidden automatically when zero risks!) */}
          <RiskRadarStrip
            items={summary.riskRadar}
            title={`${projectName} risk radar`}
          />

          {/* Adaptive Domain Workbench */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sf-line pb-2.5">
              <div
                role="tablist"
                aria-label="Project telemetry domains"
                className="flex flex-wrap items-center gap-1"
              >
                {domainTabs.map((tab) => {
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSelectedDomainTab(tab.id)}
                      className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors ${
                        active
                          ? "bg-sf-elevated text-foreground ring-1 ring-sf-line"
                          : "text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                      }`}
                    >
                      <span>{tab.label}</span>
                      {tab.count ? (
                        <span className="rounded-md bg-sf-inset px-1.5 py-0.5 font-mono text-xs/none tabular-nums text-muted-foreground">
                          {tab.count}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              <Button variant="secondary" size="xs" onClick={onOpenAddService}>
                Map live service
              </Button>
            </div>

            {activeTab === "api" ? (
              <div className="space-y-4">
                <DeployAnnotatedHttpChart
                  httpApi={summary.httpApi}
                  title={`${projectName} requests, status codes & latency`}
                />
                <EndpointPerformanceTable endpoints={summary.httpApi.endpoints} />
              </div>
            ) : activeTab === "database" ? (
              <DatabaseTelemetryCard database={summary.database} />
            ) : activeTab === "cache" ? (
              <CacheTelemetryCard cache={summary.cache} />
            ) : activeTab === "jobs" ? (
              <JobsTelemetryCard jobs={summary.jobs} />
            ) : activeTab === "compute" ? (
              <ComputeTelemetryCard compute={summary.compute} />
            ) : (
              <div className={`grid gap-4 ${hasExternalSignals ? "lg:grid-cols-2" : ""}`}>
                <DeploymentsAnalyticsCard
                  summary={summary}
                  title="Project deployment velocity"
                />
                {hasExternalSignals ? (
                  <SignalsAnalyticsCard
                    summary={summary}
                    connectionsHref={connectionsHref}
                    onLinkService={onOpenAddService}
                  />
                ) : null}
              </div>
            )}
          </div>

          {/* Asymmetric 2-Column Operational Deep Dive: Reliability Heatmap + Intelligence Brief */}
          <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <ReliabilityHeatmapCard
              synthetic={summary.synthetic}
              dora={summary.dora}
            />
            <ProductionInsightsCard
              summary={summary}
              scope="project"
              projectName={projectName}
              connectionsHref={connectionsHref}
              onLinkService={onOpenAddService}
            />
          </div>

          {/* Quick-Glance Secondary Infrastructure Cards (show DB/Cache/Jobs inline when viewing API tab) */}
          {activeTab === "api" &&
          (summary.database.services.length > 0 ||
            summary.cache.services.length > 0 ||
            summary.jobs.hasData) ? (
            <div className="grid gap-4 lg:grid-cols-2">
              {summary.database.services.length > 0 ? (
                <DatabaseTelemetryCard database={summary.database} />
              ) : null}
              {summary.cache.services.length > 0 ? (
                <CacheTelemetryCard cache={summary.cache} />
              ) : null}
              {summary.jobs.hasData ? (
                <JobsTelemetryCard jobs={summary.jobs} />
              ) : null}
              {summary.compute.hasData ? (
                <ComputeTelemetryCard compute={summary.compute} />
              ) : null}
            </div>
          ) : null}

          {/* Tracked Stack Resources Table */}
          <Card padding="none" className="overflow-hidden border-sf-line bg-sf-panel">
            <div className="flex items-center justify-between border-b border-sf-line px-4 py-3">
              <div className="flex items-center gap-2">
                <Activity className="size-4 text-accent" aria-hidden />
                <h3 className="text-[13px] font-medium text-foreground">
                  Tracked stack resources ({services.length})
                </h3>
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <Cpu className="size-3.5" aria-hidden />
                Strictly read-only
              </span>
            </div>
            {services.length === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                Map live services on the Infra Board to activate adaptive analytics and live probes.
              </p>
            ) : (
              <div className="divide-y divide-sf-line">
                {services.map((svc) => {
                  const meta = (svc.metadata ?? {}) as Record<string, unknown>;
                  const healthReason =
                    typeof meta.healthReason === "string" ? meta.healthReason : null;
                  return (
                    <div
                      key={svc.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <BrandMark
                          id={svc.provider as BrandMarkId}
                          className="size-4 shrink-0 text-foreground"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate font-medium text-foreground">
                              {svc.name}
                            </span>
                            <span className="font-mono text-muted-foreground">
                              {svc.provider} · {svc.kind}
                            </span>
                          </div>
                          {healthReason ? (
                            <p className="mt-0.5 truncate text-status-alert">{healthReason}</p>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        {svc.region ? (
                          <span className="font-mono text-muted-foreground">{svc.region}</span>
                        ) : null}
                        <StatusPill status={svc.status} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
