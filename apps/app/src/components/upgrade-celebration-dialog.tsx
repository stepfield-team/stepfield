import {
  PLAN_ENTITLEMENTS,
  type BillingCycle,
  type PaidPlanTier,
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
  fireUpgradeCelebration,
} from "@stepfield/ui";
import { Check, Loader2, PartyPopper, RotateCcw } from "lucide-react";
import { useEffect, useRef } from "react";

export type UpgradeDialogPhase = "verifying" | "upgraded" | "pending";

export interface UpgradeCelebrationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  phase: UpgradeDialogPhase;
  plan: PaidPlanTier;
  billingCycle: BillingCycle | null;
  orgName: string;
  onRetryVerify?: () => void;
  isRetrying?: boolean;
}

/**
 * Displays checkout verification, async-settlement pending state, and a celebratory
 * confirmation dialog powered by MagicUI's Confetti (`@stepfield/ui/confetti`) when
 * a workspace upgrades to Pro or Team via Dodo Payments.
 */
export function UpgradeCelebrationDialog({
  open,
  onOpenChange,
  phase,
  plan,
  billingCycle,
  orgName,
  onRetryVerify,
  isRetrying = false,
}: UpgradeCelebrationDialogProps) {
  const firedRef = useRef(false);
  const cleanupRef = useRef<(() => void) | null>(null);
  const tier = PLAN_ENTITLEMENTS[plan];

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

  const unlockedHighlights = [
    tier.maxProjectsPerOrg === null
      ? "Unlimited projects"
      : `Up to ${tier.maxProjectsPerOrg} projects`,
    tier.maxConnectionsPerOrg === null
      ? "Unlimited provider connections"
      : `All ${tier.maxConnectionsPerOrg} read-only providers`,
    tier.maxMembersPerOrg === null
      ? "Unlimited workspace members"
      : `Up to ${tier.maxMembersPerOrg} members`,
    `${tier.logRetentionDays}-day logs & metrics retention`,
    `${tier.telemetryPollIntervalMinutes}m telemetry polling cadence`,
    tier.customMcpPoliciesEnabled
      ? "Per-workspace Remote MCP policies"
      : "AI production insights enabled",
  ];

  const handleReplay = () => {
    cleanupRef.current?.();
    cleanupRef.current = fireUpgradeCelebration({ durationMs: 1400 });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" showClose={phase !== "verifying"}>
        {phase === "verifying" ? (
          <div className="flex flex-col items-center py-6 text-center">
            <div className="flex size-10 items-center justify-center rounded-xl border border-sf-line bg-sf-inset text-accent">
              <Loader2 className="size-5 animate-spin" aria-hidden />
            </div>
            <DialogHeader className="mt-4 items-center pr-0 text-center">
              <DialogTitle>Confirming your payment</DialogTitle>
              <DialogDescription>
                Checking payment confirmation with Dodo Payments and unlocking {tier.name}{" "}
                limits for {orgName}.
              </DialogDescription>
            </DialogHeader>
          </div>
        ) : phase === "pending" ? (
          <>
            <DialogHeader>
              <DialogTitle>Payment is still settling</DialogTitle>
              <DialogDescription>
                Your checkout returned before Dodo Payments finished confirming the charge.
                UPI mandates and bank authorizations can take a few extra seconds. Your
                workspace will upgrade automatically once confirmed.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="secondary" size="sm" onClick={() => onOpenChange(false)}>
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
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  ) : null}
                  Check status
                </Button>
              ) : null}
            </DialogFooter>
          </>
        ) : (
          <>
            <div className="flex items-start justify-between gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-accent/30 bg-accent-soft text-accent-ink">
                <PartyPopper className="size-5" strokeWidth={1.8} aria-hidden />
              </div>
              <div className="flex items-center gap-1.5 pr-7">
                {billingCycle ? (
                  <Badge variant="neutral" size="sm">
                    {billingCycle === "annual" ? "Annual" : "Monthly"}
                  </Badge>
                ) : null}
                <Badge variant="accent" size="sm">
                  Active
                </Badge>
              </div>
            </div>

            <DialogHeader className="mt-3 pr-0">
              <DialogTitle>Welcome to Stepfield {tier.name}</DialogTitle>
              <DialogDescription>
                {orgName} is upgraded and all new limits are live immediately.
              </DialogDescription>
            </DialogHeader>

            <div className="mt-4 rounded-xl border border-sf-line bg-sf-inset/60 p-3.5">
              <p className="mb-2.5 text-xs font-medium text-foreground">
                Unlocked in {orgName}
              </p>
              <ul className="grid grid-cols-1 gap-2 text-xs text-muted-foreground sm:grid-cols-2">
                {unlockedHighlights.map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <Check
                      className="mt-0.5 size-3.5 shrink-0 text-status-ok"
                      strokeWidth={2.2}
                      aria-hidden
                    />
                    <span className="text-foreground/90">{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <DialogFooter className="mt-5 justify-between sm:justify-between">
              <Button
                variant="ghost"
                size="sm"
                onClick={handleReplay}
                aria-label="Replay confetti"
              >
                <RotateCcw className="size-3.5" aria-hidden />
                Replay
              </Button>
              <Button variant="primary" size="sm" onClick={() => onOpenChange(false)}>
                Continue to workspace
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
