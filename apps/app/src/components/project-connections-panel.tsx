import { PROVIDER_CATALOG } from "@stepfield/connectors/catalog";
import { Badge, Button, toast } from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Plus, RefreshCw } from "lucide-react";
import { useState } from "react";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { CardListSkeleton } from "~/components/section-skeletons";
import { EmptyState, formatRelative } from "~/components/ui";
import { WorkspaceLink } from "~/components/workspace-link";
import { api } from "~/lib/api";
import { buildWorkspacePath } from "~/lib/workspace-routes";

function authMethodLabel(method?: string): string {
  if (method === "github_app") return "GitHub App";
  if (method === "oauth") return "OAuth 2.0";
  return "API token";
}

export function ProjectConnectionsPanel({
  orgId,
  orgSlug,
  projectId,
  projectName,
  onOpenBoardAdd,
}: {
  orgId: string;
  orgSlug: string;
  projectId: string;
  projectName: string;
  onOpenBoardAdd: () => void;
}) {
  const queryClient = useQueryClient();
  const [syncingId, setSyncingId] = useState<string | null>(null);

  const connectionsQuery = useQuery({
    queryKey: ["project-connections", orgId, projectId],
    queryFn: () => api.listConnections(orgId, projectId),
    enabled: Boolean(orgId && projectId),
  });

  const syncMutation = useMutation({
    mutationFn: (id: string) => api.syncConnection(id, orgId),
    onMutate: (id) => setSyncingId(id),
    onSettled: () => setSyncingId(null),
    onSuccess: (res) => {
      if (res.status === "error") {
        toast.error("Sync returned an error", {
          description: res.message ?? "Check provider credentials.",
        });
      } else {
        toast.success("Connection synced", {
          description: `${res.servicesSynced} service${res.servicesSynced === 1 ? "" : "s"} · ${res.deploymentsSynced} deployment${res.deploymentsSynced === 1 ? "" : "s"}`,
        });
      }
      void queryClient.invalidateQueries({ queryKey: ["project-connections", orgId, projectId] });
      void queryClient.invalidateQueries({ queryKey: ["connections", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["services", orgId, projectId] });
    },
    onError: (err) => {
      toast.error("Could not sync connection", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

  const items = connectionsQuery.data?.items ?? [];
  const allConnectionsHref = buildWorkspacePath(orgSlug, "connections");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sf-line pb-3.5">
        <div className="min-w-0">
          <h1 className="text-[18px]/tight font-semibold tracking-[-0.02em] text-foreground">
            Connections
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Provider accounts powering services and repositories mapped to {projectName}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="secondary" size="sm">
            <WorkspaceLink href={allConnectionsHref}>
              All workspace connections
              <ArrowUpRight className="size-3.5" aria-hidden />
            </WorkspaceLink>
          </Button>
          <Button variant="primary" size="sm" onClick={onOpenBoardAdd}>
            <Plus className="size-3.5" aria-hidden />
            Map service
          </Button>
        </div>
      </div>

      {connectionsQuery.isLoading ? (
        <CardListSkeleton rows={4} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No providers linked to this project yet"
          description="Map services from your connected Coolify, Vercel, Neon, Railway, Render, or GitHub accounts onto this project's Infra Board to view them here."
          action={
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" size="sm" onClick={onOpenBoardAdd}>
                <Plus className="size-3.5" aria-hidden />
                Map services on Infra Board
              </Button>
              <Button asChild variant="secondary" size="sm">
                <WorkspaceLink href={allConnectionsHref}>Connect a provider</WorkspaceLink>
              </Button>
            </div>
          }
        />
      ) : (
        <div className="divide-y divide-sf-line overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
          {items.map((conn) => {
            const meta = PROVIDER_CATALOG.find((p) => p.id === conn.provider);
            const detailHref = buildWorkspacePath(orgSlug, `connections/${conn.provider}`);
            const isSyncing = syncingId === conn.id;
            const linkedServices = conn.projectServices ?? [];

            return (
              <div
                key={conn.id}
                className="flex flex-wrap items-start justify-between gap-4 p-4 transition-colors hover:bg-sf-hover/50"
              >
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <BrandMark
                      id={conn.provider as BrandMarkId}
                      className="size-5 shrink-0 text-foreground"
                    />
                    <span className="text-[14px] font-semibold tracking-[-0.015em] text-foreground">
                      {conn.displayName}
                    </span>

                    {conn.status === "active" ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-status-ok/15 px-2 py-0.5 text-xs font-medium text-status-ok">
                        <span className="size-1.5 rounded-full bg-status-ok" aria-hidden="true" />
                        Connected
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-status-warn/15 px-2 py-0.5 text-xs font-medium text-status-warn">
                        <span className="size-1.5 rounded-full bg-status-warn" aria-hidden="true" />
                        {conn.status === "error" ? "Attention" : "Revoked"}
                      </span>
                    )}

                    <Badge variant="neutral" size="sm">
                      {authMethodLabel(conn.authMethod)}
                    </Badge>
                    <Badge variant="neutral" size="sm">
                      Read-only
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span>{meta?.name ?? conn.provider}</span>
                    {conn.externalAccountId ? (
                      <span className="font-mono">{conn.externalAccountId}</span>
                    ) : null}
                    <span className="tabular-nums">
                      Last synced:{" "}
                      {conn.lastSyncedAt ? formatRelative(conn.lastSyncedAt) : "Never"}
                    </span>
                  </div>

                  {linkedServices.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {linkedServices.map((svc) => (
                        <span
                          key={svc.id}
                          className="inline-flex items-center gap-1.5 rounded-md border border-sf-line bg-sf-inset px-2 py-0.5 text-xs text-foreground/90"
                        >
                          <span
                            className={`size-1.5 rounded-full ${
                              svc.status === "healthy"
                                ? "bg-status-ok"
                                : svc.status === "down"
                                  ? "bg-status-alert"
                                  : svc.status === "degraded"
                                    ? "bg-status-warn"
                                    : "bg-muted-foreground/50"
                            }`}
                            aria-hidden="true"
                          />
                          <span>{svc.name}</span>
                          <span className="text-muted-foreground">{svc.kind}</span>
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    variant="secondary"
                    size="xs"
                    disabled={isSyncing}
                    onClick={() => syncMutation.mutate(conn.id)}
                  >
                    <RefreshCw
                      className={`size-3 ${isSyncing ? "animate-spin" : ""}`}
                      aria-hidden
                    />
                    {isSyncing ? "Syncing…" : "Sync"}
                  </Button>
                  <Button asChild variant="secondary" size="xs">
                    <WorkspaceLink href={detailHref}>
                      Manage
                      <ArrowUpRight className="size-3" aria-hidden />
                    </WorkspaceLink>
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
