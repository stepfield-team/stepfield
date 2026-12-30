import type { AnalyticsGranularity } from "@stepfield/contracts";
import {
  Button,
  Card,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  toast,
} from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  BarChart3,
  Cpu,
  FolderPlus,
  Gauge,
  GitBranch,
  Globe,
  Layers,
  Plug,
  RefreshCw,
  Rocket,
  Server,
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
import { formatMs } from "~/components/charts/telemetry-charts";
import { CreateProjectDialog } from "~/components/create-project-dialog";
import {
  DateRangePicker,
  defaultGranularityForSelection,
  formatDateRangeLabel,
  formatDateRangePhrase,
  type DateRangeSelection,
} from "~/components/date-range-picker";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { OverviewSkeleton } from "~/components/section-skeletons";
import { EmptyState, StatusPill, formatRelative } from "~/components/ui";
import { WorkspaceLink } from "~/components/workspace-link";
import {
  loadSavedAnalyticsWindow,
  saveAnalyticsWindow,
  type SavedAnalyticsWindow,
} from "~/lib/analytics-window";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";
import { CONSOLE_CONFIG } from "~/lib/config";
import { buildWorkspacePath } from "~/lib/workspace-routes";

export const Route = createFileRoute("/")({
  component: OverviewPage,
});

function formatDuration(ms: number | null | undefined): string {
  if (typeof ms !== "number" || ms <= 0) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

function buildBaseline(values: readonly number[]): Array<number | null> {
  if (values.length < 3) return values.map(() => null);
  const nonZero = values.filter((v) => v > 0);
  if (nonZero.length === 0) return values.map(() => null);
  const avg = nonZero.reduce((s, v) => s + v, 0) / nonZero.length;
  return values.map((_, idx) => {
    const slice = values.slice(Math.max(0, idx - 2), idx + 1);
    const localAvg = slice.reduce((s, v) => s + v, 0) / slice.length;
    return Number((localAvg * 0.45 + avg * 0.55).toFixed(1));
  });
}

export function OverviewPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: session, isPending: sessionPending } = authClient.useSession();
  const { data: orgs } = authClient.useListOrganizations();
  const orgId = session?.session?.activeOrganizationId ?? undefined;
  const activeOrg = orgs?.find((o) => o.id === orgId) ?? null;
  const activeSlug = activeOrg?.slug ?? "";
  const wsHref = (section: string) =>
    activeSlug ? buildWorkspacePath(activeSlug, section) : `/${section}`;

  const scopeKey = orgId ? `org:${orgId}` : "";
  const [savedPref, setSavedPref] = useState<SavedAnalyticsWindow | null>(() =>
    scopeKey ? loadSavedAnalyticsWindow(scopeKey) : null,
  );
  const [createOpen, setCreateOpen] = useState(false);

  const requestedRange = savedPref ? savedPref.selection.range : "auto";
  const requestedFrom = savedPref?.selection.from;
  const requestedTo = savedPref?.selection.to;
  const requestedGranularity = savedPref?.granularity ?? null;

  const windowQueryKey = [
    "analytics",
    orgId,
    "all",
    requestedRange,
    requestedFrom ?? "",
    requestedTo ?? "",
    requestedGranularity ?? "auto",
  ] as const;

  const analyticsQuery = useQuery({
    queryKey: windowQueryKey,
    queryFn: () =>
      api.getAnalyticsSummary(requestedRange, null, orgId, {
        from: requestedFrom,
        to: requestedTo,
        granularity: requestedGranularity,
      }),
    enabled: Boolean(session?.user && orgId),
  });

  const summary = analyticsQuery.data;
  const dateSelection: DateRangeSelection = useMemo(
    () => (savedPref ? savedPref.selection : { range: summary?.range ?? "24h" }),
    [savedPref, summary?.range],
  );
  const granularity: AnalyticsGranularity =
    savedPref?.granularity ?? summary?.granularity ?? "hour";

  const handleDateSelectionChange = (next: DateRangeSelection) => {
    const nextGranularity = defaultGranularityForSelection(next);
    setSavedPref({ selection: next, granularity: nextGranularity });
    if (scopeKey) saveAnalyticsWindow(scopeKey, next, nextGranularity);
  };

  const handleGranularityChange = (next: AnalyticsGranularity) => {
    const currentSel = savedPref?.selection ?? { range: summary?.range ?? "24h" };
    setSavedPref({ selection: currentSel, granularity: next });
    if (scopeKey) saveAnalyticsWindow(scopeKey, currentSel, next);
  };

  const overviewQuery = useQuery({
    queryKey: ["overview", orgId],
    queryFn: () => api.getOverview(orgId, null),
    enabled: Boolean(session?.user && orgId),
  });

  const billingQuery = useQuery({
    queryKey: ["billing", orgId],
    queryFn: () => api.getBilling(orgId),
    enabled: Boolean(session?.user && orgId),
  });

  const refreshMutation = useMutation({
    mutationFn: () =>
      api.refreshAnalytics(requestedRange, null, orgId, {
        from: requestedFrom,
        to: requestedTo,
        granularity: requestedGranularity,
      }),
    onSuccess: (res) => {
      queryClient.setQueryData(windowQueryKey, res.summary);
      void queryClient.invalidateQueries({ queryKey: ["overview", orgId] });
      const firstErr = res.sync.providerErrors?.[0];
      if (firstErr) {
        toast.error(`${firstErr.provider} metrics blocked`, {
          description: firstErr.message,
        });
      } else {
        toast.success("Workspace synced", {
          description: `Updated metrics for ${formatDateRangePhrase(dateSelection)}.`,
        });
      }
    },
    onError: (err) => {
      toast.error("Could not refresh analytics", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

  const recentDeps = overviewQuery.data?.recentDeployments ?? [];
  const projectsUsed =
    billingQuery.data?.usage.projects.used ?? summary?.kpis.totalProjects ?? 0;
  const projectsLimit = billingQuery.data ? billingQuery.data.usage.projects.limit : null;

  const projectNameById = useMemo(
    () => new Map((summary?.projectBreakdown ?? []).map((p) => [p.projectId, p.name])),
    [summary?.projectBreakdown],
  );

  const latestDeploy = useMemo(() => {
    const dep = recentDeps[0];
    if (!dep) return null;
    return {
      sha: dep.commitSha ?? null,
      status: dep.status,
      message: dep.commitMessage ?? null,
      relativeTime: formatRelative(dep.startedAt),
    };
  }, [recentDeps]);

  const rangeShortLabel =
    dateSelection.range === "custom" ? formatDateRangeLabel(dateSelection) : dateSelection.range;

  const workspaceTrend = useMemo(() => {
    if (!summary) return null;
    if (summary.httpApi.series.some((p) => p.requests > 0)) {
      const raw = summary.httpApi.series.map((p) => p.requests);
      const base = buildBaseline(raw);
      return {
        title: "Request volume",
        subtitle: `Combined HTTP traffic across all projects (${rangeShortLabel})`,
        headlineValue: formatCompactNumber(summary.httpApi.totalRequests),
        headlineUnit: `requests in ${rangeShortLabel}`,
        deltaText:
          summary.httpApi.errorRatePct !== null
            ? `${summary.httpApi.errorRatePct}% error rate`
            : undefined,
        deltaTone:
          summary.httpApi.errorRatePct !== null && summary.httpApi.errorRatePct >= 2
            ? ("negative" as const)
            : ("positive" as const),
        series: summary.httpApi.series.map(
          (p, i): TrendChartPoint => ({
            label: p.label,
            current: raw[i] ?? 0,
            previous: base[i] ?? null,
          }),
        ),
        valueFormatter: (v: number) => `${formatCompactNumber(v)} req`,
      };
    }

    if (summary.compute.series.some((p) => (p.cpuPct ?? 0) > 0)) {
      const raw = summary.compute.series.map((p) => p.cpuPct ?? 0);
      const base = buildBaseline(raw);
      return {
        title: "Fleet CPU utilization",
        subtitle: `Average container CPU across all projects (${rangeShortLabel})`,
        headlineValue:
          summary.compute.avgCpuPct !== null ? `${summary.compute.avgCpuPct}%` : "—",
        headlineUnit:
          summary.compute.peakCpuPct !== null
            ? `peak ${summary.compute.peakCpuPct}%`
            : `in ${rangeShortLabel}`,
        deltaText:
          summary.compute.peakCpuPct !== null && summary.compute.peakCpuPct >= 80
            ? "High peak"
            : "Healthy range",
        deltaTone:
          summary.compute.peakCpuPct !== null && summary.compute.peakCpuPct >= 80
            ? ("negative" as const)
            : ("positive" as const),
        series: summary.compute.series.map(
          (p, i): TrendChartPoint => ({
            label: p.label,
            current: raw[i] ?? 0,
            previous: base[i] ?? null,
          }),
        ),
        valueFormatter: (v: number) => `${v.toFixed(1)}% CPU`,
      };
    }

    const raw = summary.series.deployments.map((p) => p.ready + p.error + p.building);
    const base = buildBaseline(raw);
    return {
      title: "Release activity",
      subtitle: `Deployments across all mapped projects (${rangeShortLabel})`,
      headlineValue: String(summary.kpis.totalDeployments),
      headlineUnit: `deployments in ${rangeShortLabel}`,
      deltaText:
        summary.kpis.deploySuccessRate !== null
          ? `${summary.kpis.deploySuccessRate}% ready`
          : undefined,
      deltaTone:
        summary.kpis.deploySuccessRate !== null && summary.kpis.deploySuccessRate < 90
          ? ("negative" as const)
          : ("positive" as const),
      series: summary.series.deployments.map(
        (p, i): TrendChartPoint => ({
          label: p.label,
          current: raw[i] ?? 0,
          previous: base[i] ?? null,
        }),
      ),
      valueFormatter: (v: number) => `${Math.round(v)} deploys`,
    };
  }, [summary, rangeShortLabel]);

  const breakdownRows = useMemo<BreakdownRow[]>(() => {
    if (!summary) return [];
    if (summary.httpApi.endpoints.length > 0) {
      return summary.httpApi.endpoints.slice(0, 5).map((ep) => ({
        id: `${ep.serviceId}:${ep.method}:${ep.routePattern}`,
        label: ep.routePattern,
        secondary: `${formatCompactNumber(ep.requestCount)} req`,
        value: ep.requestCount,
        valueLabel: ep.p95Ms !== null ? formatMs(ep.p95Ms) : `${ep.errorRatePct}%`,
        href: `${wsHref("logs")}?route=${encodeURIComponent(ep.routePattern)}`,
        mono: true,
      }));
    }
    return summary.projectBreakdown.slice(0, 5).map((proj) => ({
      id: proj.projectId,
      label: proj.name,
      secondary: `${proj.onlineServices}/${proj.totalServices} online`,
      value: Math.max(1, proj.deploymentsCount || proj.totalServices),
      valueLabel:
        proj.p95Ms !== null && proj.p95Ms !== undefined
          ? formatMs(proj.p95Ms)
          : `${proj.deploymentsCount} dep`,
      href: `${wsHref(`projects/${proj.slug}`)}?tab=overview`,
    }));
  }, [summary, activeSlug]);

  if (
    sessionPending ||
    !session?.user ||
    !orgId ||
    (analyticsQuery.isPending && !analyticsQuery.isError && !analyticsQuery.data)
  ) {
    return <OverviewSkeleton />;
  }

  if (analyticsQuery.isError && !analyticsQuery.data) {
    return (
      <div className="py-12">
        <EmptyState
          title="Could not load workspace overview"
          description={
            analyticsQuery.error instanceof Error
              ? analyticsQuery.error.message
              : "The overview request timed out. Try refreshing your workspace."
          }
          action={
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                void analyticsQuery.refetch();
                void overviewQuery.refetch();
              }}
            >
              Retry
            </Button>
          }
        />
      </div>
    );
  }

  const reqSpark = summary?.httpApi.series.map((p) => p.requests) ?? [];
  const depSpark = summary?.series.deployments.map((p) => p.ready + p.error) ?? [];
  const latSpark =
    summary?.dailyLatency
      .map((d) => d.p95Ms ?? d.p50Ms)
      .filter((v): v is number => v !== null) ?? [];
  const cpuSpark =
    summary?.compute.series
      .map((p) => p.cpuPct)
      .filter((v): v is number => v !== null) ?? [];

  return (
    <div className="@container space-y-4">
      {/* Compact Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sf-line pb-3">
        <div className="min-w-0">
          <h1 className="text-[18px]/tight font-semibold tracking-[-0.02em] text-foreground">
            {activeOrg?.name ?? "Workspace"}
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {summary?.kpis.totalProjects ?? 0} project
            {summary?.kpis.totalProjects === 1 ? "" : "s"} ·{" "}
            {summary?.kpis.totalServices ?? 0} tracked services
          </p>
        </div>

        <div className="flex flex-wrap shrink-0 items-center gap-2">
          <DateRangePicker
            value={dateSelection}
            onChange={handleDateSelectionChange}
          />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="secondary"
                size="icon-sm"
                aria-label="Refresh workspace telemetry"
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
          <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
            <FolderPlus className="size-3.5" aria-hidden />
            New project
          </Button>
        </div>
      </div>

      {summary ? (
        <>
          {/* Slim Single-Line Provider Notice (only when blocked) */}
          {summary.providerNotices.length > 0 ? (
            <ProviderNoticeStrip
              notices={summary.providerNotices}
              connectionsHref={wsHref("connections")}
            />
          ) : null}

          {/* Row 1: Compact 4-Card Hero Bento KPI Strip */}
          <section
            aria-label="Workspace key metrics"
            className="grid grid-cols-2 items-stretch gap-3 @3xl:grid-cols-4"
          >
            <BentoKpiHeroCard
              label="Services online"
              value={`${summary.kpis.onlineServices}/${summary.kpis.totalServices}`}
              badgeText={
                summary.kpis.uptimePct !== null ? `${summary.kpis.uptimePct}% uptime` : "Healthy"
              }
              note={
                summary.kpis.openIncidents > 0
                  ? `${summary.kpis.openIncidents} open alert${summary.kpis.openIncidents === 1 ? "" : "s"}`
                  : "All tracked healthy"
              }
              icon={<Server className="size-4" aria-hidden />}
            />

            <BentoKpiCard
              label={summary.httpApi.totalRequests > 0 ? "Total requests" : "Deployments"}
              value={
                summary.httpApi.totalRequests > 0
                  ? formatCompactNumber(summary.httpApi.totalRequests)
                  : String(summary.kpis.totalDeployments)
              }
              unit={summary.httpApi.totalRequests > 0 ? "req" : "runs"}
              deltaText={
                summary.httpApi.totalRequests > 0
                  ? `${summary.httpApi.errorRatePct ?? 0}% err`
                  : summary.kpis.deploySuccessRate !== null
                    ? `${summary.kpis.deploySuccessRate}% ready`
                    : `${summary.dora.deployFrequencyPerDay}/day`
              }
              deltaTone={
                (summary.httpApi.errorRatePct ?? 0) >= 2 ? "negative" : "positive"
              }
              note={formatDateRangePhrase(dateSelection)}
              icon={
                summary.httpApi.totalRequests > 0 ? (
                  <Globe className="size-4" aria-hidden />
                ) : (
                  <Rocket className="size-4" aria-hidden />
                )
              }
              sparkline={summary.httpApi.totalRequests > 0 ? reqSpark : depSpark}
            />

            <BentoKpiCard
              label={summary.httpApi.p95Ms !== null ? "Avg. response (p95)" : "Edge TTFB"}
              value={
                summary.httpApi.p95Ms !== null
                  ? String(Math.round(summary.httpApi.p95Ms))
                  : summary.synthetic.avgTtfbMs !== null
                    ? String(Math.round(summary.synthetic.avgTtfbMs))
                    : "—"
              }
              unit={
                summary.httpApi.p95Ms !== null || summary.synthetic.avgTtfbMs !== null
                  ? "ms"
                  : undefined
              }
              deltaText={
                summary.httpApi.p50Ms !== null
                  ? `p50 ${formatMs(summary.httpApi.p50Ms)}`
                  : "Synthetic probe"
              }
              deltaTone={
                (summary.httpApi.p95Ms ?? summary.synthetic.avgTtfbMs ?? 0) >= 800
                  ? "negative"
                  : "positive"
              }
              icon={<Gauge className="size-4" aria-hidden />}
              sparkline={latSpark}
            />

            <BentoKpiCard
              label="Peak CPU"
              value={
                summary.compute.peakCpuPct !== null ? `${summary.compute.peakCpuPct}` : "—"
              }
              unit={summary.compute.peakCpuPct !== null ? "%" : undefined}
              deltaText={
                summary.compute.avgCpuPct !== null
                  ? `avg ${summary.compute.avgCpuPct}%`
                  : "Live fleet"
              }
              deltaTone={
                (summary.compute.peakCpuPct ?? 0) >= 85
                  ? "negative"
                  : summary.compute.avgCpuPct !== null
                    ? "positive"
                    : "neutral"
              }
              note={
                summary.compute.avgMemoryMb !== null
                  ? `${summary.compute.avgMemoryMb} MB RAM`
                  : undefined
              }
              icon={<Cpu className="size-4" aria-hidden />}
              sparkline={cpuSpark}
            />
          </section>

          {/* Row 2: Height-Matched 8 / 4 Focal Trend + Contrast Anchor Rail */}
          {workspaceTrend ? (
            <section className="grid grid-cols-1 items-stretch gap-3 @3xl:grid-cols-12">
              <div className="@3xl:col-span-8">
                <PrimaryTrendCard
                  title={workspaceTrend.title}
                  subtitle={workspaceTrend.subtitle}
                  headlineValue={workspaceTrend.headlineValue}
                  headlineUnit={workspaceTrend.headlineUnit}
                  deltaText={workspaceTrend.deltaText}
                  deltaTone={workspaceTrend.deltaTone}
                  series={workspaceTrend.series}
                  valueFormatter={workspaceTrend.valueFormatter}
                  granularity={granularity}
                  onGranularityChange={handleGranularityChange}
                />
              </div>

              <div className="flex flex-col gap-3 @3xl:col-span-4">
                <ServicesAnchorCard
                  title="Live fleet"
                  actionLabel="Projects"
                  actionHref={wsHref("projects")}
                  containers={summary.containers}
                  latestDeploy={latestDeploy}
                />
                <FocusRailCard
                  spikes={summary.activeSpikes}
                  logsHref={wsHref("logs")}
                  mcpHref={wsHref("mcp")}
                  mcpUrl={CONSOLE_CONFIG.mcpUrl}
                />
              </div>
            </section>
          ) : null}

          {/* Row 3: Height-Matched 3-Card Analytical Bento */}
          <section className="grid grid-cols-1 items-stretch gap-3 @2xl:grid-cols-2 @4xl:grid-cols-3">
            <ProportionalBreakdownCard
              title={summary.httpApi.endpoints.length > 0 ? "Top routes" : "Projects share"}
              subtitle={
                summary.httpApi.endpoints.length > 0
                  ? `Requests by endpoint (${rangeShortLabel})`
                  : "Activity across workspace projects"
              }
              actionLabel={summary.httpApi.endpoints.length > 0 ? "Logs" : "All"}
              actionHref={
                summary.httpApi.endpoints.length > 0 ? wsHref("logs") : wsHref("projects")
              }
              rows={breakdownRows}
              emptyMessage="Create a project and map services to populate activity."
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

          {/* Row 4: Full-Width Projects Band (Zero Asymmetric Void) */}
          <section aria-label="Workspace projects" className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-foreground">
                Projects ({summary.projectBreakdown.length})
              </h2>
              <div className="flex items-center gap-3 text-xs">
                <span className="font-mono tabular-nums text-muted-foreground">
                  {projectsUsed}/{projectsLimit === null ? "∞" : projectsLimit}
                </span>
                <WorkspaceLink
                  href={wsHref("projects")}
                  className="font-medium text-muted-foreground hover:text-foreground"
                >
                  View all →
                </WorkspaceLink>
              </div>
            </div>

            {summary.projectBreakdown.length === 0 ? (
              <EmptyState
                title="Create your first project"
                description="Map deployed services from Coolify, Vercel, Railway, Render, Neon, Supabase, and Upstash on one Infra Board."
                action={
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
                      <FolderPlus className="size-3.5" aria-hidden />
                      Create project
                    </Button>
                    <Button asChild variant="secondary" size="sm">
                      <WorkspaceLink href={wsHref("connections")}>
                        <Plug className="size-3.5" aria-hidden />
                        Connect cloud
                      </WorkspaceLink>
                    </Button>
                  </div>
                }
              />
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 @4xl:grid-cols-3">
                {summary.projectBreakdown.map((proj) => (
                  <Card
                    key={proj.projectId}
                    padding="compact"
                    className="flex flex-col justify-between rounded-xl border-sf-line bg-sf-panel transition-colors hover:border-sf-line-strong"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <WorkspaceLink
                            href={wsHref(`projects/${proj.slug}`)}
                            className="block truncate text-[14px] font-semibold text-foreground hover:text-accent"
                          >
                            {proj.name}
                          </WorkspaceLink>
                          {proj.repoFullName ? (
                            <p className="mt-0.5 inline-flex max-w-full items-center gap-1.5 font-mono text-xs text-muted-foreground">
                              <GitBranch className="size-3 shrink-0" aria-hidden />
                              <span className="truncate">{proj.repoFullName}</span>
                            </p>
                          ) : null}
                        </div>
                        {proj.latestDeploymentStatus ? (
                          <StatusPill status={proj.latestDeploymentStatus} />
                        ) : null}
                      </div>

                      <div className="mt-3.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        <div className="flex items-center gap-1.5">
                          {proj.providers.slice(0, 5).map((prov) => (
                            <span
                              key={prov}
                              title={prov}
                              className="inline-flex size-6 items-center justify-center rounded-md border border-sf-line bg-sf-inset text-foreground"
                            >
                              <BrandMark id={prov as BrandMarkId} className="size-3.5" />
                            </span>
                          ))}
                        </div>
                        <span className="font-mono tabular-nums text-foreground">
                          {proj.onlineServices}/{proj.totalServices} online
                        </span>
                      </div>
                    </div>

                    <div className="mt-4 flex items-center justify-between gap-2 border-t border-sf-line pt-3">
                      <span className="font-mono text-xs tabular-nums text-muted-foreground">
                        {proj.p95Ms !== null && proj.p95Ms !== undefined
                          ? `p95 ${formatMs(proj.p95Ms)}`
                          : `${proj.deploymentsCount} deploys`}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button asChild variant="secondary" size="xs">
                          <WorkspaceLink href={wsHref(`projects/${proj.slug}`)}>
                            <Layers className="size-3" aria-hidden />
                            Board
                          </WorkspaceLink>
                        </Button>
                        <Button asChild variant="secondary" size="xs">
                          <WorkspaceLink
                            href={`${wsHref(`projects/${proj.slug}`)}?tab=overview`}
                          >
                            <BarChart3 className="size-3" aria-hidden />
                            Overview
                          </WorkspaceLink>
                        </Button>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </section>

          {/* Row 5: Height-Matched Operations Band (Recent Releases + Usage & Limits) */}
          <section className="grid grid-cols-1 items-stretch gap-3 @3xl:grid-cols-12">
            <div className="flex flex-col space-y-3 @3xl:col-span-7">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-foreground">
                  Recent releases
                </h2>
                <WorkspaceLink
                  href={wsHref("deployments")}
                  className="text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  View all →
                </WorkspaceLink>
              </div>

              <div className="flex-1 overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
                {recentDeps.length === 0 ? (
                  <p className="px-4 py-8 text-center text-xs text-muted-foreground">
                    No deployments synced yet.
                  </p>
                ) : (
                  <ul className="divide-y divide-sf-line">
                    {recentDeps.slice(0, 5).map((dep) => (
                      <li
                        key={dep.id}
                        className="flex items-center justify-between gap-3 px-4 py-3 text-xs hover:bg-sf-hover"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <BrandMark
                              id={dep.provider as BrandMarkId}
                              className="size-3.5 shrink-0 text-foreground"
                            />
                            <span className="truncate font-medium text-foreground">
                              {dep.commitMessage ?? dep.externalDeploymentId.slice(0, 12)}
                            </span>
                          </div>
                          <p className="mt-0.5 flex items-center gap-1.5 font-mono text-muted-foreground">
                            <span className="truncate">
                              {dep.projectId
                                ? (projectNameById.get(dep.projectId) ?? "Project")
                                : "Workspace"}
                            </span>
                            {dep.durationMs ? (
                              <>
                                <span>·</span>
                                <span>{formatDuration(dep.durationMs)}</span>
                              </>
                            ) : null}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2.5">
                          <StatusPill status={dep.status} />
                          <span className="font-mono tabular-nums text-muted-foreground">
                            {formatRelative(dep.startedAt)}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div className="flex flex-col space-y-3 @3xl:col-span-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-foreground">
                  Usage &amp; limits
                </h2>
                <WorkspaceLink
                  href={wsHref("billing")}
                  className="text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  {billingQuery.data?.planName ?? "Plan"} →
                </WorkspaceLink>
              </div>

              <div className="flex flex-1 flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-4">
                <div className="space-y-3.5">
                  {[
                    {
                      label: "Monthly logs",
                      used: billingQuery.data?.usage.logsThisMonth?.used ?? 0,
                      limit: billingQuery.data
                        ? (billingQuery.data.usage.logsThisMonth?.limit ??
                          billingQuery.data.entitlements.maxLogsPerMonth)
                        : null,
                      format: (v: number) => formatCompactNumber(v),
                    },
                    {
                      label: "Projects",
                      used: projectsUsed,
                      limit: projectsLimit,
                      format: (v: number) => String(v),
                    },
                    {
                      label: "Connected providers",
                      used: billingQuery.data?.usage.connections.used ?? 0,
                      limit: billingQuery.data ? billingQuery.data.usage.connections.limit : null,
                      format: (v: number) => String(v),
                    },
                    {
                      label: "Mapped services",
                      used: billingQuery.data?.usage.services.used ?? summary.kpis.totalServices,
                      limit: billingQuery.data ? billingQuery.data.usage.services.limit : null,
                      format: (v: number) => String(v),
                    },
                  ].map((meter) => {
                    const pct =
                      meter.limit === null || meter.limit === 0
                        ? meter.used > 0
                          ? 14
                          : 0
                        : Math.min(100, Math.round((meter.used / meter.limit) * 100));
                    const near = meter.limit !== null && pct >= 85;
                    return (
                      <div key={meter.label} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="text-muted-foreground">{meter.label}</span>
                          <span
                            className={`font-mono tabular-nums ${
                              near ? "text-accent-ink" : "text-foreground"
                            }`}
                          >
                            {meter.limit === null
                              ? `${meter.format(meter.used)} / Unlimited`
                              : `${meter.format(meter.used)} / ${meter.format(meter.limit)}`}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-sf-chip">
                          <div
                            className={`h-full rounded-full transition-[width] duration-300 ${
                              near ? "bg-accent" : "bg-foreground/75"
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-4 flex items-center justify-between gap-2 border-t border-sf-line pt-3 text-xs text-muted-foreground">
                  <span>
                    {billingQuery.data?.entitlements.logRetentionDays ?? 7}d log retention
                  </span>
                  <WorkspaceLink
                    href={wsHref("billing")}
                    className="font-medium text-foreground hover:text-accent"
                  >
                    Manage plan
                  </WorkspaceLink>
                </div>
              </div>
            </div>
          </section>
        </>
      ) : null}

      <CreateProjectDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        orgId={orgId}
        orgSlug={activeSlug}
        onCreated={(slug) => void navigate({ href: wsHref(`projects/${slug}`) })}
      />
    </div>
  );
}
