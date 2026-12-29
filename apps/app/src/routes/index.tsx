import type { AnalyticsRange } from "@stepfield/contracts";
import { McpAgent } from "@stepfield/icons/McpAgent";
import { Badge, Button, Card, toast } from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Check,
  Coins,
  Copy,
  FolderPlus,
  GitBranch,
  Layers,
  Plug,
  RefreshCw,
  Rocket,
  Server,
} from "lucide-react";
import { useState } from "react";
import {
  DeploymentsAnalyticsCard,
  KpiMetricCard,
  SignalsAnalyticsCard,
  formatCompactNumber,
  formatUsdFromCents,
} from "~/components/analytics-charts";
import {
  DeployAnnotatedHttpChart,
  ReliabilityHeatmapCard,
  RiskRadarStrip,
  formatMs,
} from "~/components/charts/telemetry-charts";
import { CreateProjectDialog } from "~/components/create-project-dialog";
import { ProductionInsightsCard } from "~/components/production-insights-card";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { OverviewSkeleton } from "~/components/section-skeletons";
import { EmptyState, StatusPill, formatRelative } from "~/components/ui";
import { WorkspaceLink } from "~/components/workspace-link";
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

  const [range, setRange] = useState<AnalyticsRange>("7d");
  const [createOpen, setCreateOpen] = useState(false);
  const [copiedMcp, setCopiedMcp] = useState(false);

  const analyticsQuery = useQuery({
    queryKey: ["analytics", orgId, "all", range],
    queryFn: () => api.getAnalyticsSummary(range, null, orgId),
    enabled: Boolean(session?.user && orgId),
  });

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
    mutationFn: () => api.refreshAnalytics(range, null, orgId),
    onSuccess: (res) => {
      queryClient.setQueryData(["analytics", orgId, "all", range], res.summary);
      void queryClient.invalidateQueries({ queryKey: ["overview", orgId] });
      toast.success("Analytics synced", {
        description: `Updated workspace metrics for the last ${range}.`,
      });
    },
    onError: (err) => {
      toast.error("Could not refresh analytics", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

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

  const summary = analyticsQuery.data;
  const recentDeps = overviewQuery.data?.recentDeployments ?? [];
  const projectsUsed =
    billingQuery.data?.usage.projects.used ?? summary?.kpis.totalProjects ?? 0;
  const projectsLimit = billingQuery.data?.usage.projects.limit ?? 2;
  const connsUsed =
    billingQuery.data?.usage.connections.used ?? overviewQuery.data?.counts.connections ?? 0;

  const projectNameById = new Map(
    (summary?.projectBreakdown ?? []).map((p) => [p.projectId, p.name]),
  );

  async function copyMcpConfig() {
    const snippet = JSON.stringify(
      { mcpServers: { stepfield: { type: "http", url: CONSOLE_CONFIG.mcpUrl } } },
      null,
      2,
    );
    await navigator.clipboard.writeText(snippet);
    setCopiedMcp(true);
    toast.success("MCP config copied", {
      description: "Paste into Claude Code, Codex, or Cursor MCP settings.",
    });
    window.setTimeout(() => setCopiedMcp(false), 1800);
  }

  return (
    <div className="space-y-6">
      {/* Operational Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sf-line pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
              {activeOrg?.name ?? "Workspace"} overview
            </h1>
            <Badge variant="neutral" size="sm">
              All projects combined
            </Badge>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Combined deployments, stack health, traffic, errors, and spend across all{" "}
            <span className="font-mono tabular-nums text-foreground/85">
              {summary?.kpis.totalProjects ?? 0}
            </span>{" "}
            active project{summary?.kpis.totalProjects === 1 ? "" : "s"} ·{" "}
            <span className="font-mono tabular-nums text-foreground/85">{connsUsed}</span>{" "}
            connected provider{connsUsed === 1 ? "" : "s"}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Analytics range"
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

          <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
            <FolderPlus className="size-3.5" aria-hidden />
            New project
          </Button>
        </div>
      </div>

      {/* Conditional Incident Banner */}
      {(summary?.kpis.openIncidents ?? 0) > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-status-warn/30 bg-status-warn/8 px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-4 text-foreground">
            <span className="inline-flex items-center gap-2">
              <AlertTriangle className="size-4 text-status-alert" aria-hidden />
              <strong className="font-mono font-medium tabular-nums">
                {summary?.kpis.openIncidents}
              </strong>{" "}
              open deployment incident{summary?.kpis.openIncidents === 1 ? "" : "s"}
            </span>
          </div>
          <div className="flex items-center gap-4">
            <WorkspaceLink
              href={wsHref("incidents")}
              className="font-medium text-foreground hover:underline"
            >
              View incidents →
            </WorkspaceLink>
          </div>
        </div>
      ) : null}

      {/* Combined KPI Strip across all projects */}
      {summary ? (
        <>
          <section
            aria-label="Combined workspace metrics"
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
          >
            <KpiMetricCard
              label="Deployments"
              value={String(summary.kpis.totalDeployments)}
              sublabel={
                summary.kpis.deploySuccessRate !== null
                  ? `${summary.kpis.deploySuccessRate}% ready across clouds`
                  : `Synced across ${summary.kpis.totalProjects} project${summary.kpis.totalProjects === 1 ? "" : "s"}`
              }
              icon={<Rocket className="size-4" aria-hidden />}
              actionHref={wsHref("deployments")}
              actionLabel="History"
            />

            <KpiMetricCard
              label="Services online"
              value={`${summary.kpis.onlineServices}/${summary.kpis.totalServices}`}
              sublabel={`Across ${summary.kpis.totalProjects} project${summary.kpis.totalProjects === 1 ? "" : "s"}`}
              icon={<Server className="size-4" aria-hidden />}
              actionHref={wsHref("projects")}
              actionLabel="Boards"
            />

            <KpiMetricCard
              label={summary.httpApi.totalRequests > 0 ? "HTTP requests" : "Combined traffic"}
              value={
                summary.httpApi.totalRequests > 0
                  ? formatCompactNumber(summary.httpApi.totalRequests)
                  : summary.kpis.pageviews !== null
                    ? formatCompactNumber(summary.kpis.pageviews)
                    : summary.synthetic.avgTtfbMs !== null
                      ? formatMs(summary.synthetic.avgTtfbMs)
                      : "0"
              }
              sublabel={
                summary.httpApi.totalRequests > 0
                  ? `${summary.httpApi.errorRatePct ?? 0}% err${summary.httpApi.p95Ms !== null ? ` · p95 ${formatMs(summary.httpApi.p95Ms)}` : ""}`
                  : summary.kpis.uniqueVisitors !== null
                    ? `${formatCompactNumber(summary.kpis.uniqueVisitors)} unique visitors`
                    : summary.synthetic.avgTtfbMs !== null
                      ? "Avg edge TTFB"
                      : "Log APM & edge sync"
              }
              icon={<BarChart3 className="size-4" aria-hidden />}
            />

            <KpiMetricCard
              label="Availability & errors"
              value={
                summary.kpis.uptimePct !== null
                  ? `${summary.kpis.uptimePct}%`
                  : summary.kpis.errorEvents !== null
                    ? formatCompactNumber(summary.kpis.errorEvents)
                    : summary.riskRadar.length > 0
                      ? `${summary.riskRadar.length} alert${summary.riskRadar.length === 1 ? "" : "s"}`
                      : "100%"
              }
              sublabel={
                summary.kpis.errorEvents !== null
                  ? `${formatCompactNumber(summary.kpis.errorEvents)} Sentry errors`
                  : summary.synthetic.lowestSslDays !== null
                    ? `Nearest TLS renewal ${summary.synthetic.lowestSslDays}d`
                    : summary.kpis.openIncidents > 0
                      ? `${summary.kpis.openIncidents} open incidents`
                      : "Probes & health checks"
              }
              icon={<AlertTriangle className="size-4" aria-hidden />}
              actionHref={summary.kpis.openIncidents > 0 ? wsHref("incidents") : undefined}
              actionLabel={summary.kpis.openIncidents > 0 ? "Inspect" : undefined}
            />

            <KpiMetricCard
              label="Cloud spend"
              value={
                summary.kpis.totalSpendCents !== null
                  ? formatUsdFromCents(summary.kpis.totalSpendCents)
                  : "—"
              }
              sublabel={
                summary.database.services.some((d) => d.quotaPct !== null)
                  ? `Peak DB quota ${Math.max(...summary.database.services.map((d) => d.quotaPct ?? 0))}%`
                  : "Combined across clouds"
              }
              icon={<Coins className="size-4" aria-hidden />}
              actionHref={wsHref("spend")}
              actionLabel="Breakdown"
            />
          </section>

          {/* Cross-Project Operational Risk Radar */}
          <RiskRadarStrip
            items={summary.riskRadar}
            title="Cross-project risk radar"
          />

          {/* 2-Column Combined Analytics Charts */}
          <section
            aria-label="Combined workspace charts"
            className="grid gap-4 lg:grid-cols-2"
          >
            {summary.httpApi.hasData ? (
              <DeployAnnotatedHttpChart
                httpApi={summary.httpApi}
                title="All-projects HTTP volume & latency"
              />
            ) : (
              <DeploymentsAnalyticsCard
                summary={summary}
                title="All-projects deployment velocity"
              />
            )}
            {summary.connectedSignals.traffic.length > 0 ||
            summary.connectedSignals.errors.length > 0 ||
            summary.connectedSignals.email.length > 0 ? (
              <SignalsAnalyticsCard
                summary={summary}
                connectionsHref={wsHref("connections")}
              />
            ) : (
              <ReliabilityHeatmapCard
                synthetic={summary.synthetic}
                dora={summary.dora}
              />
            )}
          </section>

          {/* Projects Health & Quick-Entry Grid */}
          <section aria-labelledby="overview-projects-heading" className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2
                  id="overview-projects-heading"
                  className="text-[14px] font-medium text-foreground"
                >
                  Projects ({summary.projectBreakdown.length})
                </h2>
                <p className="text-xs text-muted-foreground">
                  Open any project for its live Infra Board, streaming logs,
                  and project-wise analytics.
                </p>
              </div>
              <div className="flex items-center gap-3">
                <span className="hidden font-mono text-xs tabular-nums text-muted-foreground sm:inline">
                  Quota {projectsUsed}/{projectsLimit === null ? "∞" : projectsLimit}
                </span>
                <WorkspaceLink
                  href={wsHref("projects")}
                  className="text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  All projects →
                </WorkspaceLink>
              </div>
            </div>

            {summary.projectBreakdown.length === 0 ? (
              <EmptyState
                title="Create your first project to map production"
                description="Link your GitHub repositories and map deployed services from Vercel, Render, Railway, Neon, Supabase, Upstash, Cloudflare DNS, Sentry, and PostHog on one read-only Infra Board."
                action={
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
                      <FolderPlus className="size-3.5" aria-hidden />
                      Create project
                    </Button>
                    <Button asChild variant="secondary" size="sm">
                      <WorkspaceLink href={wsHref("connections")}>
                        <Plug className="size-3.5" aria-hidden />
                        Connect cloud accounts
                      </WorkspaceLink>
                    </Button>
                  </div>
                }
              />
            ) : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {summary.projectBreakdown.map((proj) => (
                  <Card
                    key={proj.projectId}
                    padding="compact"
                    className="flex flex-col justify-between border-sf-line bg-sf-panel transition-colors hover:border-sf-line-strong"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <WorkspaceLink
                            href={wsHref(`projects/${proj.slug}`)}
                            className="block truncate text-[14px] font-medium text-foreground hover:text-accent"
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
                        <div className="flex shrink-0 items-center gap-1.5">
                          {proj.archetypeLabel ? (
                            <Badge variant="neutral" size="sm">
                              {proj.archetypeLabel}
                            </Badge>
                          ) : null}
                          {proj.quotaRiskPct !== null &&
                          proj.quotaRiskPct !== undefined &&
                          proj.quotaRiskPct >= 75 ? (
                            <Badge
                              variant={proj.quotaRiskPct >= 95 ? "alert" : "warn"}
                              size="sm"
                            >
                              {proj.quotaRiskPct}% quota
                            </Badge>
                          ) : null}
                        </div>
                      </div>

                      {/* Stack provider badges */}
                      {proj.providers.length > 0 ? (
                        <div className="mt-3 flex flex-wrap items-center gap-1.5">
                          {proj.providers.slice(0, 6).map((prov) => (
                            <span
                              key={prov}
                              title={prov}
                              className="inline-flex size-6 items-center justify-center rounded-md border border-sf-line bg-sf-inset text-foreground"
                            >
                              <BrandMark id={prov as BrandMarkId} className="size-3.5" />
                            </span>
                          ))}
                        </div>
                      ) : null}

                      {/* Per-project rollup metrics */}
                      <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg border border-sf-line bg-sf-inset/50 p-2.5 text-xs">
                        <div>
                          <p className="text-muted-foreground">Services</p>
                          <p className="mt-0.5 font-mono font-medium tabular-nums text-foreground">
                            {proj.onlineServices}/{proj.totalServices}
                          </p>
                        </div>
                        <div>
                          <p className="text-muted-foreground">
                            {proj.p95Ms !== null && proj.p95Ms !== undefined
                              ? "p95 / TTFB"
                              : "Deploys"}
                          </p>
                          <p className="mt-0.5 font-mono font-medium tabular-nums text-foreground">
                            {proj.p95Ms !== null && proj.p95Ms !== undefined
                              ? formatMs(proj.p95Ms)
                              : proj.deploymentsCount}
                          </p>
                        </div>
                        <div>
                          <p className="text-muted-foreground">
                            {proj.requests !== null && proj.requests !== undefined
                              ? "Requests"
                              : proj.uptimePct !== null
                                ? "Uptime"
                                : proj.pageviews !== null
                                  ? "Views"
                                  : "Success"}
                          </p>
                          <p className="mt-0.5 font-mono font-medium tabular-nums text-foreground">
                            {proj.requests !== null && proj.requests !== undefined
                              ? formatCompactNumber(proj.requests)
                              : proj.uptimePct !== null
                                ? `${proj.uptimePct}%`
                                : proj.pageviews !== null
                                  ? formatCompactNumber(proj.pageviews)
                                  : proj.deploySuccessRate !== null
                                    ? `${proj.deploySuccessRate}%`
                                    : "—"}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-2 border-t border-sf-line pt-3">
                      {proj.latestDeploymentStatus ? (
                        <StatusPill status={proj.latestDeploymentStatus} />
                      ) : (
                        <span className="text-xs text-muted-foreground">Synced</span>
                      )}

                      <div className="flex items-center gap-1.5">
                        <Button asChild variant="secondary" size="xs">
                          <WorkspaceLink href={`${wsHref(`projects/${proj.slug}`)}?tab=board`}>
                            <Layers className="size-3" aria-hidden />
                            Board
                          </WorkspaceLink>
                        </Button>
                        <Button asChild variant="secondary" size="xs">
                          <WorkspaceLink
                            href={`${wsHref(`projects/${proj.slug}`)}?tab=analytics`}
                          >
                            <BarChart3 className="size-3" aria-hidden />
                            Analytics
                          </WorkspaceLink>
                        </Button>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </section>
        </>
      ) : null}

      {/* Bottom Operational Split: Recent Scoped Deployments + Honest BYO AI via Remote MCP */}
      <section className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card padding="none" className="overflow-hidden border-sf-line bg-sf-panel">
          <div className="flex items-center justify-between border-b border-sf-line px-4 py-3">
            <div>
              <h2 className="text-[13px] font-medium text-foreground">
                Recent tracked deployments
              </h2>
              <p className="text-xs text-muted-foreground">
                Synced releases across your mapped project infrastructure
              </p>
            </div>
            <WorkspaceLink
              href={wsHref("deployments")}
              className="text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              View all →
            </WorkspaceLink>
          </div>
          {recentDeps.length === 0 ? (
            <p className="px-4 py-8 text-center text-xs text-muted-foreground">
              No deployments tracked yet. Map your live services on a project&apos;s Infra
              Board or sync a connected provider.
            </p>
          ) : (
            <ul className="divide-y divide-sf-line">
              {recentDeps.slice(0, 7).map((dep) => (
                <li
                  key={dep.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-sf-hover"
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
                    <p className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-muted-foreground">
                      <span>
                        {dep.projectId
                          ? (projectNameById.get(dep.projectId) ?? "Project")
                          : "Workspace"}
                      </span>
                      <span>·</span>
                      <span>
                        {dep.origin === "github_repo" ? "GitHub repo" : dep.provider}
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
        </Card>

        {/* Right Column: AI Production Insights + Remote MCP for BYO Coding Agents */}
        <div className="flex flex-col gap-4">
          {summary ? (
            <ProductionInsightsCard
              summary={summary}
              scope="workspace"
              connectionsHref={wsHref("connections")}
              incidentsHref={wsHref("incidents")}
              deploymentsHref={wsHref("deployments")}
              spendHref={wsHref("spend")}
            />
          ) : null}

          <Card
            padding="default"
            className="flex flex-col justify-between border-sf-line bg-sf-panel"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="flex size-8 items-center justify-center rounded-lg border border-sf-line-strong bg-sf-chip text-foreground">
                    <McpAgent size={16} aria-hidden />
                  </span>
                  <div>
                    <h2 className="text-[14px] font-medium text-foreground">
                      Connect your AI via Remote MCP
                    </h2>
                    <p className="text-xs text-muted-foreground">
                      Claude Code · OpenAI Codex · Cursor
                    </p>
                  </div>
                </div>
                <Badge variant="neutral" size="sm">
                  OAuth 2.1
                </Badge>
              </div>

              <p className="mt-3 text-xs/relaxed text-muted-foreground">
                Pair Stepfield&apos;s unified production intelligence with your own coding
                agent. Agents inspect topology, deployments, spend, and redacted logs
                strictly read-only—never touching live production state.
              </p>

              <div className="mt-3.5 flex items-center justify-between gap-2 rounded-lg border border-sf-line bg-sf-inset px-3 py-2">
                <span className="truncate font-mono text-xs text-accent-ink">
                  {CONSOLE_CONFIG.mcpUrl}
                </span>
                <Button variant="secondary" size="xs" onClick={() => void copyMcpConfig()}>
                  {copiedMcp ? (
                    <Check className="size-3 text-status-ok" aria-hidden />
                  ) : (
                    <Copy className="size-3" aria-hidden />
                  )}
                  {copiedMcp ? "Copied" : "Copy"}
                </Button>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-sf-line pt-3 text-xs">
              <WorkspaceLink
                href={wsHref("mcp")}
                className="inline-flex items-center gap-1 font-medium text-foreground hover:text-accent"
              >
                Configure MCP &amp; policies
                <ArrowRight className="size-3.5" aria-hidden />
              </WorkspaceLink>
              <WorkspaceLink
                href={wsHref("audit")}
                className="font-medium text-muted-foreground hover:text-foreground"
              >
                Audit Trail →
              </WorkspaceLink>
            </div>
          </Card>
        </div>
      </section>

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
