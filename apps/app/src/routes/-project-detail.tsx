import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  toast,
} from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { lazyRouteComponent, useNavigate, useRouterState } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { Suspense, useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { notifyBoardAction } from "~/components/infra-board/notify";
import {
  CardListSkeleton,
  ConnectionDetailSkeleton,
  ConnectionsGridSkeleton,
  DataTableSkeleton,
  LogsStreamSkeleton,
  ProjectDetailSkeleton,
  ProjectOverviewSkeleton,
  SpendChartSkeleton,
  TopologySkeleton,
} from "~/components/section-skeletons";
import { EmptyState, StatusPill, formatRelative } from "~/components/ui";
import { WorkspaceLink } from "~/components/workspace-link";
import { api, ApiClientError } from "~/lib/api";
import { authClient } from "~/lib/auth-client";
import { buildProjectPath, buildWorkspacePath } from "~/lib/workspace-routes";

const InfraCanvas = lazyRouteComponent(
  () => import("~/components/infra-board/infra-canvas"),
  "InfraCanvas",
);
const ProjectOverview = lazyRouteComponent(() => import("~/components/project-overview"), "ProjectOverview");
const ProjectAnalyticsPanel = lazyRouteComponent(
  () => import("~/components/project-analytics-panel"),
  "ProjectAnalyticsPanel",
);
const ProjectConnectionsPanel = lazyRouteComponent(
  () => import("~/components/project-connections-panel"),
  "ProjectConnectionsPanel",
);
const ProjectSettingsPanel = lazyRouteComponent(
  () => import("~/components/project-settings-panel"),
  "ProjectSettingsPanel",
);
const PaginatedLogsTable = lazyRouteComponent(
  () => import("~/components/paginated-logs-table"),
  "PaginatedLogsTable",
);
const PaginatedDeploymentsTable = lazyRouteComponent(
  () => import("~/components/paginated-deployments-table"),
  "PaginatedDeploymentsTable",
);

type ProjectAnalyticsView = import("~/lib/project-views").ProjectView;

type ProjectTab =
  | "board"
  | ProjectAnalyticsView
  | "deployments"
  | "logs"
  | "incidents"
  | "connections"
  | "spend"
  | "settings";

function isAnalyticsView(tab: ProjectTab): tab is ProjectAnalyticsView {
  return (
    tab === "overview" ||
    tab === "api" ||
    tab === "frontend" ||
    tab === "database" ||
    tab === "cache" ||
    tab === "jobs"
  );
}

function normalizeProjectTab(raw: string | null | undefined): ProjectTab | null {
  if (!raw) return null;
  if (raw === "analytics" || raw === "overview") return "overview";
  if (
    raw === "board" ||
    raw === "api" ||
    raw === "frontend" ||
    raw === "database" ||
    raw === "cache" ||
    raw === "jobs" ||
    raw === "deployments" ||
    raw === "logs" ||
    raw === "incidents" ||
    raw === "connections" ||
    raw === "spend" ||
    raw === "settings"
  ) {
    return raw;
  }
  return null;
}

function parseInitialTab(projectTab: string | undefined, searchStr: string): ProjectTab {
  const fromPath = normalizeProjectTab(projectTab);
  if (fromPath) return fromPath;
  const fromQuery = normalizeProjectTab(new URLSearchParams(searchStr).get("tab"));
  if (fromQuery) return fromQuery;
  return "overview";
}

function parseRouteParam(searchStr: string): string {
  return new URLSearchParams(searchStr).get("route")?.trim() ?? "";
}

export function ProjectDetailPage({
  orgSlug,
  projectSlug,
  projectTab,
}: {
  orgSlug: string;
  projectSlug: string;
  projectTab?: string;
}) {
  const navigate = useNavigate();
  const searchStr = useRouterState({ select: (s) => s.location.searchStr });
  const queryClient = useQueryClient();
  const { data: session, isPending: sessionPending } = authClient.useSession();
  const orgId = session?.session?.activeOrganizationId ?? undefined;

  const tab = parseInitialTab(projectTab, searchStr);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [addServiceOpen, setAddServiceOpen] = useState(false);

  useEffect(() => {
    setDeleteOpen(false);
    setAddServiceOpen(false);
  }, [projectSlug]);

  const openBoardTab = (openAdd = false) => {
    void navigate({ href: buildProjectPath(orgSlug, projectSlug, "board") });
    if (openAdd) setAddServiceOpen(true);
  };

  // Fetch project metadata and Infra Board IN PARALLEL using projectSlug (no serial waterfall)
  const projectQuery = useQuery({
    queryKey: ["project", orgId, projectSlug],
    queryFn: () => api.getProject(projectSlug, orgId),
    enabled: Boolean(session?.user && orgId),
    refetchInterval: (q) =>
      q.state.data?.backfillStatus?.state === "running" ? 4000 : false,
  });

  const project = projectQuery.data;
  const resolvedProjectId = project?.id ?? undefined;

  const boardQuery = useQuery({
    queryKey: ["project-board", orgId, projectSlug],
    queryFn: () => api.getProjectBoard(projectSlug, orgId),
    enabled: Boolean(session?.user && orgId && tab === "board"),
  });

  const deploymentsQuery = useQuery({
    queryKey: ["deployments", orgId, resolvedProjectId],
    queryFn: () => api.listDeployments(orgId, resolvedProjectId!, { limit: 25 }),
    enabled: Boolean(orgId && resolvedProjectId && (tab === "board" || isAnalyticsView(tab))),
  });

  const servicesQuery = useQuery({
    queryKey: ["services", orgId, resolvedProjectId],
    queryFn: () => api.listServices(orgId, resolvedProjectId!),
    enabled: Boolean(orgId && resolvedProjectId && (isAnalyticsView(tab) || tab === "logs" || tab === "settings")),
  });

  const incidentsQuery = useQuery({
    queryKey: ["incidents", orgId, resolvedProjectId],
    queryFn: () => api.listIncidents(orgId, resolvedProjectId!),
    enabled: Boolean(orgId && resolvedProjectId && tab === "incidents"),
  });

  const spendQuery = useQuery({
    queryKey: ["spend", orgId, resolvedProjectId],
    queryFn: () => api.listSpend(orgId, resolvedProjectId!),
    enabled: Boolean(orgId && resolvedProjectId && tab === "spend"),
  });

  const deleteProject = useMutation({
    mutationFn: () => api.deleteProject(project!.id, orgId),
    onSuccess: () => {
      toast.success("Project deleted");
      void queryClient.invalidateQueries({ queryKey: ["projects", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["billing", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["overview", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["analytics", orgId] });
      setDeleteOpen(false);
      void navigate({ href: buildWorkspacePath(orgSlug, "projects") });
    },
    onError: (err) => {
      toast.error("Could not delete project", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

  const updateIncident = useMutation({
    mutationFn: (args: { id: string; status: "open" | "investigating" | "resolved" }) =>
      api.updateIncident(args.id, { status: args.status }, orgId),
    onSuccess: (_data, vars) => {
      toast.success(`Incident marked ${vars.status}`);
      void queryClient.invalidateQueries({ queryKey: ["incidents", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["project", orgId, projectSlug] });
      void queryClient.invalidateQueries({ queryKey: ["analytics", orgId] });
    },
    onError: (err) => {
      toast.error("Could not update incident", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

  const waitingForAuth = sessionPending || !session?.user || !orgId;
  const projectErrStatus =
    projectQuery.error instanceof ApiClientError ? projectQuery.error.status : null;
  const boardErrStatus =
    boardQuery.error instanceof ApiClientError ? boardQuery.error.status : null;

  // Full-bleed Infra Board renders as soon as boardQuery resolves (doesn't block on projectQuery!)
  if (tab === "board") {
    if (waitingForAuth || (boardQuery.isPending && !boardQuery.isError)) {
      return <TopologySkeleton fullBleed />;
    }
    if (boardQuery.isError || !boardQuery.data) {
      if (boardErrStatus === 404 || projectErrStatus === 404) {
        return (
          <div className="flex h-full items-center justify-center p-8">
            <EmptyState
              title="Project not found"
              description={`No project named "${projectSlug}" exists in this organization.`}
              action={
                <Button asChild variant="primary" size="md">
                  <WorkspaceLink href={buildWorkspacePath(orgSlug, "projects")}>
                    Back to projects
                  </WorkspaceLink>
                </Button>
              }
            />
          </div>
        );
      }
      return (
        <div className="flex h-full items-center justify-center p-8">
          <EmptyState
            title="Could not load Infra Board"
            description={
              boardQuery.error instanceof Error
                ? boardQuery.error.message
                : "The board took too long to respond. Retry to reload live infrastructure."
            }
            action={
              <Button
                variant="primary"
                size="md"
                onClick={() => {
                  void projectQuery.refetch();
                  void boardQuery.refetch();
                }}
              >
                Retry
              </Button>
            }
          />
        </div>
      );
    }

    const projectDeps = deploymentsQuery.data?.items ?? [];
    return (
      <Suspense fallback={<TopologySkeleton fullBleed />}>
        <InfraCanvas
          key={`${orgId}:${boardQuery.data.projectId}`}
          fullBleed
          orgId={orgId}
          orgSlug={orgSlug}
          projectId={boardQuery.data.projectId}
          boardQueryKeyId={projectSlug}
          board={boardQuery.data}
          projectDeployments={projectDeps}
          addDialogOpen={addServiceOpen}
          onAddDialogOpenChange={setAddServiceOpen}
          onNotice={notifyBoardAction}
        />
      </Suspense>
    );
  }

  function tabSkeleton(activeTab: ProjectTab) {
    switch (activeTab) {
      case "overview":
        return <ProjectOverviewSkeleton />;
      case "board":
        return <TopologySkeleton fullBleed />;
      case "deployments":
        return <DataTableSkeleton rows={8} cols={5} />;
      case "logs":
        return <LogsStreamSkeleton rows={12} />;
      case "incidents":
        return <CardListSkeleton rows={4} />;
      case "connections":
        return <ConnectionsGridSkeleton />;
      case "spend":
        return <SpendChartSkeleton />;
      case "settings":
        return <ConnectionDetailSkeleton />;
      default:
        return <ProjectDetailSkeleton />;
    }
  }

  if (waitingForAuth || (projectQuery.isPending && !projectQuery.isError)) {
    return tabSkeleton(tab);
  }

  if (projectQuery.isError && projectErrStatus !== 404) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <EmptyState
          title="Could not load project"
          description={
            projectQuery.error instanceof Error
              ? projectQuery.error.message
              : "The request timed out or failed."
          }
          action={
            <Button variant="primary" size="md" onClick={() => void projectQuery.refetch()}>
              Retry
            </Button>
          }
        />
      </div>
    );
  }

  if (!project) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <EmptyState
          title="Project not found"
          description={`No project named "${projectSlug}" exists in this organization.`}
          action={
            <Button asChild variant="primary" size="md">
              <WorkspaceLink href={buildWorkspacePath(orgSlug, "projects")}>
                Back to projects
              </WorkspaceLink>
            </Button>
          }
        />
      </div>
    );
  }

  const projectDeps = deploymentsQuery.data?.items ?? [];
  const projectSvcs = servicesQuery.data?.items ?? [];
  const projectIncs = incidentsQuery.data?.items ?? [];
  const initialRouteFilter = parseRouteParam(searchStr);
  const initialServiceId = new URLSearchParams(searchStr).get("service") || "all";

  return (
    <div className="space-y-5">
      {tab === "overview" && orgId ? (
        <Suspense fallback={<ProjectOverviewSkeleton />}>
          <ProjectOverview
            key={project.id}
            orgId={orgId}
            orgSlug={orgSlug}
            project={project}
            servicesQuery={servicesQuery}
            deploymentsQuery={deploymentsQuery}
            onAddService={() => openBoardTab(true)}
          />
        </Suspense>
      ) : isAnalyticsView(tab) && orgId ? (
        <Suspense fallback={<ProjectDetailSkeleton />}>
          <ProjectAnalyticsPanel
            key={project.id}
            view={tab}
            orgId={orgId}
            orgSlug={orgSlug}
            projectSlug={projectSlug}
            projectId={project.id}
            projectName={project.name}
            services={projectSvcs}
            deployments={projectDeps}
            pollIntervalSeconds={project.settings?.pollIntervalSeconds ?? 30}
            onOpenAddService={() => openBoardTab(true)}
          />
        </Suspense>
      ) : null}

      {/* Scoped Project Deployments (Server-Side Paginated) */}
      {tab === "deployments" && orgId ? (
        <Suspense fallback={<DataTableSkeleton rows={8} cols={5} />}>
          <PaginatedDeploymentsTable
            key={`deps:${project.id}`}
            orgId={orgId}
            projectId={project.id}
            title="Deployments"
            subtitle={`Tracked releases for ${project.name}`}
            headerAction={
              <Button variant="primary" size="sm" onClick={() => openBoardTab(true)}>
                <Plus className="size-3.5" aria-hidden />
                Map service
              </Button>
            }
            emptyAction={
              <Button variant="primary" size="sm" onClick={() => openBoardTab(true)}>
                <Plus className="size-3.5" aria-hidden />
                Map services on Infra Board
              </Button>
            }
          />
        </Suspense>
      ) : null}

      {/* Scoped Project Logs (ClickHouse-Backed & Paginated) */}
      {tab === "logs" && orgId ? (
        <Suspense fallback={<LogsStreamSkeleton rows={12} />}>
          <PaginatedLogsTable
            key={`logs:${project.id}:${initialServiceId}:${initialRouteFilter}`}
            orgId={orgId}
            projectId={project.id}
            initialRoutePattern={initialRouteFilter}
            initialServiceId={initialServiceId}
            services={projectSvcs}
            title="Logs"
            subtitle={`Redacted runtime and build logs indexed for ${project.name}`}
          />
        </Suspense>
      ) : null}

      {/* Scoped Project Incidents */}
      {tab === "incidents" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sf-line pb-3.5">
            <div>
              <h1 className="text-[18px]/tight font-semibold tracking-[-0.02em] text-foreground">
                Incidents
              </h1>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Correlated deployment failures and telemetry spikes for {project.name}
              </p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                void navigate({
                  href: buildProjectPath(orgSlug, projectSlug, "logs"),
                })
              }
            >
              Inspect project logs
            </Button>
          </div>

          {incidentsQuery.isLoading ? (
            <CardListSkeleton rows={4} />
          ) : projectIncs.length === 0 ? (
            <EmptyState
              title="No incidents in this project"
              description="Failed production deployments and detected telemetry spikes for this project appear here automatically."
            />
          ) : (
            <div className="divide-y divide-sf-line overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
              {projectIncs.map((inc) => (
                <div
                  key={inc.id}
                  className="flex flex-wrap items-start justify-between gap-4 p-4"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusPill status={inc.severity} />
                      <StatusPill status={inc.status} />
                      <span className="font-mono text-xs text-muted-foreground">
                        {formatRelative(inc.detectedAt)}
                      </span>
                    </div>
                    <h2 className="mt-2 text-[13px] font-medium text-foreground">
                      {inc.title}
                    </h2>
                    <p className="mt-1 text-xs/relaxed text-muted-foreground">
                      {inc.summary}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {inc.status === "open" ? (
                      <Button
                        variant="secondary"
                        size="xs"
                        onClick={() =>
                          updateIncident.mutate({ id: inc.id, status: "investigating" })
                        }
                      >
                        Investigate
                      </Button>
                    ) : null}
                    {inc.status !== "resolved" ? (
                      <Button
                        variant="secondary"
                        size="xs"
                        onClick={() =>
                          updateIncident.mutate({ id: inc.id, status: "resolved" })
                        }
                      >
                        Resolve
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {/* Scoped Project Connections */}
      {tab === "connections" && orgId ? (
        <Suspense fallback={<ConnectionsGridSkeleton />}>
          <ProjectConnectionsPanel
            key={`conns:${project.id}`}
            orgId={orgId}
            orgSlug={orgSlug}
            projectId={project.id}
            projectName={project.name}
            onOpenBoardAdd={() => openBoardTab(true)}
          />
        </Suspense>
      ) : null}

      {/* Tab 5: Project Settings */}
      {tab === "settings" && orgId ? (
        <Suspense fallback={<ConnectionDetailSkeleton />}>
          <ProjectSettingsPanel
            key={project.id}
            orgId={orgId}
            project={project}
            projectSlug={projectSlug}
            services={projectSvcs}
            onOpenBoardAdd={() => openBoardTab(true)}
            onRequestDelete={() => setDeleteOpen(true)}
          />
        </Suspense>
      ) : null}

      {/* Project-Scoped Spend */}
      {tab === "spend" ? (() => {
        const spendRows = spendQuery.data?.items ?? [];
        const totalUsd = spendRows.reduce((sum, r) => sum + r.amountCents, 0) / 100;
        const byProvider = new Map<string, number>();
        for (const r of spendRows) {
          byProvider.set(r.provider, (byProvider.get(r.provider) ?? 0) + r.amountCents);
        }
        const chartData = Array.from(byProvider.entries()).map(([provider, cents]) => ({
          provider,
          usd: Number((cents / 100).toFixed(2)),
        }));

        return (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sf-line pb-4">
              <div>
                <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
                  Spend
                </h1>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Infrastructure billing snapshots attributed to {project.name}
                </p>
              </div>
              <div className="flex items-center gap-3">
                {spendRows.length > 0 ? (
                  <span className="font-mono text-sm font-medium tabular-nums text-foreground">
                    ${totalUsd.toFixed(2)}
                  </span>
                ) : null}
                <Button asChild variant="secondary" size="sm">
                  <WorkspaceLink href={buildWorkspacePath(orgSlug, "spend")}>
                    All workspace spend
                  </WorkspaceLink>
                </Button>
              </div>
            </div>

            {spendQuery.isLoading ? (
              <SpendChartSkeleton />
            ) : spendRows.length === 0 ? (
              <EmptyState
                title="No spend snapshots for this project yet"
                description="Link Neon, Upstash, or billing-enabled services onto this project's Infra Board and refresh analytics to attribute provider spend here."
                action={
                  <Button variant="primary" size="sm" onClick={() => openBoardTab(true)}>
                    <Plus className="size-3.5" aria-hidden />
                    Map services
                  </Button>
                }
              />
            ) : (
              <div className="rounded-xl border border-sf-line bg-sf-panel p-5">
                <p className="text-xs text-muted-foreground">
                  {project.name} recorded total
                </p>
                <p className="mt-1 font-mono text-2xl font-medium tabular-nums text-foreground">
                  ${totalUsd.toFixed(2)}
                </p>
                <div className="mt-6 h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData}>
                      <CartesianGrid stroke="var(--sf-line)" vertical={false} />
                      <XAxis dataKey="provider" stroke="var(--muted-foreground)" fontSize={12} />
                      <YAxis
                        stroke="var(--muted-foreground)"
                        fontSize={12}
                        tickFormatter={(v) => `$${v}`}
                      />
                      <RechartsTooltip
                        contentStyle={{
                          background: "var(--sf-popover)",
                          border: "1px solid var(--sf-line-strong)",
                          borderRadius: 10,
                          color: "var(--foreground)",
                          fontSize: 12,
                        }}
                      />
                      <Bar dataKey="usd" fill="var(--accent)" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </div>
        );
      })() : null}

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete “{project.name}”?</DialogTitle>
            <DialogDescription>
              This removes the Stepfield project record and frees up a plan slot. Your
              deployed apps and databases remain running inside your own cloud accounts.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" size="sm" onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={deleteProject.isPending}
              onClick={() => deleteProject.mutate()}
            >
              {deleteProject.isPending ? "Deleting…" : "Confirm delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
