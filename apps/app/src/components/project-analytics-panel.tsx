import type { AnalyticsRange, Service } from "@stepfield/contracts";
import { Button, Card, toast } from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Coins,
  Mail,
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
import { ProductionInsightsCard } from "~/components/production-insights-card";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { StatusPill } from "~/components/ui";
import { api } from "~/lib/api";
import { buildWorkspacePath } from "~/lib/workspace-routes";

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

  const analyticsQuery = useQuery({
    queryKey: ["analytics", orgId, projectId, range],
    queryFn: () => api.getAnalyticsSummary(range, projectId, orgId),
    enabled: Boolean(orgId && projectId),
  });

  const refreshMutation = useMutation({
    mutationFn: () => api.refreshAnalytics(range, projectId, orgId),
    onSuccess: (res) => {
      queryClient.setQueryData(["analytics", orgId, projectId, range], res.summary);
      toast.success(`${projectName} analytics synced`, {
        description: `Refreshed metrics for the last ${range}.`,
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

  return (
    <div className="space-y-5">
      {/* Range switcher & refresh controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-medium text-foreground">
            {projectName} analytics
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Metrics isolated strictly to services, deployments, and telemetry linked to this project.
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
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="h-24 animate-pulse rounded-xl border border-sf-line bg-sf-panel"
            />
          ))}
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            <KpiMetricCard
              label="Deployments"
              value={String(summary.kpis.totalDeployments)}
              sublabel={
                summary.kpis.deploySuccessRate !== null
                  ? `${summary.kpis.deploySuccessRate}% success${summary.kpis.avgBuildSeconds !== null ? ` · ${summary.kpis.avgBuildSeconds}s avg` : ""}`
                  : `${summary.kpis.stepfieldDeployments} via Stepfield`
              }
              icon={<Rocket className="size-4" aria-hidden />}
            />

            <KpiMetricCard
              label="Services online"
              value={`${summary.kpis.onlineServices}/${summary.kpis.totalServices}`}
              sublabel={
                summary.kpis.openIncidents > 0
                  ? `${summary.kpis.openIncidents} open incident${summary.kpis.openIncidents === 1 ? "" : "s"}`
                  : "All tracked healthy"
              }
              icon={<Server className="size-4" aria-hidden />}
            />

            <KpiMetricCard
              label="Traffic"
              value={
                summary.kpis.pageviews !== null
                  ? formatCompactNumber(summary.kpis.pageviews)
                  : "—"
              }
              sublabel={
                summary.kpis.uniqueVisitors !== null
                  ? `${formatCompactNumber(summary.kpis.uniqueVisitors)} unique visitors`
                  : "Not linked"
              }
              icon={<BarChart3 className="size-4" aria-hidden />}
              actionLabel={summary.kpis.pageviews === null ? "Link" : undefined}
              onAction={summary.kpis.pageviews === null ? onOpenAddService : undefined}
            />

            <KpiMetricCard
              label="Errors"
              value={
                summary.kpis.errorEvents !== null
                  ? formatCompactNumber(summary.kpis.errorEvents)
                  : "—"
              }
              sublabel={
                summary.kpis.uptimePct !== null
                  ? `${summary.kpis.uptimePct}% uptime`
                  : "Sentry / Better Stack"
              }
              icon={<AlertTriangle className="size-4" aria-hidden />}
              actionLabel={
                summary.kpis.errorEvents === null && summary.kpis.uptimePct === null
                  ? "Link"
                  : undefined
              }
              onAction={
                summary.kpis.errorEvents === null && summary.kpis.uptimePct === null
                  ? onOpenAddService
                  : undefined
              }
            />

            <KpiMetricCard
              label="Email delivery"
              value={
                summary.kpis.emailsDelivered !== null
                  ? formatCompactNumber(summary.kpis.emailsDelivered)
                  : "—"
              }
              sublabel={
                summary.kpis.emailBounceRate !== null
                  ? `${summary.kpis.emailBounceRate}% bounce rate`
                  : "Resend"
              }
              icon={<Mail className="size-4" aria-hidden />}
              actionLabel={summary.kpis.emailsDelivered === null ? "Link" : undefined}
              onAction={summary.kpis.emailsDelivered === null ? onOpenAddService : undefined}
            />

            <KpiMetricCard
              label="Project spend"
              value={
                summary.kpis.totalSpendCents !== null
                  ? formatUsdFromCents(summary.kpis.totalSpendCents)
                  : "—"
              }
              sublabel="Your linked accounts"
              icon={<Coins className="size-4" aria-hidden />}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <DeploymentsAnalyticsCard
              summary={summary}
              title="Project deployment velocity"
            />
            <SignalsAnalyticsCard
              summary={summary}
              connectionsHref={connectionsHref}
              onLinkService={onOpenAddService}
            />
          </div>

          <ProductionInsightsCard
            summary={summary}
            scope="project"
            projectName={projectName}
            connectionsHref={connectionsHref}
            onLinkService={onOpenAddService}
          />

          {/* Service-by-service health summary inside this project */}
          <Card padding="none" className="overflow-hidden border-sf-line bg-sf-panel">
            <div className="flex items-center justify-between border-b border-sf-line px-4 py-3">
              <div className="flex items-center gap-2">
                <Activity className="size-4 text-accent" aria-hidden />
                <h3 className="text-[13px] font-medium text-foreground">
                  Tracked stack resources ({services.length})
                </h3>
              </div>
              <Button variant="secondary" size="xs" onClick={onOpenAddService}>
                Add or link service
              </Button>
            </div>
            {services.length === 0 ? (
              <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                Add services on the Infra Board to track project-level health and telemetry.
              </p>
            ) : (
              <div className="divide-y divide-sf-line">
                {services.map((svc) => (
                  <div
                    key={svc.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <BrandMark
                        id={svc.provider as BrandMarkId}
                        className="size-4 shrink-0 text-foreground"
                      />
                      <span className="truncate font-medium text-foreground">{svc.name}</span>
                      <span className="font-mono text-muted-foreground">
                        {svc.provider} · {svc.kind}
                      </span>
                    </div>
                    <div className="flex items-center gap-3">
                      {svc.region ? (
                        <span className="font-mono text-muted-foreground">{svc.region}</span>
                      ) : null}
                      <StatusPill
                        status={svc.provisionState === "draft" ? "pending" : svc.status}
                        label={svc.provisionState === "draft" ? "Draft" : undefined}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
