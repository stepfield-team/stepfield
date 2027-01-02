import { MCP_TOOL_CATALOG } from "@stepfield/contracts";
import {
  PLAN_ENTITLEMENTS,
  PLAN_RANK,
  PLAN_TIERS,
  classifyPlanTransition,
  type BillingCycle,
  type BillingInvoice,
  type PaidPlanTier,
  type PlanTier,
  type ScheduledPlanChange,
} from "@stepfield/contracts/billing";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  SegmentedTabs,
  Skeleton,
  toast,
} from "@stepfield/ui";
import { StepfieldMark } from "@stepfield/ui/logo";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Loader2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import Buildings from "reicon-react/icons/Buildings";
import Check from "reicon-react/icons/Check";
import CreditCard from "reicon-react/icons/CreditCard";
import Crown from "reicon-react/icons/Crown";
import DocumentText from "reicon-react/icons/DocumentText";
import Folder from "reicon-react/icons/Folder";
import Plug from "reicon-react/icons/Plug";
import Pulse from "reicon-react/icons/Pulse";
import ShieldCheck from "reicon-react/icons/ShieldCheck";
import Users from "reicon-react/icons/Users";
import { BillingSkeleton } from "~/components/section-skeletons";
import { EmptyState, StatusPill } from "~/components/ui";
import {
  UpgradeCelebrationDialog,
  type UpgradeDialogPhase,
} from "~/components/upgrade-celebration-dialog";
import { api } from "~/lib/api";
import { CONSOLE_CONFIG } from "~/lib/config";

export type BillingSubTab = "overview" | "plan";
type PlanSectionTab = "usage" | "invoices";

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

function formatCurrency(amountCents: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency.toUpperCase() || "USD",
    }).format(amountCents / 100);
  } catch {
    return `${currency.toUpperCase()} ${(amountCents / 100).toFixed(2)}`;
  }
}

function formatMembersLimit(val: number | null): string {
  return val === null ? "Unlimited" : `Up to ${val}`;
}

function formatSimpleLimit(val: number | null): string {
  if (val === null) return "Unlimited";
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(val % 1_000_000 === 0 ? 0 : 1)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(val % 1_000 === 0 ? 0 : 1)}K`;
  return `${val}`;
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
      "50 AI credits/month (7-day chat history)",
      "Up to 250K logs/month (7-day retention)",
      `Read-only Remote MCP (${MCP_TOOL_CATALOG.length} tools)`,
      "AES-256-GCM credential vault & live board",
    ],
  },
  pro: {
    heading: "Everything on Starter, plus:",
    items: [
      "1,000 AI credits/month (all models, 90d history)",
      "Up to 5M logs/month (30-day retention)",
      "All 18 read-only cloud providers",
      "90-day append-only audit trail",
    ],
  },
  team: {
    heading: "Everything on Pro, plus:",
    items: [
      "5,000 pooled AI credits/month (365d history)",
      "Up to 25M logs/month (1-year retention)",
      "Per-workspace OAuth 2.1 MCP policies",
      "Unlimited orgs, projects & members",
    ],
  },
};

function InvoicesTable({ invoices }: { invoices: readonly BillingInvoice[] }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-sf-line bg-sf-panel">
      <table className="w-full min-w-130 text-left text-xs">
        <thead className="border-b border-sf-line bg-sf-inset/60 text-muted-foreground">
          <tr>
            <th className="px-4 py-2.5 font-medium">Date</th>
            <th className="px-4 py-2.5 font-medium">Plan</th>
            <th className="px-4 py-2.5 font-medium">Amount</th>
            <th className="px-4 py-2.5 font-medium">Status</th>
            <th className="px-4 py-2.5 text-right font-medium">Receipt</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-sf-line">
          {invoices.length === 0 ? (
            <tr>
              <td
                colSpan={5}
                className="px-4 py-8 text-center text-xs text-muted-foreground"
              >
                No invoices yet
              </td>
            </tr>
          ) : (
            invoices.map((inv) => {
              const planLabel = inv.plan ? PLAN_ENTITLEMENTS[inv.plan].name : "Subscription";
              const cycleLabel =
                inv.billingCycle === "annual"
                  ? "Annual"
                  : inv.billingCycle === "monthly"
                    ? "Monthly"
                    : null;
              const pillStatus =
                inv.status === "succeeded"
                  ? "healthy"
                  : inv.status === "failed"
                    ? "error"
                    : inv.status === "refunded"
                      ? "canceled"
                      : "building";
              const pillLabel =
                inv.status === "succeeded"
                  ? "Paid"
                  : inv.status === "failed"
                    ? "Failed"
                    : inv.status === "refunded"
                      ? "Refunded"
                      : inv.status === "processing"
                        ? "Processing"
                        : "Pending";
              return (
                <tr key={inv.id} className="hover:bg-sf-hover">
                  <td className="px-4 py-3 font-mono tabular-nums text-foreground">
                    {formatDate(inv.paidAt ?? inv.createdAt)}
                  </td>
                  <td className="px-4 py-3 text-foreground">
                    <span className="font-medium">{planLabel}</span>
                    {cycleLabel ? (
                      <span className="ml-1.5 text-muted-foreground">· {cycleLabel}</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-foreground">
                    {formatCurrency(inv.amountCents, inv.currency)}
                  </td>
                  <td className="px-4 py-3">
                    <StatusPill status={pillStatus} label={pillLabel} />
                  </td>
                  <td className="px-4 py-3 text-right">
                    {inv.invoiceUrl ? (
                      <a
                        href={inv.invoiceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-foreground underline decoration-foreground/30 underline-offset-4 transition-colors hover:decoration-foreground"
                      >
                        Receipt
                        <ExternalLink className="size-3" aria-hidden />
                      </a>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}

function cleanCheckoutQueryParams() {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  for (const key of [
    "checkout",
    "targetPlan",
    "cycle",
    "subscription_id",
    "payment_id",
    "session_id",
    "status",
    "email",
  ]) {
    url.searchParams.delete(key);
  }
  const next = `${url.pathname}${url.search}${url.hash}`;
  window.history.replaceState({}, "", next);
}

function ScheduledChangeNotice({
  scheduledChange,
  currentPlanName,
  canManage,
  isCancelling,
  onCancel,
}: {
  scheduledChange: ScheduledPlanChange;
  currentPlanName: string;
  canManage: boolean;
  isCancelling: boolean;
  onCancel: () => void;
}) {
  const targetName = PLAN_ENTITLEMENTS[scheduledChange.plan].name;
  const cycleText =
    scheduledChange.billingCycle === "annual"
      ? "Annual"
      : scheduledChange.billingCycle === "monthly"
        ? "Monthly"
        : null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sf-line bg-sf-inset/70 px-4 py-3 text-xs">
      <div className="space-y-0.5">
        <p className="font-medium text-foreground">
          Scheduled switch to {targetName}
          {cycleText ? ` (${cycleText})` : ""} on {formatDate(scheduledChange.effectiveAt)}
        </p>
        <p className="text-muted-foreground">
          No charge today. Your current {currentPlanName} limits stay active until then.
        </p>
      </div>
      {canManage ? (
        <Button
          variant="secondary"
          size="sm"
          disabled={isCancelling}
          onClick={onCancel}
        >
          {isCancelling ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
          ) : null}
          Cancel scheduled change
        </Button>
      ) : null}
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
  const queryClient = useQueryClient();
  const [planSectionTab, setPlanSectionTab] = useState<PlanSectionTab>("usage");
  const [billingCycle, setBillingCycle] = useState<BillingCycle>("annual");
  const plansSectionRef = useRef<HTMLDivElement>(null);

  const [pendingChangeTarget, setPendingChangeTarget] = useState<{
    plan: PaidPlanTier;
    cycle: BillingCycle;
  } | null>(null);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [cancelMode, setCancelMode] = useState<"period_end" | "refund_now">("period_end");
  const [refundReason, setRefundReason] = useState("");

  const [celebrationState, setCelebrationState] = useState<{
    open: boolean;
    phase: UpgradeDialogPhase;
    plan: PaidPlanTier;
    cycle: BillingCycle | null;
    isTrialing: boolean;
    trialEndsAt: string | null;
    failureReason: string | null;
    params: { subscriptionId?: string; paymentId?: string; sessionId?: string };
  }>({
    open: false,
    phase: "verifying",
    plan: "pro",
    cycle: null,
    isTrialing: false,
    trialEndsAt: null,
    failureReason: null,
    params: {},
  });
  const [isRetryingVerify, setIsRetryingVerify] = useState(false);
  const verifiedReturnRef = useRef(false);

  const billing = useQuery({
    queryKey: ["billing", orgId],
    queryFn: () => api.getBilling(orgId),
    enabled: Boolean(orgId),
  });

  const planPreviewQuery = useQuery({
    queryKey: [
      "billing-preview",
      orgId,
      pendingChangeTarget?.plan ?? null,
      pendingChangeTarget?.cycle ?? null,
    ],
    queryFn: () =>
      api.previewBillingPlanChange(
        {
          plan: pendingChangeTarget!.plan,
          billingCycle: pendingChangeTarget!.cycle,
        },
        orgId,
      ),
    enabled: Boolean(orgId && pendingChangeTarget),
    staleTime: 15_000,
  });

  const invalidateBillingScope = useCallback(() => {
    for (const rootKey of [
      "billing",
      "overview",
      "analytics",
      "projects",
      "connections",
      "services",
      "policies",
      "audit",
      "logs",
    ]) {
      void queryClient.invalidateQueries({ queryKey: [rootKey] });
    }
  }, [queryClient]);

  const runVerifyCheckout = useCallback(
    async (
      verifyParams: { subscriptionId?: string; paymentId?: string; sessionId?: string },
      fallbackPlan: PaidPlanTier,
      fallbackCycle: BillingCycle | null,
      maxAttempts = 5,
    ) => {
      if (!orgId) return;
      setIsRetryingVerify(true);
      try {
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          try {
            const res = await api.verifyBillingCheckout(verifyParams, orgId);
            queryClient.setQueryData(["billing", orgId], res.summary);
            invalidateBillingScope();

            if (res.outcome === "failed") {
              setCelebrationState({
                open: true,
                phase: "failed",
                plan: fallbackPlan,
                cycle: fallbackCycle,
                isTrialing: false,
                trialEndsAt: null,
                failureReason:
                  res.failureReason ??
                  "Payment failed or was declined. No plan changes were applied.",
                params: verifyParams,
              });
              cleanCheckoutQueryParams();
              return;
            }

            const planReached =
              PLAN_RANK[res.summary.plan] >= PLAN_RANK[fallbackPlan] &&
              (res.summary.status === "active" || res.summary.status === "trialing");
            const cycleReached =
              !fallbackCycle || res.summary.billingCycle === fallbackCycle;

            if ((res.outcome === "upgraded" || res.upgraded) || (planReached && cycleReached)) {
              setCelebrationState({
                open: true,
                phase: "upgraded",
                plan: res.summary.plan as PaidPlanTier,
                cycle: res.summary.billingCycle ?? fallbackCycle,
                isTrialing: res.summary.isTrialing,
                trialEndsAt: res.summary.trialEndsAt,
                failureReason: null,
                params: verifyParams,
              });
              cleanCheckoutQueryParams();
              return;
            }
          } catch (err) {
            if (attempt === maxAttempts - 1) {
              toast.error("Could not verify checkout", {
                description: err instanceof Error ? err.message : "Please refresh shortly.",
              });
            }
          }
          if (attempt < maxAttempts - 1) {
            await new Promise((r) => window.setTimeout(r, 1500));
          }
        }

        setCelebrationState({
          open: true,
          phase: "pending",
          plan: fallbackPlan,
          cycle: fallbackCycle,
          isTrialing: false,
          trialEndsAt: null,
          failureReason: null,
          params: verifyParams,
        });
      } finally {
        setIsRetryingVerify(false);
      }
    },
    [orgId, queryClient, invalidateBillingScope],
  );

  // Detect return from Dodo Payments hosted checkout once per mount
  useEffect(() => {
    if (typeof window === "undefined" || !orgId || verifiedReturnRef.current) return;
    const sp = new URLSearchParams(window.location.search);
    const checkout = sp.get("checkout");
    if (!checkout) return;

    verifiedReturnRef.current = true;

    const rawTarget = sp.get("targetPlan");
    const targetPlan: PaidPlanTier = rawTarget === "team" ? "team" : "pro";
    const rawCycle = sp.get("cycle");
    const cycle: BillingCycle | null =
      rawCycle === "monthly" || rawCycle === "annual" ? rawCycle : null;
    const subscriptionId = sp.get("subscription_id")?.trim() || undefined;
    const paymentId = sp.get("payment_id")?.trim() || undefined;
    const sessionId = sp.get("session_id")?.trim() || undefined;
    const redirectStatus = sp.get("status")?.trim().toLowerCase() ?? "";

    if (checkout === "cancelled" || checkout === "failed") {
      setCelebrationState({
        open: true,
        phase: "failed",
        plan: targetPlan,
        cycle,
        isTrialing: false,
        trialEndsAt: null,
        failureReason:
          checkout === "cancelled"
            ? "Checkout was canceled before payment completed. No charges were made."
            : "Payment was unsuccessful. No charges were applied.",
        params: { subscriptionId, paymentId, sessionId },
      });
      cleanCheckoutQueryParams();
      return;
    }

    if (
      (redirectStatus === "failed" ||
        redirectStatus === "cancelled" ||
        redirectStatus === "canceled") &&
      !paymentId &&
      !subscriptionId &&
      !sessionId
    ) {
      setCelebrationState({
        open: true,
        phase: "failed",
        plan: targetPlan,
        cycle,
        isTrialing: false,
        trialEndsAt: null,
        failureReason:
          "Payment failed or was canceled at checkout. No plan changes were applied.",
        params: {},
      });
      cleanCheckoutQueryParams();
      return;
    }

    if (checkout === "success") {
      setCelebrationState({
        open: true,
        phase: "verifying",
        plan: targetPlan,
        cycle,
        isTrialing: false,
        trialEndsAt: null,
        failureReason: null,
        params: { subscriptionId, paymentId, sessionId },
      });

      void runVerifyCheckout({ subscriptionId, paymentId, sessionId }, targetPlan, cycle);
    }
  }, [orgId, runVerifyCheckout]);

  const checkoutMutation = useMutation({
    mutationFn: (vars: { plan: PaidPlanTier; billingCycle: BillingCycle }) =>
      api.createBillingCheckout(
        {
          plan: vars.plan,
          billingCycle: vars.billingCycle,
          returnPath:
            typeof window !== "undefined" ? window.location.pathname : undefined,
        },
        orgId,
      ),
    onSuccess: (res) => {
      if (typeof window !== "undefined") {
        window.location.assign(res.checkoutUrl);
      }
    },
    onError: (err) => {
      toast.error("Could not start checkout", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

  const changePlanMutation = useMutation({
    mutationFn: (vars: { plan: PaidPlanTier; billingCycle: BillingCycle }) =>
      api.changeBillingPlan(
        {
          ...vars,
          returnPath:
            typeof window !== "undefined" ? window.location.pathname : undefined,
        },
        orgId,
      ),
    onSuccess: (res, vars) => {
      setPendingChangeTarget(null);
      if (res.mode === "checkout" && res.checkoutUrl) {
        if (typeof window !== "undefined") {
          window.location.assign(res.checkoutUrl);
        }
        return;
      }
      if (res.summary) {
        queryClient.setQueryData(["billing", orgId], res.summary);
      }
      invalidateBillingScope();
      if (res.mode === "scheduled") {
        const effDate = res.summary?.scheduledChange?.effectiveAt
          ? formatDate(res.summary.scheduledChange.effectiveAt)
          : null;
        toast.success("Plan change scheduled", {
          description: effDate
            ? `No charge today. Switching to ${PLAN_ENTITLEMENTS[vars.plan].name} (${vars.billingCycle}) on ${effDate}.`
            : `No charge today. Switching to ${PLAN_ENTITLEMENTS[vars.plan].name} (${vars.billingCycle}) at your next billing date.`,
        });
        return;
      }
      toast.success("Subscription updated", {
        description: `Switched to ${PLAN_ENTITLEMENTS[vars.plan].name} (${vars.billingCycle}).`,
      });
    },
    onError: (err) => {
      toast.error("Could not change plan", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

  const cancelScheduledChangeMutation = useMutation({
    mutationFn: () => api.cancelScheduledBillingChange(orgId),
    onSuccess: (res) => {
      queryClient.setQueryData(["billing", orgId], res.summary);
      invalidateBillingScope();
      toast.success("Scheduled change canceled", {
        description: `Your workspace will stay on ${res.summary.planName}.`,
      });
    },
    onError: (err) => {
      toast.error("Could not cancel scheduled change", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

  const portalMutation = useMutation({
    mutationFn: () => api.createBillingPortal(orgId),
    onSuccess: (res) => {
      if (typeof window !== "undefined") {
        window.open(res.url, "_blank", "noopener,noreferrer");
      }
    },
    onError: (err) => {
      toast.error("Could not open customer portal", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () => api.cancelBillingSubscription(orgId),
    onSuccess: (res) => {
      setCancelConfirmOpen(false);
      setCancelMode("period_end");
      setRefundReason("");
      queryClient.setQueryData(["billing", orgId], res.summary);
      invalidateBillingScope();
      toast.success("Cancellation scheduled", {
        description: res.summary.currentPeriodEnd
          ? `Paid limits remain active until ${formatDate(res.summary.currentPeriodEnd)}.`
          : "Your subscription will not renew.",
      });
    },
    onError: (err) => {
      toast.error("Could not cancel subscription", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

  const cancelAndRefundMutation = useMutation({
    mutationFn: (reason?: string) =>
      api.cancelAndRefundBillingSubscription(
        reason?.trim() ? { reason: reason.trim() } : {},
        orgId,
      ),
    onSuccess: (res) => {
      setCancelConfirmOpen(false);
      setCancelMode("period_end");
      setRefundReason("");
      queryClient.setQueryData(["billing", orgId], res.summary);
      invalidateBillingScope();
      toast.success("Refund submitted", {
        description: `Full refund of ${formatCurrency(res.amountCents, res.currency)} submitted to Dodo Payments. Your workspace is now on Starter.`,
      });
    },
    onError: (err) => {
      toast.error("Could not process refund", {
        description: err instanceof Error ? err.message : "Please email billing@stepfield.dev.",
      });
    },
  });

  const resumeMutation = useMutation({
    mutationFn: () => api.resumeBillingSubscription(orgId),
    onSuccess: (res) => {
      queryClient.setQueryData(["billing", orgId], res.summary);
      invalidateBillingScope();
      toast.success("Subscription resumed", {
        description: "Your plan will continue renewing automatically.",
      });
    },
    onError: (err) => {
      toast.error("Could not resume subscription", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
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

  function isProductReady(plan: PaidPlanTier, cycle: BillingCycle): boolean {
    if (!billing.data?.checkoutEnabled) return false;
    const avail = billing.data.availableProducts;
    if (plan === "pro" && cycle === "monthly") return avail.proMonthly;
    if (plan === "pro" && cycle === "annual") return avail.proAnnual;
    if (plan === "team" && cycle === "monthly") return avail.teamMonthly;
    return avail.teamAnnual;
  }

  function handleSelectPaidPlan(plan: PaidPlanTier, cycle: BillingCycle) {
    if (!billing.data) return;
    if (billing.data.hasActiveSubscription) {
      setPendingChangeTarget({ plan, cycle });
      return;
    }
    checkoutMutation.mutate({ plan, billingCycle: cycle });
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
    {
      id: "logs",
      label: "Monthly logs",
      icon: DocumentText,
      used: data.usage.logsThisMonth?.used ?? 0,
      limit: data.usage.logsThisMonth?.limit ?? data.entitlements.maxLogsPerMonth,
    },
    {
      id: "ai-credits",
      label: "Monthly AI credits",
      icon: Crown,
      used: data.usage.aiCredits?.used ?? 0,
      limit: data.usage.aiCredits?.limit ?? data.entitlements.monthlyAiCredits,
    },
  ];

  const isBusy =
    checkoutMutation.isPending ||
    changePlanMutation.isPending ||
    cancelScheduledChangeMutation.isPending ||
    portalMutation.isPending ||
    cancelMutation.isPending ||
    cancelAndRefundMutation.isPending ||
    resumeMutation.isPending;

  return (
    <div className="space-y-5">
      {/* Sub-tabs: Overview | Plan */}
      <SegmentedTabs
        ariaLabel="Billing sections"
        size="sm"
        value={subTab}
        onValueChange={onSubTabChange}
        items={[
          { id: "overview", label: "Overview" },
          { id: "plan", label: "Plan" },
        ]}
      />

      {subTab === "overview" ? (
        <div className="space-y-4">
          {data.scheduledChange ? (
            <ScheduledChangeNotice
              scheduledChange={data.scheduledChange}
              currentPlanName={data.planName}
              canManage={data.canManageBilling}
              isCancelling={cancelScheduledChangeMutation.isPending}
              onCancel={() => cancelScheduledChangeMutation.mutate()}
            />
          ) : null}
          {/* Summary cards */}
          <div className="grid gap-3.5 md:grid-cols-2">
            <div className="flex flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-5">
              <div>
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-2">
                    <CreditCard size={14} aria-hidden />
                    <span>Plan</span>
                  </span>
                  {data.environment === "test_mode" && data.checkoutEnabled ? (
                    <Badge variant="neutral" size="sm">
                      Test mode
                    </Badge>
                  ) : null}
                </div>
                <p className="mt-2.5 text-xl font-medium tracking-[-0.02em] text-foreground">
                  {data.planName} plan
                  {data.billingCycle ? (
                    <span className="ml-2 text-xs font-normal capitalize text-muted-foreground">
                      · {data.billingCycle}
                    </span>
                  ) : null}
                  {data.isTrialing ? (
                    <span className="ml-2 text-xs font-normal text-accent">
                      · 7-day trial
                    </span>
                  ) : null}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {data.cancelAtPeriodEnd && data.currentPeriodEnd
                    ? `Cancels on ${formatDate(data.currentPeriodEnd)}`
                    : data.isTrialing && data.trialEndsAt
                      ? `Trial ends ${formatDate(data.trialEndsAt)} · cancel before then for $0`
                      : data.currentPeriodEnd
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
                {data.cancelAtPeriodEnd && data.canManageBilling ? (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={isBusy}
                    onClick={() => resumeMutation.mutate()}
                  >
                    {resumeMutation.isPending ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden />
                    ) : null}
                    Resume plan
                  </Button>
                ) : (
                  <Button variant="primary" size="sm" onClick={scrollToPlans}>
                    <Crown
                      size={13}
                      weight="Filled"
                      className="text-[#d98a1c]"
                      aria-hidden
                    />
                    <span>{data.planName === "Team" ? "Manage plan" : "Upgrade plan"}</span>
                  </Button>
                )}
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

          {/* Payment method & Merchant of Record strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sf-line bg-sf-panel px-5 py-4">
            <div className="flex items-center gap-3">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-xl border border-sf-line bg-sf-inset text-muted-foreground">
                <CreditCard size={15} aria-hidden />
              </span>
              <div>
                <p className="text-[13px] font-medium text-foreground">
                  {data.hasCustomerPortal
                    ? "Managed by Dodo Payments"
                    : "Dodo Payments checkout"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {!data.canManageBilling
                    ? "Ask a workspace owner or admin to update billing or payment methods."
                    : data.hasCustomerPortal
                      ? "Update payment methods, download GST/VAT invoices, or review billing details."
                      : data.checkoutEnabled
                        ? "Supports global cards, UPI, RuPay, and automatic VAT/GST invoices."
                        : "Add DODO_PAYMENTS_API_KEY and Dodo product IDs on the API to enable checkout."}
                </p>
              </div>
            </div>

            {data.hasCustomerPortal && data.canManageBilling ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={isBusy}
                onClick={() => portalMutation.mutate()}
              >
                {portalMutation.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                ) : (
                  <ExternalLink className="size-3.5" aria-hidden />
                )}
                Customer portal
              </Button>
            ) : data.canManageBilling && data.checkoutEnabled ? (
              <Button variant="secondary" size="sm" onClick={scrollToPlans}>
                Choose a plan
              </Button>
            ) : (
              <Button variant="secondary" size="sm" disabled>
                {data.canManageBilling ? "Setup required" : "Read-only"}
              </Button>
            )}
          </div>

          {/* Latest invoices */}
          <div>
            <h3 className="mb-2.5 text-[14px] font-medium text-foreground">
              Latest invoices
            </h3>
            <InvoicesTable invoices={data.invoices} />
          </div>
        </div>
      ) : (
        /* Plan sub-tab */
        <div className="space-y-6">
          {data.scheduledChange ? (
            <ScheduledChangeNotice
              scheduledChange={data.scheduledChange}
              currentPlanName={data.planName}
              canManage={data.canManageBilling}
              isCancelling={cancelScheduledChangeMutation.isPending}
              onCancel={() => cancelScheduledChangeMutation.mutate()}
            />
          ) : null}
          <div className="rounded-xl border border-sf-line bg-sf-panel p-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-sf-line bg-sf-elevated text-foreground">
                  <StepfieldMark size={18} />
                </span>
                <div>
                  <h3 className="text-[16px] font-medium text-foreground">
                    {data.planName} plan
                    {data.billingCycle ? (
                      <span className="ml-2 text-xs font-normal capitalize text-muted-foreground">
                        · {data.billingCycle}
                      </span>
                    ) : null}
                    {data.isTrialing ? (
                      <span className="ml-2 text-xs font-normal text-accent">
                        · 7-day trial
                      </span>
                    ) : null}
                  </h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {PLAN_ENTITLEMENTS[data.plan].tagline}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {data.hasCustomerPortal && data.canManageBilling ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={isBusy}
                    onClick={() => portalMutation.mutate()}
                  >
                    <ExternalLink className="size-3.5" aria-hidden />
                    Customer portal
                  </Button>
                ) : null}

                {data.hasActiveSubscription && data.canManageBilling ? (
                  data.cancelAtPeriodEnd ? (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => resumeMutation.mutate()}
                    >
                      {resumeMutation.isPending ? (
                        <Loader2 className="size-3.5 animate-spin" aria-hidden />
                      ) : null}
                      Resume subscription
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => setCancelConfirmOpen(true)}
                    >
                      Cancel subscription
                    </Button>
                  )
                ) : (
                  <Button variant="primary" size="sm" onClick={scrollToPlans}>
                    <Crown
                      size={13}
                      weight="Filled"
                      className="text-[#d98a1c]"
                      aria-hidden
                    />
                    <span>{data.planName === "Team" ? "Compare plans" : "Upgrade plan"}</span>
                  </Button>
                )}
              </div>
            </div>

            <div className="my-4 h-px bg-sf-line" />

            <div className="grid gap-4 text-xs sm:grid-cols-3">
              <div>
                <p className="text-muted-foreground">Current status</p>
                <p className="mt-1 font-medium capitalize text-foreground">
                  {data.cancelAtPeriodEnd ? "Canceling at period end" : data.status}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Billing cycle</p>
                <p className="mt-1 font-medium text-foreground">
                  {data.cancelAtPeriodEnd && data.currentPeriodEnd
                    ? `Ends ${formatDate(data.currentPeriodEnd)}`
                    : data.currentPeriodEnd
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
              <SegmentedTabs
                ariaLabel="Plan details view"
                size="xs"
                value={planSectionTab}
                onValueChange={setPlanSectionTab}
                items={[
                  { id: "usage", label: "Usage" },
                  { id: "invoices", label: "Invoices", count: data.invoices.length || undefined },
                ]}
              />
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
              <InvoicesTable invoices={data.invoices} />
            )}
          </div>

          {/* Plans section */}
          <div ref={plansSectionRef} className="scroll-mt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[15px] font-medium text-foreground">Plans</h3>
              <p className="text-xs text-muted-foreground">
                Checkout, UPI, global cards &amp; VAT/GST handled by Dodo Payments.
              </p>
            </div>

            <div className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
              <div className="grid divide-y divide-sf-line md:grid-cols-3 md:divide-x md:divide-y-0">
                {PLAN_TIERS.map((tierId: PlanTier) => {
                  const tier = PLAN_ENTITLEMENTS[tierId];
                  const isPaid = tier.id !== "starter";
                  const transition = isPaid
                    ? classifyPlanTransition(
                        data.plan,
                        data.billingCycle,
                        tier.id as PaidPlanTier,
                        billingCycle,
                      )
                    : null;
                  const isCurrentExact =
                    data.plan === tier.id &&
                    (!isPaid || !data.billingCycle || data.billingCycle === billingCycle);
                  const isScheduledTarget = Boolean(
                    isPaid &&
                      data.scheduledChange &&
                      data.scheduledChange.plan === tier.id &&
                      (!data.scheduledChange.billingCycle ||
                        data.scheduledChange.billingCycle === billingCycle),
                  );
                  const isRecommended = tier.id === "pro";
                  const displayPrice =
                    billingCycle === "annual" ? tier.yearlyPriceUsd : tier.monthlyPriceUsd;
                  const features = PLAN_FEATURES[tier.id];
                  const productAvailable =
                    tier.id === "starter" ? false : isProductReady(tier.id, billingCycle);
                  const isUpgrade =
                    transition?.direction === "upgrade" ||
                    transition?.direction === "cycle_upgrade";

                  const isPendingThisTier =
                    (checkoutMutation.isPending &&
                      checkoutMutation.variables?.plan === tier.id) ||
                    (changePlanMutation.isPending &&
                      changePlanMutation.variables?.plan === tier.id);

                  const ctaLabel = isCurrentExact
                    ? "Current plan"
                    : isScheduledTarget
                      ? "Scheduled"
                      : !isPaid
                        ? data.hasActiveSubscription
                          ? "Cancel via portal"
                          : "Current plan"
                        : transition?.direction === "cycle_upgrade"
                          ? "Switch to Annual"
                          : transition?.direction === "cycle_downgrade"
                            ? "Switch to Monthly"
                            : transition?.direction === "upgrade"
                              ? !data.hasActiveSubscription && data.trialEligible
                                ? "Start 7-day free trial"
                                : `Upgrade to ${tier.name}`
                              : `Downgrade to ${tier.name}`;

                  return (
                    <div key={tier.id} className="flex flex-col p-5">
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

                      {/* Cycle toggle */}
                      <div className="mt-4 flex h-7 items-center">
                        {isPaid ? (
                          <SegmentedTabs
                            ariaLabel="Billing cycle"
                            size="xs"
                            value={billingCycle}
                            onValueChange={setBillingCycle}
                            items={[
                              { id: "monthly", label: "Monthly" },
                              { id: "annual", label: "Annual (-20%)" },
                            ]}
                          />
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
                      {isPaid && !data.hasActiveSubscription && data.trialEligible ? (
                        <p className="mt-1.5 text-xs text-muted-foreground">
                          7-day free trial included · $0 today
                        </p>
                      ) : null}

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
                        {isCurrentExact || isScheduledTarget || tier.id === "starter" ? (
                          <Button
                            variant="secondary"
                            size="md"
                            className="w-full"
                            disabled={
                              isCurrentExact ||
                              isScheduledTarget ||
                              !data.canManageBilling ||
                              !data.hasActiveSubscription
                            }
                            onClick={() => {
                              if (tier.id === "starter" && data.hasActiveSubscription) {
                                setCancelConfirmOpen(true);
                              }
                            }}
                          >
                            {ctaLabel}
                          </Button>
                        ) : (
                          <Button
                            variant={isUpgrade ? "primary" : "secondary"}
                            size="md"
                            className="w-full"
                            disabled={
                              !data.canManageBilling || !productAvailable || isBusy
                            }
                            title={
                              !data.canManageBilling
                                ? "Only workspace owners and admins can change plans"
                                : !productAvailable
                                  ? "Configure Dodo product ID on the API to enable checkout"
                                  : undefined
                            }
                            onClick={() => handleSelectPaidPlan(tier.id as PaidPlanTier, billingCycle)}
                          >
                            {isPendingThisTier ? (
                              <Loader2 className="size-3.5 animate-spin" aria-hidden />
                            ) : isUpgrade ? (
                              <Crown
                                size={13}
                                weight="Filled"
                                className="text-[#d98a1c]"
                                aria-hidden
                              />
                            ) : null}
                            <span>{ctaLabel}</span>
                          </Button>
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

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-sf-line bg-sf-inset/50 px-5 py-3 text-xs">
                <span className="font-medium text-foreground">On every plan</span>
                {[
                  "Zero hosting migration",
                  "Strictly read-only scopes",
                  "7-day free trial on Pro & Team",
                ].map((perk) => (
                  <span key={perk} className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <Check size={12} className="shrink-0 text-foreground/70" aria-hidden />
                    <span>{perk}</span>
                  </span>
                ))}
                <a
                  href={`${CONSOLE_CONFIG.webUrl}/refund`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-muted-foreground underline decoration-foreground/30 underline-offset-4 transition-colors hover:text-foreground hover:decoration-foreground"
                >
                  <span>7-day refund policy</span>
                  <ExternalLink className="size-3" aria-hidden />
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Plan Change Confirmation Dialog with Live Proration Preview */}
      <Dialog
        open={Boolean(pendingChangeTarget)}
        onOpenChange={(open) => {
          if (!open) setPendingChangeTarget(null);
        }}
      >
        <DialogContent className="max-w-md">
          {pendingChangeTarget ? (
            (() => {
              const targetTier = PLAN_ENTITLEMENTS[pendingChangeTarget.plan];
              const preview = planPreviewQuery.data;
              const transition = classifyPlanTransition(
                data.plan,
                data.billingCycle,
                pendingChangeTarget.plan,
                pendingChangeTarget.cycle,
              );
              const isImmediateUpgrade =
                preview
                  ? preview.effectiveMode === "immediate_checkout"
                  : transition?.effectiveMode === "immediate_checkout";
              const cycleLabel =
                pendingChangeTarget.cycle === "annual" ? "Annual" : "Monthly";
              const rateLabel =
                pendingChangeTarget.cycle === "annual"
                  ? `$${targetTier.yearlyPriceUsd}/mo billed annually ($${targetTier.yearlyPriceUsd * 12}/yr)`
                  : `$${targetTier.monthlyPriceUsd}/mo billed monthly`;

              return (
                <>
                  <DialogHeader>
                    <DialogTitle>
                      {isImmediateUpgrade
                        ? `Upgrade to ${targetTier.name}`
                        : `Schedule switch to ${targetTier.name}`}
                    </DialogTitle>
                    <DialogDescription>
                      {orgName} · {targetTier.name} ({cycleLabel}) at {rateLabel}
                    </DialogDescription>
                  </DialogHeader>

                  <div className="my-1 divide-y divide-sf-line rounded-xl border border-sf-line bg-sf-inset/50 text-xs">
                    {planPreviewQuery.isLoading ? (
                      <div className="space-y-2.5 p-3.5">
                        <div className="flex items-center justify-between gap-4">
                          <Skeleton className="h-3.5 w-24 rounded-full" />
                          <Skeleton className="h-3.5 w-28 rounded-full" delayMs={40} />
                        </div>
                        <div className="flex items-center justify-between gap-4">
                          <Skeleton className="h-3.5 w-28 rounded-full" delayMs={70} />
                          <Skeleton className="h-3.5 w-16 rounded-full" delayMs={105} />
                        </div>
                        <div className="flex items-center justify-between gap-4">
                          <Skeleton className="h-4 w-24 rounded-full" delayMs={140} />
                          <Skeleton className="h-4 w-20 rounded-full" delayMs={175} />
                        </div>
                      </div>
                    ) : preview ? (
                      <>
                        <div className="flex items-center justify-between px-3.5 py-2.5">
                          <span className="text-muted-foreground">New plan</span>
                          <span className="font-medium text-foreground">
                            {targetTier.name} · {cycleLabel}
                          </span>
                        </div>
                        {isImmediateUpgrade && preview.customerCreditsCents < 0 ? (
                          <div className="flex items-center justify-between px-3.5 py-2.5">
                            <span className="text-muted-foreground">Prorated credit</span>
                            <span className="font-mono tabular-nums text-foreground">
                              -{formatCurrency(Math.abs(preview.customerCreditsCents), preview.currency)}
                            </span>
                          </div>
                        ) : null}
                        {isImmediateUpgrade && preview.taxCents > 0 ? (
                          <div className="flex items-center justify-between px-3.5 py-2.5">
                            <span className="text-muted-foreground">Estimated tax</span>
                            <span className="font-mono tabular-nums text-foreground">
                              {formatCurrency(preview.taxCents, preview.currency)}
                            </span>
                          </div>
                        ) : null}
                        <div className="flex items-center justify-between px-3.5 py-2.5">
                          <span className="font-medium text-foreground">
                            {isImmediateUpgrade ? "Total due today" : "Due today"}
                          </span>
                          <span className="font-mono text-[13px] font-medium tabular-nums text-foreground">
                            {isImmediateUpgrade
                              ? formatCurrency(preview.immediateAmountCents, preview.currency)
                              : "$0.00"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between px-3.5 py-2.5">
                          <span className="text-muted-foreground">Effective</span>
                          <span className="font-medium text-foreground">
                            {isImmediateUpgrade
                              ? "Immediately after payment"
                              : preview.effectiveAt
                                ? formatDate(preview.effectiveAt)
                                : "Next billing date"}
                          </span>
                        </div>
                      </>
                    ) : (
                      <div className="px-3.5 py-3 text-muted-foreground">
                        {isImmediateUpgrade
                          ? "Final prorated total and taxes will be shown on Dodo Payments checkout."
                          : "No charge today. Change applies automatically at your next billing date."}
                      </div>
                    )}
                  </div>

                  <p className="text-xs/relaxed text-muted-foreground">
                    {preview?.note ??
                      (isImmediateUpgrade
                        ? "You'll review and complete payment on Dodo Payments checkout — your card will not be charged automatically."
                        : "No charge today. Your current limits remain active until the end of the current billing cycle.")}
                  </p>

                  {preview?.usedFallbackEstimate && isImmediateUpgrade ? (
                    <p className="text-xs text-muted-foreground">
                      Exact proration and local taxes will be confirmed on the Dodo checkout screen.
                    </p>
                  ) : null}

                  <DialogFooter>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={changePlanMutation.isPending}
                      onClick={() => setPendingChangeTarget(null)}
                    >
                      Cancel
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={changePlanMutation.isPending || planPreviewQuery.isLoading}
                      onClick={() =>
                        changePlanMutation.mutate({
                          plan: pendingChangeTarget.plan,
                          billingCycle: pendingChangeTarget.cycle,
                        })
                      }
                    >
                      {changePlanMutation.isPending ? (
                        <Loader2 className="size-3.5 animate-spin" aria-hidden />
                      ) : isImmediateUpgrade ? (
                        <ExternalLink className="size-3.5" aria-hidden />
                      ) : null}
                      {isImmediateUpgrade ? "Continue to checkout" : "Schedule change"}
                    </Button>
                  </DialogFooter>
                </>
              );
            })()
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Cancel Subscription / 7-Day Refund Confirmation Dialog */}
      <Dialog
        open={cancelConfirmOpen}
        onOpenChange={(open) => {
          setCancelConfirmOpen(open);
          if (!open) {
            setCancelMode("period_end");
            setRefundReason("");
          }
        }}
      >
        <DialogContent className={data.eligibleRefund ? "max-w-md" : "max-w-sm"}>
          <DialogHeader>
            <DialogTitle>Cancel subscription?</DialogTitle>
            <DialogDescription>
              {data.isTrialing && data.trialEndsAt
                ? `Canceling ends your 7-day trial on ${formatDate(data.trialEndsAt)} with $0 charged. Your projects and read-only connections stay intact.`
                : data.eligibleRefund
                  ? `You are within the ${data.refundWindowDays}-day refund window for your last payment. Choose how you would like to cancel.`
                  : data.currentPeriodEnd
                    ? `${orgName} will keep all ${data.planName} limits until ${formatDate(data.currentPeriodEnd)}, then return to the Starter plan. Your projects and read-only connections stay intact.`
                    : `${orgName} will stop renewing and return to the Starter plan at the end of the current cycle. Your projects and read-only connections stay intact.`}
            </DialogDescription>
          </DialogHeader>

          {data.eligibleRefund ? (
            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => setCancelMode("period_end")}
                className={`w-full cursor-pointer rounded-xl border px-3.5 py-3 text-left transition-colors ${
                  cancelMode === "period_end"
                    ? "border-foreground/40 bg-sf-inset"
                    : "border-sf-line bg-transparent hover:bg-sf-hover"
                }`}
              >
                <p className="text-[13px] font-medium text-foreground">
                  Cancel at period end
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Keep {data.planName} limits until{" "}
                  {data.currentPeriodEnd ? formatDate(data.currentPeriodEnd) : "period end"}, no refund.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setCancelMode("refund_now")}
                className={`w-full cursor-pointer rounded-xl border px-3.5 py-3 text-left transition-colors ${
                  cancelMode === "refund_now"
                    ? "border-foreground/40 bg-sf-inset"
                    : "border-sf-line bg-transparent hover:bg-sf-hover"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[13px] font-medium text-foreground">
                    Cancel now &amp; request 7-day full refund
                  </p>
                  <span className="font-mono text-xs tabular-nums text-foreground">
                    {formatCurrency(
                      data.eligibleRefund.amountCents,
                      data.eligibleRefund.currency,
                    )}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {data.eligibleRefund.daysRemaining}d left in refund window. Moves to Starter
                  immediately; funds settle in 5–10 business days via Dodo Payments.
                </p>
              </button>

              {cancelMode === "refund_now" ? (
                <div className="pt-1">
                  <Input
                    value={refundReason}
                    onChange={(e) => setRefundReason(e.target.value)}
                    placeholder="Optional reason for refund"
                    maxLength={500}
                    aria-label="Optional reason for refund"
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="text-xs text-muted-foreground">
            Read our{" "}
            <a
              href={`${CONSOLE_CONFIG.webUrl}/refund`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground underline decoration-foreground/30 underline-offset-4 transition-colors hover:decoration-foreground"
            >
              7-day refund policy
            </a>
            .
          </div>

          <DialogFooter>
            <Button
              variant="secondary"
              size="sm"
              disabled={cancelMutation.isPending || cancelAndRefundMutation.isPending}
              onClick={() => setCancelConfirmOpen(false)}
            >
              Keep plan
            </Button>
            {data.eligibleRefund && cancelMode === "refund_now" ? (
              <Button
                variant="danger"
                size="sm"
                disabled={cancelAndRefundMutation.isPending}
                onClick={() => cancelAndRefundMutation.mutate(refundReason)}
              >
                {cancelAndRefundMutation.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                ) : null}
                Cancel &amp; request refund
              </Button>
            ) : (
              <Button
                variant="danger"
                size="sm"
                disabled={cancelMutation.isPending}
                onClick={() => cancelMutation.mutate()}
              >
                {cancelMutation.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                ) : null}
                Schedule cancellation
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MagicUI Confetti Upgrade Celebration & Payment Verification Dialog */}
      <UpgradeCelebrationDialog
        open={celebrationState.open}
        onOpenChange={(open) => setCelebrationState((prev) => ({ ...prev, open }))}
        phase={celebrationState.phase}
        plan={celebrationState.plan}
        billingCycle={celebrationState.cycle}
        orgName={orgName}
        currentPlanName={data.planName}
        failureReason={celebrationState.failureReason}
        isTrialing={celebrationState.isTrialing}
        trialEndsAt={celebrationState.trialEndsAt}
        isRetrying={isRetryingVerify}
        onRetryVerify={() =>
          void runVerifyCheckout(
            celebrationState.params,
            celebrationState.plan,
            celebrationState.cycle,
            1,
          )
        }
      />
    </div>
  );
}
