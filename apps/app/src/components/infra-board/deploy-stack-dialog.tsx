import type { ProviderId } from "@stepfield/contracts";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, KeyRound, Rocket } from "lucide-react";
import { useState } from "react";
import { ConnectProviderDialog } from "~/components/connect-provider-dialog";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { api } from "~/lib/api";

export function DeployStackDialog({
  open,
  onOpenChange,
  orgId,
  orgSlug,
  projectId,
  projectName,
  onDeployed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgId: string;
  orgSlug: string;
  projectId: string;
  projectName: string;
  onDeployed: (res: { ok: boolean; runId: string; summary: string }) => void;
}) {
  const queryClient = useQueryClient();
  const [upgradeTarget, setUpgradeTarget] = useState<{
    provider: ProviderId;
    connectionId?: string;
  } | null>(null);

  const planQuery = useQuery({
    queryKey: ["deploy-plan", orgId, projectId],
    queryFn: () => api.getDeployPlan(projectId, undefined, orgId),
    enabled: open && Boolean(orgId && projectId),
  });

  const deployMutation = useMutation({
    mutationFn: () => api.deployProjectStack(projectId, undefined, orgId),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["project-board", orgId, projectId] });
      void queryClient.invalidateQueries({ queryKey: ["deploy-plan", orgId, projectId] });
      void queryClient.invalidateQueries({ queryKey: ["deployments", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["analytics", orgId] });
      onDeployed(res);
      onOpenChange(false);
    },
    onError: (err) => {
      void queryClient.invalidateQueries({ queryKey: ["project-board", orgId, projectId] });
      void queryClient.invalidateQueries({ queryKey: ["deploy-plan", orgId, projectId] });
      onDeployed({
        ok: false,
        runId: "",
        summary: err instanceof Error ? err.message : "Stack deployment failed.",
      });
    },
  });

  const plan = planQuery.data;

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Deploy {projectName} stack</DialogTitle>
            <DialogDescription>
              Stepfield provisions and deploys each stage in dependency order inside your
              own cloud accounts, injecting connection strings server-side. Every action is
              recorded in your audit trail.
            </DialogDescription>
          </DialogHeader>

          <div className="mt-4 space-y-3">
            {planQuery.isLoading ? (
              <div className="space-y-2">
                <div className="h-14 animate-pulse rounded-xl bg-sf-chip" />
                <div className="h-14 animate-pulse rounded-xl bg-sf-chip" />
              </div>
            ) : !plan || plan.stages.length === 0 ? (
              <p className="rounded-xl border border-sf-line bg-sf-inset p-4 text-center text-xs text-muted-foreground">
                No deployable services are staged on this Infra Board yet. Use + Add to
                stage services first.
              </p>
            ) : (
              <>
                {plan.blockers.length > 0 ? (
                  <div className="space-y-2 rounded-xl border border-status-warn/35 bg-status-warn/10 p-3 text-xs">
                    <div className="flex items-center gap-2 font-medium text-foreground">
                      <AlertTriangle className="size-4 text-status-warn" aria-hidden />
                      <span>Action needed before deploying</span>
                    </div>
                    <ul className="space-y-1.5">
                      {plan.blockers.map((b) => (
                        <li
                          key={`${b.serviceId}-${b.code}`}
                          className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground"
                        >
                          <span>{b.message}</span>
                          {b.code === "deploy_profile_required" || b.code === "not_connected" ? (
                            <Button
                              variant="secondary"
                              size="xs"
                              onClick={() =>
                                setUpgradeTarget({
                                  provider: b.provider,
                                  connectionId: b.connectionId ?? undefined,
                                })
                              }
                            >
                              {b.code === "not_connected" ? "Connect" : "Upgrade to Deploy"}
                            </Button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                <div className="max-h-72 space-y-2.5 overflow-y-auto pr-0.5">
                  {plan.stages.map((stage) => (
                    <div
                      key={stage.stage}
                      className="rounded-xl border border-sf-line bg-sf-inset p-3"
                    >
                      <p className="font-mono text-xs font-medium text-muted-foreground">
                        {stage.label}
                      </p>
                      <ul className="mt-2 divide-y divide-sf-line">
                        {stage.steps.map((step) => (
                          <li
                            key={step.serviceId}
                            className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <BrandMark
                                  id={step.provider as BrandMarkId}
                                  className="size-3.5 shrink-0 text-foreground"
                                />
                                <span className="truncate font-medium text-foreground">
                                  {step.serviceName}
                                </span>
                                <Badge variant="neutral" size="sm">
                                  {step.action}
                                </Badge>
                              </div>
                              <p className="mt-0.5 text-muted-foreground">
                                {step.accountLabel
                                  ? `Runs in ${step.accountLabel}`
                                  : `Requires ${step.provider} connection`}
                              </p>
                              {step.wiredEnvKeys.length > 0 ? (
                                <p className="mt-1 inline-flex flex-wrap items-center gap-1 font-mono text-xs text-accent-ink">
                                  <KeyRound className="size-3" aria-hidden />
                                  {step.wiredEnvKeys.join(", ")}
                                </p>
                              ) : null}
                            </div>

                            {step.ready ? (
                              <CheckCircle2 className="size-4 shrink-0 text-status-ok" aria-hidden />
                            ) : (
                              <AlertTriangle className="size-4 shrink-0 text-status-warn" aria-hidden />
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>

          <DialogFooter className="mt-4">
            <Button variant="secondary" size="sm" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              variant="accent"
              size="sm"
              disabled={!plan?.canExecute || deployMutation.isPending}
              onClick={() => deployMutation.mutate()}
            >
              <Rocket className="size-3.5" aria-hidden />
              {deployMutation.isPending ? "Deploying stack…" : "Deploy stack now"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConnectProviderDialog
        open={upgradeTarget !== null}
        onOpenChange={(next) => {
          if (!next) setUpgradeTarget(null);
        }}
        providerId={upgradeTarget?.provider ?? null}
        orgId={orgId}
        orgSlug={orgSlug}
        initialProfile="deploy"
        replaceConnectionId={upgradeTarget?.connectionId}
        returnTo="projects"
        showSuccessScreen={false}
        onConnected={() => {
          setUpgradeTarget(null);
          void queryClient.invalidateQueries({ queryKey: ["deploy-plan", orgId, projectId] });
          void queryClient.invalidateQueries({ queryKey: ["project-board", orgId, projectId] });
        }}
        onOAuthComplete={() => {
          setUpgradeTarget(null);
          void queryClient.invalidateQueries({ queryKey: ["deploy-plan", orgId, projectId] });
          void queryClient.invalidateQueries({ queryKey: ["project-board", orgId, projectId] });
        }}
      />
    </>
  );
}
