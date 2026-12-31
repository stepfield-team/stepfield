import {
  PLAN_ENTITLEMENTS,
  type BillingCycle,
  type PaidPlanTier,
} from "@stepfield/contracts/billing";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  fireUpgradeCelebration,
} from "@stepfield/ui";
import { StepfieldMark } from "@stepfield/ui/logo";
import { Check, Clock, Loader2, X } from "lucide-react";
import { useEffect, useRef } from "react";

export type UpgradeDialogPhase = "verifying" | "upgraded" | "pending" | "failed";

export interface UpgradeCelebrationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  phase: UpgradeDialogPhase;
  plan: PaidPlanTier;
  billingCycle: BillingCycle | null;
  orgName: string;
  currentPlanName?: string;
  failureReason?: string | null;
  isTrialing?: boolean;
  trialEndsAt?: string | null;
  onRetryVerify?: () => void;
  isRetrying?: boolean;
}

/**
 * Full-bleed architectural upgrade confirmation modal inspired by Stepfield's
 * ConnectProviderDialog stage craft — bespoke Plan Upgrade Emblem Stage with
 * flanking quota progression rails, hairline 2x2 spec ledger, quiet footer status,
 * and MagicUI confetti (`@stepfield/ui/confetti`) on unlock.
 */
export function UpgradeCelebrationDialog({
  open,
  onOpenChange,
  phase,
  plan,
  billingCycle,
  orgName,
  currentPlanName = "Starter",
  failureReason = null,
  isTrialing = false,
  trialEndsAt = null,
  onRetryVerify,
  isRetrying = false,
}: UpgradeCelebrationDialogProps) {
  const formattedTrialEnd =
    trialEndsAt && !Number.isNaN(Date.parse(trialEndsAt))
      ? new Date(trialEndsAt).toLocaleDateString("en-GB", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        })
      : null;
  const firedRef = useRef(false);
  const cleanupRef = useRef<(() => void) | null>(null);
  const tier = PLAN_ENTITLEMENTS[plan];
  const starter = PLAN_ENTITLEMENTS.starter;

  useEffect(() => {
    if (!open || phase !== "upgraded") {
      if (!open) firedRef.current = false;
      return;
    }
    if (firedRef.current) return;
    firedRef.current = true;

    cleanupRef.current?.();
    cleanupRef.current = fireUpgradeCelebration({ durationMs: 1650 });

    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, [open, phase]);

  const handleReplay = () => {
    if (phase !== "upgraded") return;
    cleanupRef.current?.();
    cleanupRef.current = fireUpgradeCelebration({ durationMs: 1400 });
  };

  const lineTone =
    phase === "upgraded"
      ? "border-status-ok/45"
      : phase === "failed"
        ? "border-status-alert/45"
        : phase === "pending"
          ? "border-status-warn/45"
          : "border-sf-line-strong";

  const glowTone =
    phase === "upgraded"
      ? "bg-accent/14"
      : phase === "failed"
        ? "bg-status-alert/12"
        : phase === "pending"
          ? "bg-status-warn/10"
          : "bg-foreground/5";

  const specCells = [
    {
      label: "Projects",
      value:
        tier.maxProjectsPerOrg === null
          ? "Unlimited"
          : `Up to ${tier.maxProjectsPerOrg}`,
    },
    {
      label: "Providers",
      value:
        tier.maxConnectionsPerOrg === null
          ? "Unlimited"
          : `All ${tier.maxConnectionsPerOrg}`,
    },
    {
      label: "Retention",
      value: `${tier.logRetentionDays} days`,
    },
    {
      label: "Capabilities",
      value: tier.customMcpPoliciesEnabled ? "AI + MCP policies" : "AI insights",
    },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-116 overflow-hidden p-0" showClose={false}>
        {phase !== "verifying" ? (
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label="Close"
            className="absolute top-3.5 right-3.5 z-20 flex size-7 cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
          >
            <X className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
          </button>
        ) : null}

        {/* Full-bleed architectural Plan Upgrade Emblem Stage */}
        <div
          className="relative flex h-46 w-full items-center justify-center overflow-hidden border-b border-sf-line bg-sf-inset"
          aria-hidden={phase !== "upgraded" ? true : undefined}
        >
          {/* Concentric hairline rings */}
          <div className="pointer-events-none absolute top-1/2 left-1/2 size-36 -translate-1/2 rounded-full border border-sf-line" />
          <div className="pointer-events-none absolute top-1/2 left-1/2 size-64 -translate-1/2 rounded-full border border-sf-line/70" />
          <div className="pointer-events-none absolute top-1/2 left-1/2 size-96 -translate-1/2 rounded-full border border-sf-line/40" />

          {/* Restrained ambient glow matched to state */}
          <div
            className={`pointer-events-none absolute top-1/2 left-1/2 size-44 -translate-1/2 rounded-full blur-3xl ${glowTone}`}
          />

          <div className="relative z-10 flex items-center">
            {/* Left progression readout */}
            <div className="hidden items-center sm:flex">
              <div className="min-w-22 text-right">
                <p className="font-mono text-xs font-medium tabular-nums text-foreground">
                  {starter.logRetentionDays}d → {tier.logRetentionDays}d
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">retention</p>
              </div>
              <div className={`ml-3 w-7 border-t border-dashed ${lineTone}`} />
            </div>

            {/* Centerpiece Tier Emblem Medallion (click to replay confetti when upgraded) */}
            <button
              type="button"
              onClick={handleReplay}
              disabled={phase !== "upgraded"}
              title={phase === "upgraded" ? "Replay celebration" : undefined}
              aria-label={phase === "upgraded" ? "Replay celebration confetti" : "Plan emblem"}
              className={`group relative flex size-15 shrink-0 items-center justify-center rounded-2xl border border-sf-line-strong bg-sf-elevated text-foreground shadow-[0_14px_34px_-14px_rgba(0,0,0,0.65)] transition-transform duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                phase === "upgraded" ? "cursor-pointer hover:scale-[1.04] active:scale-[0.97]" : "cursor-default"
              }`}
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-2.5 top-px h-px bg-linear-to-r from-transparent via-foreground/20 to-transparent"
              />
              <StepfieldMark size={24} />

              {/* Bottom-right corner seal */}
              <span
                className={`absolute -right-1.5 -bottom-1.5 flex size-5.5 items-center justify-center rounded-full border-2 border-sf-inset shadow-sm ${
                  phase === "upgraded"
                    ? "bg-status-ok text-white"
                    : phase === "failed"
                      ? "bg-status-alert text-white"
                      : phase === "pending"
                        ? "bg-status-warn text-white"
                        : "bg-sf-elevated text-foreground"
                }`}
              >
                {phase === "upgraded" ? (
                  <Check className="size-3" strokeWidth={2.6} aria-hidden="true" />
                ) : phase === "failed" ? (
                  <X className="size-3" strokeWidth={2.6} aria-hidden="true" />
                ) : phase === "pending" ? (
                  <Clock className="size-3" strokeWidth={2.4} aria-hidden="true" />
                ) : (
                  <span className="sf-spin-ring inline-block size-3 rounded-full border-2 border-sf-line-strong border-t-foreground" />
                )}
              </span>
            </button>

            {/* Right progression readout */}
            <div className="hidden items-center sm:flex">
              <div className={`mr-3 w-7 border-t border-dashed ${lineTone}`} />
              <div className="min-w-22 text-left">
                <p className="font-mono text-xs font-medium tabular-nums text-foreground">
                  {starter.telemetryPollIntervalMinutes}m → {tier.telemetryPollIntervalMinutes}m
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">cadence</p>
              </div>
            </div>
          </div>
        </div>

        {/* Editorial Body */}
        <div className="px-6 py-5">
          {phase === "verifying" ? (
            <>
              <DialogTitle className="text-[20px]/7 font-semibold tracking-[-0.025em]">
                Confirming your upgrade
              </DialogTitle>
              <DialogDescription className="mt-1.5 text-[13.5px]/relaxed">
                Verifying payment with Dodo Payments and unlocking {tier.name} limits for{" "}
                <span className="font-medium text-foreground">{orgName}</span>.
              </DialogDescription>
            </>
          ) : phase === "failed" ? (
            <>
              <DialogTitle className="text-[20px]/7 font-semibold tracking-[-0.025em]">
                Payment unsuccessful
              </DialogTitle>
              <DialogDescription className="mt-1.5 text-[13.5px]/relaxed">
                {failureReason ||
                  `We could not confirm your payment for ${tier.name}.`}{" "}
                <span className="font-medium text-foreground">{orgName}</span> remains on{" "}
                <span className="font-medium text-foreground">{currentPlanName}</span> with no
                plan changes applied.
              </DialogDescription>
            </>
          ) : phase === "pending" ? (
            <>
              <DialogTitle className="text-[20px]/7 font-semibold tracking-[-0.025em]">
                Payment is still settling
              </DialogTitle>
              <DialogDescription className="mt-1.5 text-[13.5px]/relaxed">
                Your checkout returned before Dodo Payments finished confirming the charge.
                UPI mandates and bank authorizations can take a few extra seconds —{" "}
                <span className="font-medium text-foreground">{orgName}</span> will upgrade
                automatically once confirmed.
              </DialogDescription>
            </>
          ) : (
            <>
              <DialogTitle className="text-[20px]/7 font-semibold tracking-[-0.025em]">
                {isTrialing
                  ? `Your 7-day ${tier.name} trial is active`
                  : `Welcome to Stepfield ${tier.name}`}
              </DialogTitle>
              <DialogDescription className="mt-1.5 text-[13.5px]/relaxed">
                {isTrialing ? (
                  <>
                    <span className="font-medium text-foreground">{orgName}</span> has all{" "}
                    {tier.name} limits unlocked immediately. You won&apos;t be charged{" "}
                    {formattedTrialEnd ? `until ${formattedTrialEnd}` : "for 7 days"} —
                    cancel anytime before then for $0.
                  </>
                ) : (
                  <>
                    <span className="font-medium text-foreground">{orgName}</span> is now on{" "}
                    {tier.name}
                    {billingCycle
                      ? ` (${billingCycle === "annual" ? "billed annually" : "billed monthly"})`
                      : ""}
                    . Your expanded quotas and retention windows are active immediately.
                  </>
                )}
              </DialogDescription>

              {/* Hairline-divided 2x2 spec ledger (zero nested decorative card) */}
              <dl className="mt-5 grid grid-cols-2 border-t border-b border-sf-line">
                {specCells.map((cell, idx) => (
                  <div
                    key={cell.label}
                    className={`py-2.5 ${
                      idx % 2 === 0 ? "border-r border-sf-line pr-4" : "pl-4"
                    } ${idx >= 2 ? "border-t border-sf-line" : ""}`}
                  >
                    <dt className="text-xs text-muted-foreground">{cell.label}</dt>
                    <dd className="mt-0.5 text-[13px] font-medium tabular-nums text-foreground">
                      {cell.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        </div>

        {/* Dedicated Hairline Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sf-line px-6 py-4">
          {phase === "verifying" ? (
            <>
              <span className="inline-flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <span className="size-1.5 animate-pulse rounded-full bg-accent" aria-hidden="true" />
                <span>Verifying payment</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                <span>Checking Dodo Payments</span>
              </span>
            </>
          ) : phase === "failed" ? (
            <>
              <span className="inline-flex items-center gap-2 text-xs font-medium text-status-alert">
                <span className="size-1.5 rounded-full bg-status-alert" aria-hidden="true" />
                <span>No upgrade applied</span>
              </span>
              <Button variant="primary" size="sm" onClick={() => onOpenChange(false)}>
                Back to billing
              </Button>
            </>
          ) : phase === "pending" ? (
            <>
              <span className="inline-flex items-center gap-2 text-xs font-medium text-status-warn">
                <span className="size-1.5 rounded-full bg-status-warn" aria-hidden="true" />
                <span>Awaiting confirmation</span>
              </span>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
                  Close
                </Button>
                {onRetryVerify ? (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={isRetrying}
                    onClick={onRetryVerify}
                  >
                    {isRetrying ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    ) : null}
                    Check status
                  </Button>
                ) : null}
              </div>
            </>
          ) : (
            <>
              <span className="inline-flex items-center gap-2 text-xs font-medium text-status-ok">
                <span className="size-1.5 rounded-full bg-status-ok" aria-hidden="true" />
                <span>{tier.name} unlocked</span>
              </span>
              <Button variant="primary" size="sm" onClick={() => onOpenChange(false)}>
                Continue to workspace
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
