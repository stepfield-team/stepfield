import { Badge, Button, Card, Tooltip as UiTooltip, TooltipContent, TooltipTrigger, toast } from "@stepfield/ui";
import { StepfieldMark } from "@stepfield/ui/logo";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, ArrowUpRight, RefreshCw } from "lucide-react";
import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ProjectFilter } from "~/components/project-filter";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { SpendChartSkeleton } from "~/components/section-skeletons";
import { EmptyState, formatRelative } from "~/components/ui";
import { WorkspaceLink } from "~/components/workspace-link";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";
import { buildWorkspacePath } from "~/lib/workspace-routes";

export const Route = createFileRoute("/spend")({
  component: SpendPage,
});

function formatUsd(cents: number): string {
  const dollars = cents / 100;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: dollars % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(dollars);
}

function tierBadgeVariant(tier: string): "accent" | "neutral" {
  return tier === "paid" || tier === "usage" ? "accent" : "neutral";
}

export function SpendPage() {
  const queryClient = useQueryClient();
  const { data: session } = authClient.useSession();
  const { data: orgs } = authClient.useListOrganizations();
  const orgId = session?.session?.activeOrganizationId ?? undefined;
  const activeSlug = orgs?.find((o) => o.id === orgId)?.slug ?? "";
  const [projectId, setProjectId] = useState("");

  const wsHref = (section: string) =>
    activeSlug ? buildWorkspacePath(activeSlug, section) : `/${section}`;

  const spend = useQuery({
    queryKey: ["spend", orgId, projectId],
    queryFn: () => api.listSpend(orgId, projectId || null),
    enabled: Boolean(session?.user && orgId),
  });

  const refreshMutation = useMutation({
    mutationFn: () => api.refreshSpend(orgId),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["spend", orgId] });
      toast.success("Account plans & spend synced", {
        description: `Refreshed ${res.updated} connected provider billing snapshot${res.updated === 1 ? "" : "s"}.`,
      });
    },
    onError: (err) => {
      toast.error("Could not refresh spend", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

  const stepfieldPlan = spend.data?.stepfieldPlan;
  const accounts = spend.data?.connectedAccounts ?? [];
  const summary = spend.data?.summary;

  const totalCents = summary?.totalMonthlyCents ?? 0;
  const baseCents = summary?.baseMonthlyCents ?? 0;
  const overageCents = summary?.overageCents ?? 0;
  const overageCount = summary?.overageProvidersCount ?? 0;

  const paidCount =
    accounts.filter((a) => a.planTier === "paid" || a.planTier === "usage").length +
    (stepfieldPlan && stepfieldPlan.plan !== "starter" ? 1 : 0);
  const freeCount =
    accounts.filter((a) => a.planTier === "free").length +
    (stepfieldPlan && stepfieldPlan.plan === "starter" ? 1 : 0);
  const selfHostedCount = accounts.filter((a) => a.planTier === "self_hosted").length;

  const chartData = [
    ...(!projectId && stepfieldPlan
      ? [
          {
            name: "Stepfield",
            base: Number((stepfieldPlan.monthlyEquivalentCents / 100).toFixed(2)),
            usage: 0,
          },
        ]
      : []),
    ...accounts
      .filter((a) => a.amountCents > 0 || a.overageCents > 0)
      .map((a) => ({
        name: a.provider.replaceAll("_", " "),
        base: Number((a.baseMonthlyCents / 100).toFixed(2)),
        usage: Number((Math.max(a.usageCents, a.overageCents) / 100).toFixed(2)),
      })),
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sf-line pb-3.5">
        <div className="min-w-0">
          <h1 className="text-[18px]/tight font-semibold tracking-[-0.02em] text-foreground">
            Spend &amp; Plans
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Detected plans, base subscriptions, and metered overages across your connected cloud accounts and Stepfield.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ProjectFilter
            orgId={orgId}
            value={projectId}
            onChange={setProjectId}
            size="sm"
            className="w-44"
          />
          <UiTooltip>
            <TooltipTrigger asChild>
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
                Sync plans
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              Re-detect connected account plans, upgrades, and usage overages
            </TooltipContent>
          </UiTooltip>
        </div>
      </div>

      {spend.isLoading ? (
        <SpendChartSkeleton />
      ) : (
        <>
          {/* 4-Card KPI Strip */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Card padding="compact" className="rounded-xl border-sf-line bg-sf-panel">
              <p className="text-xs text-muted-foreground">Monthly run-rate</p>
              <p className="mt-1.5 font-mono text-2xl font-medium tabular-nums text-foreground">
                {formatUsd(totalCents)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {projectId ? "Attributed to project" : "Includes Stepfield + cloud"}
              </p>
            </Card>

            <Card padding="compact" className="rounded-xl border-sf-line bg-sf-panel">
              <p className="text-xs text-muted-foreground">Fixed plan fees</p>
              <p className="mt-1.5 font-mono text-2xl font-medium tabular-nums text-foreground">
                {formatUsd(baseCents)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Base subscriptions / mo
              </p>
            </Card>

            <Card padding="compact" className="rounded-xl border-sf-line bg-sf-panel">
              <p className="text-xs text-muted-foreground">Overages &amp; metered</p>
              <p
                className={`mt-1.5 font-mono text-2xl font-medium tabular-nums ${
                  overageCents > 0 ? "text-accent-ink" : "text-foreground"
                }`}
              >
                {formatUsd(overageCents)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {overageCount > 0
                  ? `${overageCount} provider${overageCount === 1 ? "" : "s"} above allowance`
                  : "No overage charges"}
              </p>
            </Card>

            <Card padding="compact" className="rounded-xl border-sf-line bg-sf-panel">
              <p className="text-xs text-muted-foreground">Tracked accounts</p>
              <p className="mt-1.5 font-mono text-2xl font-medium tabular-nums text-foreground">
                {accounts.length + (stepfieldPlan ? 1 : 0)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {paidCount} paid · {freeCount} free
                {selfHostedCount > 0 ? ` · ${selfHostedCount} self-hosted` : ""}
              </p>
            </Card>
          </div>

          {/* Accounts & Plans Breakdown Table */}
          <div className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sf-line px-4 py-3">
              <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-foreground">
                Active plans &amp; overages
              </h2>
              <WorkspaceLink
                href={wsHref("connections")}
                className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
              >
                Connections
                <ArrowUpRight className="size-3" aria-hidden />
              </WorkspaceLink>
            </div>

            {accounts.length === 0 && !stepfieldPlan ? (
              <div className="p-6">
                <EmptyState
                  title="No connected providers yet"
                  description="Connect Vercel, Neon, Railway, Render, Supabase, Upstash, or Coolify to automatically detect account plans, monthly fees, and overages."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[13px]">
                  <thead className="border-b border-sf-line bg-sf-inset/60 text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Account</th>
                      <th className="px-4 py-2.5 font-medium">Detected plan</th>
                      <th className="px-4 py-2.5 font-medium">Base / mo</th>
                      <th className="px-4 py-2.5 font-medium">Usage &amp; overages</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 text-right font-medium">Total / mo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-sf-line">
                    {/* Stepfield's own active subscription */}
                    {stepfieldPlan && !projectId ? (
                      <tr className="bg-sf-inset/25 hover:bg-sf-hover">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-sf-line bg-sf-panel">
                              <StepfieldMark size={15} />
                            </span>
                            <div className="min-w-0">
                              <div className="font-medium text-foreground">Stepfield</div>
                              <div className="text-xs text-muted-foreground">
                                Workspace subscription
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge
                              variant={stepfieldPlan.plan === "starter" ? "neutral" : "accent"}
                              size="sm"
                            >
                              {stepfieldPlan.planName}
                              {stepfieldPlan.billingCycle
                                ? ` · ${stepfieldPlan.billingCycle}`
                                : ""}
                            </Badge>
                            {stepfieldPlan.isTrialing ? (
                              <Badge variant="neutral" size="sm">
                                7-day trial
                              </Badge>
                            ) : null}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-xs tabular-nums text-foreground">
                          {formatUsd(stepfieldPlan.monthlyEquivalentCents)}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          Hard log cap — $0 surprise overages
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <WorkspaceLink
                            href={wsHref("billing")}
                            className="inline-flex items-center gap-1 font-medium text-foreground hover:text-accent"
                          >
                            Manage plan
                            <ArrowUpRight className="size-3" aria-hidden />
                          </WorkspaceLink>
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-xs font-medium tabular-nums text-foreground">
                          {formatUsd(stepfieldPlan.monthlyEquivalentCents)}
                        </td>
                      </tr>
                    ) : null}

                    {/* Connected 3rd-party cloud accounts */}
                    {accounts.map((acc) => {
                      const hasOverage = acc.overageCents > 0;
                      return (
                        <tr key={acc.connectionId} className="hover:bg-sf-hover">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2.5">
                              <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg border border-sf-line bg-sf-inset text-foreground">
                                <BrandMark
                                  id={acc.provider as BrandMarkId}
                                  className="size-4"
                                />
                              </span>
                              <div className="min-w-0">
                                <div className="truncate font-medium text-foreground">
                                  {acc.displayName}
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  {acc.recordedAt
                                    ? `Updated ${formatRelative(acc.recordedAt)}`
                                    : "Click Sync plans to detect"}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <Badge variant={tierBadgeVariant(acc.planTier)} size="sm">
                              {acc.planName}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 font-mono text-xs tabular-nums text-foreground">
                            {formatUsd(acc.baseMonthlyCents)}
                          </td>
                          <td className="px-4 py-3 text-xs">
                            {hasOverage ? (
                              <span className="inline-flex items-center gap-1.5 font-mono font-medium tabular-nums text-accent-ink">
                                <AlertTriangle className="size-3.5" aria-hidden />
                                +{formatUsd(acc.overageCents)} overage
                              </span>
                            ) : acc.usageCents > 0 ? (
                              <span className="font-mono tabular-nums text-foreground">
                                {formatUsd(acc.usageCents)} metered
                              </span>
                            ) : (
                              <span className="text-muted-foreground">$0</span>
                            )}
                            {acc.meters.length > 0 ? (
                              <div className="mt-1 flex flex-wrap gap-1.5">
                                {acc.meters.slice(0, 2).map((m) => (
                                  <span
                                    key={m.label}
                                    className={`rounded border px-1.5 py-0.5 font-mono text-[12px]/none ${
                                      m.overage
                                        ? "border-accent/40 bg-accent/10 text-accent-ink"
                                        : "border-sf-line bg-sf-inset text-muted-foreground"
                                    }`}
                                  >
                                    {m.label}: {m.used}
                                    {m.limit ? ` / ${m.limit}` : ""}
                                  </span>
                                ))}
                              </div>
                            ) : null}
                          </td>
                          <td className="max-w-56 px-4 py-3 text-xs text-muted-foreground">
                            <span className="line-clamp-2">
                              {acc.statusNote ?? "Plan synced automatically"}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs font-medium tabular-nums text-foreground">
                            {formatUsd(acc.amountCents)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Cost Split Chart (when any monthly spend > $0) */}
          {chartData.some((d) => d.base > 0 || d.usage > 0) ? (
            <div className="rounded-xl border border-sf-line bg-sf-panel p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[14px] font-semibold tracking-[-0.015em] text-foreground">
                    Monthly cost split
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Fixed plan subscriptions vs metered usage &amp; overages
                  </p>
                </div>
                <div className="flex items-center gap-4 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-2 rounded-full bg-foreground/80" aria-hidden />
                    Base plan
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-2 rounded-full bg-accent" aria-hidden />
                    Usage / overage
                  </span>
                </div>
              </div>
              <div className="mt-5 h-56 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <CartesianGrid stroke="var(--sf-line)" vertical={false} />
                    <XAxis dataKey="name" stroke="var(--muted-foreground)" fontSize={12} />
                    <YAxis
                      stroke="var(--muted-foreground)"
                      fontSize={12}
                      tickFormatter={(v) => `$${v}`}
                    />
                    <Tooltip
                      contentStyle={{
                        background: "var(--sf-popover)",
                        border: "1px solid var(--sf-line-strong)",
                        borderRadius: 10,
                        color: "var(--foreground)",
                        fontSize: 12,
                      }}
                    />
                    <Bar dataKey="base" name="Base plan" stackId="a" fill="var(--foreground)" radius={[0, 0, 0, 0]} />
                    <Bar dataKey="usage" name="Usage / overage" stackId="a" fill="var(--accent)" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
