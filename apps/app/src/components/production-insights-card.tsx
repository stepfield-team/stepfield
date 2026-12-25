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

interface InsightItem {
  id: string;
  tone: "critical" | "warn" | "ok" | "info";
  title: string;
  detail: string;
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
  approvalsHref,
  deploymentsHref,
  spendHref,
  onLinkService,
}: {
  summary: AnalyticsSummary;
  scope: "workspace" | "project";
  projectName?: string;
  connectionsHref: string;
  incidentsHref?: string;
  approvalsHref?: string;
  deploymentsHref?: string;
  spendHref?: string;
  onLinkService?: () => void;
}): InsightItem[] {
  const items: InsightItem[] = [];
  const subject = scope === "project" && projectName ? projectName : "your workspace";
  const { kpis } = summary;

  if (kpis.openIncidents > 0) {
    items.push({
      id: "open-incidents",
      tone: "critical",
      title: `${kpis.openIncidents} open deployment incident${kpis.openIncidents === 1 ? "" : "s"}`,
      detail: `Investigate failing services across ${subject} before shipping the next release.`,
      actionLabel: incidentsHref ? "Inspect" : undefined,
      actionHref: incidentsHref,
    });
  }

  if (kpis.deploySuccessRate !== null && kpis.deploySuccessRate < 90 && kpis.totalDeployments > 0) {
    items.push({
      id: "deploy-reliability",
      tone: "warn",
      title: `Deployment success at ${kpis.deploySuccessRate}% (${summary.range})`,
      detail: `Review recent build logs across ${kpis.totalDeployments} tracked deployment${kpis.totalDeployments === 1 ? "" : "s"} to eliminate recurring build failures.`,
      actionLabel: deploymentsHref ? "Deployments" : undefined,
      actionHref: deploymentsHref,
    });
  }

  if (kpis.uptimePct !== null && kpis.uptimePct < 99.9) {
    items.push({
      id: "uptime-dip",
      tone: "warn",
      title: `Availability dipped to ${kpis.uptimePct}%`,
      detail: `Better Stack checks recorded downtime inside the ${summary.range} window. Correlate against recent releases.`,
      actionLabel: deploymentsHref ? "Compare releases" : undefined,
      actionHref: deploymentsHref,
    });
  }

  if (kpis.errorEvents !== null && kpis.errorEvents > 0) {
    items.push({
      id: "error-volume",
      tone: kpis.errorEvents >= 50 ? "warn" : "info",
      title: `${formatCompactNumber(kpis.errorEvents)} error event${kpis.errorEvents === 1 ? "" : "s"} captured`,
      detail: `Sentry reported runtime exceptions in the last ${summary.range}. Pair with your coding agent over Remote MCP to trace the commit.`,
    });
  }

  if (kpis.emailBounceRate !== null && kpis.emailBounceRate > 2) {
    items.push({
      id: "email-bounce",
      tone: "warn",
      title: `Email bounce rate reached ${kpis.emailBounceRate}%`,
      detail: `Verify SPF, DKIM, and Cloudflare DNS records to protect transactional deliverability.`,
    });
  }

  if (scope === "workspace" && kpis.pendingApprovals > 0) {
    items.push({
      id: "pending-approvals",
      tone: "info",
      title: `${kpis.pendingApprovals} MCP proposal${kpis.pendingApprovals === 1 ? "" : "s"} awaiting review`,
      detail: `External AI agent mutations remain paused until a teammate signs off.`,
      actionLabel: approvalsHref ? "Review queue" : undefined,
      actionHref: approvalsHref,
    });
  }

  if (kpis.totalSpendCents !== null && kpis.totalSpendCents > 0 && items.length < 3) {
    items.push({
      id: "spend-rollup",
      tone: "info",
      title: `${formatUsdFromCents(kpis.totalSpendCents)} estimated cloud spend (${summary.range})`,
      detail: `Aggregated directly from your connected provider billing APIs with zero Stepfield markup.`,
      actionLabel: spendHref ? "Spend" : undefined,
      actionHref: spendHref,
    });
  }

  if (items.length === 0 && kpis.totalDeployments > 0) {
    items.push({
      id: "healthy-baseline",
      tone: "ok",
      title:
        kpis.deploySuccessRate !== null
          ? `${kpis.deploySuccessRate}% deployment success across ${kpis.totalDeployments} release${kpis.totalDeployments === 1 ? "" : "s"}`
          : `${kpis.totalDeployments} tracked deployment${kpis.totalDeployments === 1 ? "" : "s"} in ${summary.range}`,
      detail:
        kpis.onlineServices > 0
          ? `${kpis.onlineServices}/${kpis.totalServices} linked services reporting online with zero open incidents.`
          : `Zero open incidents recorded for ${subject} in the ${summary.range} window.`,
    });
  }

  const missingTelemetry: string[] = [];
  if (summary.connectedSignals.traffic.length === 0) missingTelemetry.push("traffic");
  if (summary.connectedSignals.errors.length === 0) missingTelemetry.push("error tracking");
  if (summary.connectedSignals.uptime.length === 0) missingTelemetry.push("uptime");
  if (summary.connectedSignals.email.length === 0) missingTelemetry.push("email");

  if (items.length < 3 && missingTelemetry.length > 0) {
    const names = missingTelemetry.slice(0, 3).join(", ");
    items.push({
      id: "connect-telemetry",
      tone: "info",
      title:
        items.length === 0
          ? "Connect telemetry to unlock AI production insights"
          : `Add ${names} for deeper AI correlation`,
      detail: `Stepfield AI analyzes your deployments alongside Sentry errors, Better Stack uptime, PostHog/GA4 traffic, Resend deliverability, and cloud spend to flag regressions automatically.`,
      actionLabel: scope === "project" && onLinkService ? "Link service" : "Connect providers",
      actionHref: scope === "project" && onLinkService ? undefined : connectionsHref,
      onAction: scope === "project" ? onLinkService : undefined,
    });
  }

  return items.slice(0, 3);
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
  approvalsHref,
  deploymentsHref,
  spendHref,
  onLinkService,
}: {
  summary: AnalyticsSummary;
  scope: "workspace" | "project";
  projectName?: string;
  connectionsHref: string;
  incidentsHref?: string;
  approvalsHref?: string;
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
    approvalsHref,
    deploymentsHref,
    spendHref,
    onLinkService,
  });

  const connectedSignalCount =
    (summary.connectedSignals.deployments ? 1 : 0) +
    (summary.connectedSignals.traffic.length > 0 ? 1 : 0) +
    (summary.connectedSignals.errors.length > 0 ? 1 : 0) +
    (summary.connectedSignals.uptime.length > 0 ? 1 : 0) +
    (summary.connectedSignals.email.length > 0 ? 1 : 0) +
    (summary.connectedSignals.spend.length > 0 ? 1 : 0);

  return (
    <Card padding="default" className="border-sf-line bg-sf-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-lg border border-sf-line-strong bg-sf-chip text-foreground">
            <Cpu className="size-4" aria-hidden />
          </span>
          <div>
            <h2 className="text-[14px] font-medium text-foreground">
              AI production insights
            </h2>
            <p className="text-xs text-muted-foreground">
              {scope === "project" && projectName
                ? `Automated analysis over ${projectName} (${summary.range})`
                : `Automated analysis across all projects (${summary.range})`}
            </p>
          </div>
        </div>
        <Badge variant="accent" size="sm">
          <Activity className="size-3" aria-hidden />
          {connectedSignalCount > 0 ? `${connectedSignalCount} signals live` : "Analytics AI"}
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
                  <p className="text-xs font-medium text-foreground">{item.title}</p>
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
