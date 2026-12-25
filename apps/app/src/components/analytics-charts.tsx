import type { AnalyticsSummary } from "@stepfield/contracts";
import { Button, Card } from "@stepfield/ui";
import { ArrowRight, Plug } from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { WorkspaceLink } from "~/components/workspace-link";

export function formatCompactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(Math.round(value));
}

export function formatUsdFromCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function KpiMetricCard({
  label,
  value,
  sublabel,
  icon,
  actionHref,
  actionLabel,
  onAction,
}: {
  label: string;
  value: string;
  sublabel: string;
  icon: ReactNode;
  actionHref?: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <Card padding="compact" className="flex flex-col justify-between border-sf-line bg-sf-panel">
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate font-medium">{label}</span>
        <span className="shrink-0 text-muted-foreground/80">{icon}</span>
      </div>
      <div className="mt-2.5">
        <p className="font-mono text-xl font-medium tracking-[-0.02em] tabular-nums text-foreground">
          {value}
        </p>
        <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="truncate">{sublabel}</span>
          {actionHref && actionLabel ? (
            <WorkspaceLink
              href={actionHref}
              className="inline-flex shrink-0 items-center gap-1 font-medium text-accent hover:text-accent-hover"
            >
              {actionLabel}
              <ArrowRight className="size-3" aria-hidden />
            </WorkspaceLink>
          ) : onAction && actionLabel ? (
            <button
              type="button"
              onClick={onAction}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-medium text-accent hover:text-accent-hover"
            >
              {actionLabel}
              <ArrowRight className="size-3" aria-hidden />
            </button>
          ) : null}
        </div>
      </div>
    </Card>
  );
}

const TOOLTIP_STYLE = {
  background: "var(--sf-popover)",
  border: "1px solid var(--sf-line-strong)",
  borderRadius: 10,
  color: "var(--foreground)",
  fontSize: 12,
};

export function DeploymentsAnalyticsCard({
  summary,
  title = "Deployment activity",
  subtitle,
}: {
  summary: AnalyticsSummary;
  title?: string;
  subtitle?: string;
}) {
  const [mode, setMode] = useState<"status" | "origin">("status");
  const data = summary.series.deployments;
  const hasAny = summary.kpis.totalDeployments > 0;

  return (
    <Card padding="default" className="flex flex-col justify-between border-sf-line bg-sf-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[14px] font-medium text-foreground">{title}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {subtitle ??
              `${summary.kpis.totalDeployments} deploys · ${summary.kpis.stepfieldDeployments} from Stepfield · ${summary.kpis.githubDeployments} via GitHub repos`}
          </p>
        </div>

        <div
          role="group"
          aria-label="Chart breakdown"
          className="inline-flex rounded-lg border border-sf-line bg-sf-inset p-0.5"
        >
          {(
            [
              { id: "status" as const, label: "Status" },
              { id: "origin" as const, label: "Origin" },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setMode(opt.id)}
              className={`h-6.5 cursor-pointer rounded-md px-2.5 text-xs font-medium transition-colors ${
                mode === opt.id
                  ? "bg-sf-elevated text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 h-56 w-full">
        {!hasAny ? (
          <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-sf-line bg-sf-inset/40 px-4 text-center">
            <p className="text-xs font-medium text-foreground">
              No deployments recorded in this window
            </p>
            <p className="mt-1 max-w-xs text-xs text-muted-foreground">
              Only deployments for added project GitHub repos and deployments launched
              from Stepfield appear here.
            </p>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} barCategoryGap="24%">
              <CartesianGrid stroke="var(--sf-line)" vertical={false} />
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
                width={28}
              />
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              {mode === "status" ? (
                <>
                  <Bar
                    dataKey="ready"
                    name="Ready"
                    stackId="dep"
                    fill="var(--status-ok)"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="building"
                    name="Building"
                    stackId="dep"
                    fill="var(--status-warn)"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="error"
                    name="Failed"
                    stackId="dep"
                    fill="var(--status-alert)"
                    radius={[4, 4, 0, 0]}
                  />
                </>
              ) : (
                <>
                  <Bar
                    dataKey="stepfield"
                    name="Stepfield deploy"
                    stackId="orig"
                    fill="var(--accent)"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey="github"
                    name="GitHub repo"
                    stackId="orig"
                    fill="var(--muted-foreground)"
                    radius={[4, 4, 0, 0]}
                  />
                </>
              )}
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    </Card>
  );
}

type SignalTab = "traffic" | "errors" | "email" | "spend";

export function SignalsAnalyticsCard({
  summary,
  connectionsHref,
  onLinkService,
}: {
  summary: AnalyticsSummary;
  connectionsHref: string;
  onLinkService?: () => void;
}) {
  const [tab, setTab] = useState<SignalTab>("traffic");

  const hasTraffic =
    summary.connectedSignals.traffic.length > 0 && summary.kpis.pageviews !== null;
  const hasErrors =
    (summary.connectedSignals.errors.length > 0 ||
      summary.connectedSignals.uptime.length > 0) &&
    (summary.kpis.errorEvents !== null || summary.kpis.uptimePct !== null);
  const hasEmail =
    summary.connectedSignals.email.length > 0 && summary.kpis.emailsDelivered !== null;
  const hasSpend = summary.series.spendByProvider.length > 0;

  const emptyConnect = (title: string, desc: string, ctaLabel: string) => (
    <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-sf-line bg-sf-inset/40 px-4 text-center">
      <p className="text-xs font-medium text-foreground">{title}</p>
      <p className="mt-1 max-w-sm text-xs/relaxed text-muted-foreground">{desc}</p>
      <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
        {onLinkService ? (
          <Button variant="secondary" size="xs" onClick={onLinkService}>
            <Plug className="size-3.5" aria-hidden />
            {ctaLabel}
          </Button>
        ) : (
          <Button asChild variant="secondary" size="xs">
            <WorkspaceLink href={connectionsHref}>
              <Plug className="size-3.5" aria-hidden />
              {ctaLabel}
            </WorkspaceLink>
          </Button>
        )}
      </div>
    </div>
  );

  return (
    <Card padding="default" className="flex flex-col justify-between border-sf-line bg-sf-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[14px] font-medium text-foreground">
            {summary.scope === "project" ? "Project signals" : "Connected signals"}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Live telemetry pulled from connected analytics, observability, email, and cloud accounts.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Analytics signal category"
          className="inline-flex rounded-lg border border-sf-line bg-sf-inset p-0.5"
        >
          {(
            [
              { id: "traffic" as const, label: "Traffic" },
              { id: "errors" as const, label: "Errors" },
              { id: "email" as const, label: "Email" },
              { id: "spend" as const, label: "Spend" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`h-6.5 cursor-pointer rounded-md px-2.5 text-xs font-medium transition-colors ${
                tab === t.id
                  ? "bg-sf-elevated text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-4 h-56 w-full">
        {tab === "traffic" ? (
          hasTraffic ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={summary.series.traffic}>
                <CartesianGrid stroke="var(--sf-line)" vertical={false} />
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
                  width={36}
                />
                <Tooltip contentStyle={TOOLTIP_STYLE} />
                <Area
                  type="monotone"
                  dataKey="pageviews"
                  name="Pageviews"
                  stroke="var(--accent)"
                  fill="var(--accent)"
                  fillOpacity={0.18}
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="visitors"
                  name="Unique visitors"
                  stroke="var(--status-ok)"
                  fill="var(--status-ok)"
                  fillOpacity={0.1}
                  strokeWidth={1.75}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            emptyConnect(
              summary.connectedSignals.traffic.length > 0
                ? "Waiting for PostHog / GA4 traffic samples"
                : "No web or product analytics connected",
              summary.scope === "project"
                ? "Link a PostHog project or Google Analytics 4 property on this project's Infra Board to stream project traffic."
                : "Connect PostHog or Google Analytics 4 to combine pageviews and unique visitors across all projects.",
              summary.scope === "project" ? "Link analytics service" : "Connect PostHog / GA4",
            )
          )
        ) : tab === "errors" ? (
          hasErrors ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={summary.series.errors} barCategoryGap="24%">
                <CartesianGrid stroke="var(--sf-line)" vertical={false} />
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
                <Tooltip contentStyle={TOOLTIP_STYLE} />
                <Bar
                  dataKey="errors"
                  name="Error events"
                  fill="var(--status-alert)"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            emptyConnect(
              summary.connectedSignals.errors.length > 0 ||
                summary.connectedSignals.uptime.length > 0
                ? "Waiting for Sentry / Better Stack telemetry"
                : "No error or uptime telemetry connected",
              summary.scope === "project"
                ? "Link a Sentry project or Better Stack monitor onto this project to isolate error trends and SLA availability."
                : "Connect Sentry and Better Stack to combine error spikes and uptime SLA across all projects.",
              summary.scope === "project" ? "Link observability" : "Connect Sentry / Better Stack",
            )
          )
        ) : tab === "email" ? (
          hasEmail ? (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={summary.series.email} barCategoryGap="24%">
                <CartesianGrid stroke="var(--sf-line)" vertical={false} />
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
                <Tooltip contentStyle={TOOLTIP_STYLE} />
                <Bar
                  dataKey="delivered"
                  name="Delivered"
                  stackId="mail"
                  fill="var(--status-ok)"
                  radius={[4, 4, 0, 0]}
                />
                <Bar
                  dataKey="bounced"
                  name="Bounced"
                  stackId="mail"
                  fill="var(--status-alert)"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            emptyConnect(
              "No transactional email telemetry yet",
              "Connect Resend and link your verified domain to track delivered emails and bounce rates alongside deploys.",
              summary.scope === "project" ? "Link Resend domain" : "Connect Resend",
            )
          )
        ) : hasSpend ? (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={summary.series.spendByProvider.map((r) => ({
                provider: r.provider,
                usd: Number((r.amountCents / 100).toFixed(2)),
              }))}
              barCategoryGap="28%"
            >
              <CartesianGrid stroke="var(--sf-line)" vertical={false} />
              <XAxis
                dataKey="provider"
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
                tickFormatter={(v) => `$${v}`}
                width={44}
              />
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              <Bar dataKey="usd" name="Spend (USD)" fill="var(--accent)" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          emptyConnect(
            "No spend snapshots recorded yet",
            "Connect Neon, Upstash, or billing-enabled providers and refresh analytics to meter spend across your accounts.",
            "Manage connections",
          )
        )}
      </div>
    </Card>
  );
}
