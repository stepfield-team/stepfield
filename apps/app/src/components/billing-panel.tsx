import { PLAN_ENTITLEMENTS, PLAN_TIERS, type PlanTier } from "@stepfield/contracts/billing";
import { Badge, Button } from "@stepfield/ui";
import { StepfieldMark } from "@stepfield/ui/logo";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import Buildings from "reicon-react/icons/Buildings";
import Check from "reicon-react/icons/Check";
import CreditCard from "reicon-react/icons/CreditCard";
import Crown from "reicon-react/icons/Crown";
import Folder from "reicon-react/icons/Folder";
import Plug from "reicon-react/icons/Plug";
import Pulse from "reicon-react/icons/Pulse";
import ShieldCheck from "reicon-react/icons/ShieldCheck";
import Users from "reicon-react/icons/Users";
import { BillingSkeleton } from "~/components/section-skeletons";
import { EmptyState } from "~/components/ui";
import { api } from "~/lib/api";

export type BillingSubTab = "overview" | "plan";
type PlanSectionTab = "usage" | "invoices";
type BillingCycle = "monthly" | "annual";

function formatDate(raw: string | null | undefined): string {
  if (!raw) return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatMembersLimit(val: number | null): string {
  return val === null ? "Unlimited" : `Up to ${val}`;
}

function formatSimpleLimit(val: number | null): string {
  return val === null ? "Unlimited" : `${val}`;
}

function renderInlineMeter(used: number, limit: number | null) {
  const pct =
    limit === null || limit === 0
      ? used > 0
        ? 12
        : 0
      : Math.min(100, Math.round((used / limit) * 100));
  const atLimit = limit !== null && used >= limit;
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-sf-chip">
      <div
        className={`h-full rounded-full transition-[width] duration-300 ${
          atLimit ? "bg-accent" : "bg-foreground/80"
        }`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

const PLAN_FEATURES: Record<PlanTier, { heading: string | null; items: string[] }> = {
  starter: {
    heading: null,
    items: [
      "Read-only Remote MCP (6 tools)",
      "AES-256-GCM credential vault",
      "GitHub, Vercel & Cloudflare DNS",
      "Live topology board & SSE logs",
    ],
  },
  pro: {
    heading: "Everything on Starter, plus:",
    items: [
      "Combined & project AI insights",
      "30-day logs & 90-day audit trail",
      "All 17 read-only providers",
    ],
  },
  team: {
    heading: "Everything on Pro, plus:",
    items: [
      "Per-workspace OAuth 2.1 MCP policies",
      "Unlimited orgs, projects & members",
      "365-day logs & audit retention",
    ],
  },
};

function InvoicesTable() {
  return (
    <div className="overflow-x-auto rounded-xl border border-sf-line bg-sf-panel">
      <table className="w-full min-w-130 text-left text-xs">
        <thead className="border-b border-sf-line bg-sf-inset/60 text-muted-foreground">
          <tr>
            <th className="px-4 py-2.5 font-medium">Date</th>
            <th className="px-4 py-2.5 font-medium">Type</th>
            <th className="px-4 py-2.5 font-medium">Amount</th>
            <th className="px-4 py-2.5 font-medium">Status</th>
            <th className="px-4 py-2.5 text-right font-medium">Invoice</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td
              colSpan={5}
              className="px-4 py-8 text-center text-xs text-muted-foreground"
            >
              No invoices yet
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export function BillingPanel({
  orgId,
  orgName,
  subTab,
  onSubTabChange,
  onViewMembers,
}: {
  orgId: string | undefined;
  orgName: string;
  subTab: BillingSubTab;
  onSubTabChange: (next: BillingSubTab) => void;
  onViewMembers?: () => void;
}) {
  const [planSectionTab, setPlanSectionTab] = useState<PlanSectionTab>("usage");
  const [billingCycle, setBillingCycle] = useState<BillingCycle>("annual");
  const plansSectionRef = useRef<HTMLDivElement>(null);

  const billing = useQuery({
    queryKey: ["billing", orgId],
    queryFn: () => api.getBilling(orgId),
    enabled: Boolean(orgId),
  });

  function scrollToPlans() {
    if (subTab !== "plan") {
      onSubTabChange("plan");
      window.setTimeout(() => {
        plansSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 60);
      return;
    }
    plansSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  if (billing.isLoading) {
    return <BillingSkeleton />;
  }

  if (billing.error || !billing.data) {
    return (
      <EmptyState
        title="Could not load billing summary"
        description={
          billing.error instanceof Error ? billing.error.message : "API unavailable."
        }
      />
    );
  }

  const data = billing.data;
  const usageRows = [
    {
      id: "orgs",
      label: "Organizations owned",
      icon: Buildings,
      used: data.usage.orgsOwned.used,
      limit: data.usage.orgsOwned.limit,
    },
    {
      id: "projects",
      label: "Projects",
      icon: Folder,
      used: data.usage.projects.used,
      limit: data.usage.projects.limit,
    },
    {
      id: "connections",
      label: "Connected providers",
      icon: Plug,
      used: data.usage.connections.used,
      limit: data.usage.connections.limit,
    },
    {
      id: "services",
      label: "Synced services",
      icon: Pulse,
      used: data.usage.services.used,
      limit: data.usage.services.limit,
    },
    {
      id: "members",
      label: "Members",
      icon: Users,
      used: data.usage.members.used,
      limit: data.usage.members.limit,
    },
  ];

  return (
    <div className="space-y-5">
      {/* Sub-tabs: Overview | Plan */}
      <div
        role="tablist"
        aria-label="Billing sections"
        className="inline-flex items-center rounded-xl border border-sf-line bg-sf-inset p-0.5"
      >
        {(
          [
            { id: "overview" as const, label: "Overview" },
            { id: "plan" as const, label: "Plan" },
          ] as const
        ).map((t) => {
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onSubTabChange(t.id)}
              className={`h-8 cursor-pointer rounded-[10px] px-3 text-xs font-medium transition-colors ${
                active
                  ? "bg-sf-elevated text-foreground ring-1 ring-sf-line-strong"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {subTab === "overview" ? (
        <div className="space-y-4">
          {/* Summary cards */}
          <div className="grid gap-3.5 md:grid-cols-2">
            <div className="flex flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-5">
              <div>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <CreditCard size={14} aria-hidden />
                  <span>Plan</span>
                </div>
                <p className="mt-2.5 text-xl font-medium tracking-[-0.02em] text-foreground">
                  {data.planName} plan
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {data.currentPeriodEnd
                    ? `Next bill on ${formatDate(data.currentPeriodEnd)}`
                    : data.plan === "starter"
                      ? "Free tier · no renewal date"
                      : `Status: ${data.status}`}
                </p>

                <div className="mt-4 space-y-3">
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">Projects</span>
                      <span className="font-mono tabular-nums text-foreground">
                        {data.usage.projects.used} of{" "}
                        {data.usage.projects.limit === null ? "∞" : data.usage.projects.limit}
                      </span>
                    </div>
                    {renderInlineMeter(data.usage.projects.used, data.usage.projects.limit)}
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">Providers</span>
                      <span className="font-mono tabular-nums text-foreground">
                        {data.usage.connections.used} of{" "}
                        {data.usage.connections.limit === null
                          ? "∞"
                          : data.usage.connections.limit}
                      </span>
                    </div>
                    {renderInlineMeter(
                      data.usage.connections.used,
                      data.usage.connections.limit,
                    )}
                  </div>
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => onSubTabChange("plan")}>
                  View plan
                </Button>
                <button
                  type="button"
                  onClick={scrollToPlans}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-foreground px-3 text-xs font-medium text-background transition-opacity hover:opacity-90"
                >
                  <Crown
                    size={13}
                    weight="Filled"
                    className="text-[#d98a1c]"
                    aria-hidden
                  />
                  <span>{data.planName === "Team" ? "View plans" : "Upgrade plan"}</span>
                </button>
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-5">
              <div>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <ShieldCheck size={14} aria-hidden />
                  <span>Included limits</span>
                </div>
                <p className="mt-2.5 text-xl font-medium tracking-[-0.02em] text-foreground">
                  {data.entitlements.logRetentionDays}-day retention
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Shared by everyone in {orgName}
                </p>

                <dl className="mt-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <dt className="text-muted-foreground">Organizations owned</dt>
                    <dd className="font-mono tabular-nums text-foreground">
                      {data.usage.orgsOwned.used} of{" "}
                      {data.usage.orgsOwned.limit === null
                        ? "∞"
                        : data.usage.orgsOwned.limit}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-muted-foreground">Synced services</dt>
                    <dd className="font-mono tabular-nums text-foreground">
                      {data.usage.services.used} of{" "}
                      {data.usage.services.limit === null
                        ? "∞"
                        : data.usage.services.limit}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-muted-foreground">Members</dt>
                    <dd className="font-mono tabular-nums text-foreground">
                      {data.usage.members.used} of{" "}
                      {data.usage.members.limit === null ? "∞" : data.usage.members.limit}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between">
                    <dt className="text-muted-foreground">Audit retention</dt>
                    <dd className="font-mono tabular-nums text-foreground">
                      {data.entitlements.auditRetentionDays} days
                    </dd>
                  </div>
                </dl>
              </div>

              {onViewMembers ? (
                <div className="mt-5">
                  <Button variant="secondary" size="sm" onClick={onViewMembers}>
                    View members
                  </Button>
                </div>
              ) : null}
            </div>
          </div>

          {/* Payment method strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sf-line bg-sf-panel px-5 py-4">
            <div className="flex items-center gap-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-sf-line bg-sf-inset text-muted-foreground">
                <CreditCard size={15} aria-hidden />
              </span>
              <div>
                <p className="text-[13px] font-medium text-foreground">
                  No payment method on file
                </p>
                <p className="text-xs text-muted-foreground">
                  Self-serve Stripe checkout will connect directly to Pro and Team plans.
                </p>
              </div>
            </div>
            <Button variant="secondary" size="sm" disabled>
              Coming soon
            </Button>
          </div>

          {/* Latest invoices */}
          <div>
            <h3 className="mb-2.5 text-[14px] font-medium text-foreground">
              Latest invoices
            </h3>
            <InvoicesTable />
          </div>
        </div>
      ) : (
        /* Plan sub-tab: Plan summary card + Usage/Invoices toggle + Reference-styled Plans cards */
        <div className="space-y-6">
          <div className="rounded-xl border border-sf-line bg-sf-panel p-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-sf-line bg-sf-elevated text-foreground">
                  <StepfieldMark size={18} />
                </span>
                <div>
                  <h3 className="text-[16px] font-medium text-foreground">
                    {data.planName} plan
                  </h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {PLAN_ENTITLEMENTS[data.plan].tagline}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={scrollToPlans}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-foreground px-3 text-xs font-medium text-background transition-opacity hover:opacity-90"
              >
                <Crown
                  size={13}
                  weight="Filled"
                  className="text-[#d98a1c]"
                  aria-hidden
                />
                <span>{data.planName === "Team" ? "Compare plans" : "Upgrade plan"}</span>
              </button>
            </div>

            <div className="my-4 h-px bg-sf-line" />

            <div className="grid gap-4 text-xs sm:grid-cols-3">
              <div>
                <p className="text-muted-foreground">Current status</p>
                <p className="mt-1 font-medium capitalize text-foreground">{data.status}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Billing cycle</p>
                <p className="mt-1 font-medium text-foreground">
                  {data.currentPeriodEnd
                    ? `Renews ${formatDate(data.currentPeriodEnd)}`
                    : "Free forever"}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Audit retention</p>
                <p className="mt-1 font-medium tabular-nums text-foreground">
                  {data.entitlements.auditRetentionDays} days
                </p>
              </div>
            </div>
          </div>

          {/* Usage / Invoices section */}
          <div>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[15px] font-medium text-foreground">
                {planSectionTab === "usage" ? "Usage in this plan" : "Invoices"}
              </h3>
              <div className="inline-flex items-center rounded-xl border border-sf-line bg-sf-inset p-0.5">
                {(
                  [
                    { id: "usage" as const, label: "Usage" },
                    { id: "invoices" as const, label: "Invoices" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPlanSectionTab(opt.id)}
                    className={`h-7 cursor-pointer rounded-[10px] px-3 text-xs font-medium transition-colors ${
                      planSectionTab === opt.id
                        ? "bg-sf-elevated text-foreground ring-1 ring-sf-line-strong"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {planSectionTab === "usage" ? (
              <div className="overflow-x-auto rounded-xl border border-sf-line bg-sf-panel">
                <table className="w-full min-w-140 text-left text-[13px]">
                  <thead className="border-b border-sf-line bg-sf-inset/60 text-xs text-muted-foreground">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Name</th>
                      <th className="px-4 py-2.5 font-medium">Quota</th>
                      <th className="px-4 py-2.5 font-medium">Usage</th>
                      <th className="px-4 py-2.5 font-medium">Remaining quota</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-sf-line">
                    {usageRows.map((row) => {
                      const RowIcon = row.icon;
                      const pct =
                        row.limit === null || row.limit === 0
                          ? 0
                          : Math.min(100, (row.used / row.limit) * 100);
                      const remaining =
                        row.limit === null
                          ? "Unlimited"
                          : Math.max(0, row.limit - row.used);
                      return (
                        <tr key={row.id} className="hover:bg-sf-hover">
                          <td className="px-4 py-3">
                            <span className="inline-flex items-center gap-2.5 font-medium text-foreground">
                              <RowIcon
                                size={15}
                                className="shrink-0 text-muted-foreground"
                                aria-hidden
                              />
                              {row.label}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-mono tabular-nums text-foreground">
                            {row.limit === null ? "Unlimited" : row.limit}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex min-w-44 items-center gap-3">
                              <div className="flex-1">
                                {renderInlineMeter(row.used, row.limit)}
                              </div>
                              <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
                                {row.limit === null
                                  ? `${row.used} used`
                                  : `${pct.toFixed(2)}% used`}
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono tabular-nums text-foreground">
                            {remaining}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <InvoicesTable />
            )}
          </div>

          {/* Plans section — unified 3-column comparison matching reference */}
          <div ref={plansSectionRef} className="scroll-mt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[15px] font-medium text-foreground">Plans</h3>
              <p className="text-xs text-muted-foreground">
                Self-serve Stripe checkout will connect directly to these tiers.
              </p>
            </div>

            <div className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
              <div className="grid divide-y divide-sf-line md:grid-cols-3 md:divide-x md:divide-y-0">
                {PLAN_TIERS.map((tierId: PlanTier) => {
                  const tier = PLAN_ENTITLEMENTS[tierId];
                  const isCurrent = data.plan === tier.id;
                  const isRecommended = tier.id === "pro";
                  const isPaid = tier.monthlyPriceUsd > 0;
                  const displayPrice =
                    billingCycle === "annual" ? tier.yearlyPriceUsd : tier.monthlyPriceUsd;
                  const features = PLAN_FEATURES[tier.id];

                  return (
                    <div key={tier.id} className="flex flex-col p-5">
                      {/* Header */}
                      <div className="flex items-center gap-2">
                        <h4 className="text-[16px] font-medium tracking-[-0.015em] text-foreground">
                          {tier.name}
                        </h4>
                        {isRecommended ? (
                          <span className="inline-flex h-5 items-center rounded-md bg-foreground px-2 text-xs font-medium text-background">
                            Recommended
                          </span>
                        ) : null}
                      </div>

                      <p className="mt-1.5 min-h-9 text-xs/relaxed text-muted-foreground">
                        {tier.tagline}
                      </p>

                      {/* Cycle toggle or Free forever label */}
                      <div className="mt-4 flex h-7 items-center">
                        {isPaid ? (
                          <div className="inline-flex items-center rounded-lg border border-sf-line bg-sf-inset p-0.5">
                            {(
                              [
                                { id: "monthly" as const, label: "Monthly" },
                                { id: "annual" as const, label: "Annual (Save 20%)" },
                              ] as const
                            ).map((opt) => {
                              const active = billingCycle === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  aria-pressed={active}
                                  onClick={() => setBillingCycle(opt.id)}
                                  className={`h-6 cursor-pointer rounded-md px-2 text-xs font-medium whitespace-nowrap transition-colors ${
                                    active
                                      ? "bg-sf-elevated text-foreground ring-1 ring-sf-line-strong"
                                      : "text-muted-foreground hover:text-foreground"
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">Free forever</span>
                        )}
                      </div>

                      {/* Price */}
                      <div className="mt-4 flex flex-wrap items-baseline gap-2">
                        <span className="text-[28px] leading-none font-medium tracking-[-0.03em] tabular-nums text-foreground">
                          ${displayPrice}
                        </span>
                        {isPaid ? (
                          <>
                            <span className="text-xs text-muted-foreground">/mo</span>
                            <Badge variant="accent" size="sm">
                              per org
                            </Badge>
                          </>
                        ) : null}
                      </div>

                      {/* Quota spec table */}
                      <dl className="mt-4 divide-y divide-sf-line border-t border-b border-sf-line text-xs">
                        <div className="flex items-center justify-between py-2">
                          <dt className="text-muted-foreground">Members</dt>
                          <dd className="font-medium tabular-nums text-foreground">
                            {formatMembersLimit(tier.maxMembersPerOrg)}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between py-2">
                          <dt className="text-muted-foreground">Organizations</dt>
                          <dd className="font-medium tabular-nums text-foreground">
                            {formatSimpleLimit(tier.maxOrgsPerOwner)}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between py-2">
                          <dt className="text-muted-foreground">Projects</dt>
                          <dd className="font-medium tabular-nums text-foreground">
                            {formatSimpleLimit(tier.maxProjectsPerOrg)}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between py-2">
                          <dt className="text-muted-foreground">Providers</dt>
                          <dd className="font-medium tabular-nums text-foreground">
                            {formatSimpleLimit(tier.maxConnectionsPerOrg)}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between py-2">
                          <dt className="text-muted-foreground">Synced services</dt>
                          <dd className="font-medium tabular-nums text-foreground">
                            {formatSimpleLimit(tier.maxServicesPerOrg)}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between py-2">
                          <dt className="text-muted-foreground">Retention (logs / audit)</dt>
                          <dd className="font-medium tabular-nums text-foreground">
                            {tier.logRetentionDays === tier.auditRetentionDays
                              ? `${tier.logRetentionDays}d`
                              : `${tier.logRetentionDays}d / ${tier.auditRetentionDays}d`}
                          </dd>
                        </div>
                      </dl>

                      {/* Action button */}
                      <div className="mt-4">
                        {isCurrent ? (
                          <button
                            type="button"
                            disabled
                            className="flex h-9 w-full cursor-not-allowed items-center justify-center rounded-lg border border-sf-line bg-sf-elevated text-xs font-medium text-muted-foreground"
                          >
                            Current plan
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled
                            title="Self-serve checkout coming soon"
                            className="flex h-9 w-full cursor-not-allowed items-center justify-center gap-1.5 rounded-lg bg-foreground text-xs font-medium text-background opacity-85"
                          >
                            <Crown
                              size={13}
                              weight="Filled"
                              className="text-[#d98a1c]"
                              aria-hidden
                            />
                            <span>Upgrade to {tier.name}</span>
                          </button>
                        )}
                      </div>

                      {/* Feature checklist */}
                      <div className="mt-5 flex-1 border-t border-sf-line pt-4">
                        {features.heading ? (
                          <p className="mb-2.5 text-xs font-medium text-foreground">
                            {features.heading}
                          </p>
                        ) : null}
                        <ul className="space-y-2 text-xs text-muted-foreground">
                          {features.items.map((item) => (
                            <li key={item} className="flex items-start gap-2">
                              <Check
                                size={13}
                                className="mt-0.5 shrink-0 text-foreground/75"
                                aria-hidden
                              />
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Included on every plan strip */}
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-sf-line bg-sf-inset/50 px-5 py-3 text-xs">
                <span className="font-medium text-foreground">On every plan</span>
                {[
                  "Zero hosting migration",
                  "Strictly read-only scopes",
                  "Zero env-var reads",
                  "Append-only audit log",
                ].map((perk) => (
                  <span key={perk} className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <Check size={12} className="shrink-0 text-foreground/70" aria-hidden />
                    <span>{perk}</span>
                  </span>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
