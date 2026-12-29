import type { ProjectRepository } from "@stepfield/contracts";
import {
  Badge,
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import {
  AlertTriangle,
  ExternalLink,
  GitBranch,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { InfraCanvas } from "~/components/infra-board/infra-canvas";
import { notifyBoardAction } from "~/components/infra-board/notify";
import { ProjectAnalyticsPanel } from "~/components/project-analytics-panel";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import {
  CardListSkeleton,
  DataTableSkeleton,
  ProjectDetailSkeleton,
  SpendChartSkeleton,
  TopologySkeleton,
} from "~/components/section-skeletons";
import { EmptyState, StatusPill, formatRelative } from "~/components/ui";
import { WorkspaceLink } from "~/components/workspace-link";
import { api, ApiClientError } from "~/lib/api";
import { authClient } from "~/lib/auth-client";
import { buildWorkspacePath } from "~/lib/workspace-routes";

export type ProjectAnalyticsView =
  | "overview"
  | "api"
  | "frontend"
  | "database"
  | "cache"
  | "jobs";

type ProjectTab =
  | "board"
  | ProjectAnalyticsView
  | "deployments"
  | "incidents"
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

function parseInitialTab(searchStr: string): ProjectTab {
  const raw = new URLSearchParams(searchStr).get("tab");
  if (raw === "analytics" || raw === "overview") return "overview";
  if (
    raw === "board" ||
    raw === "api" ||
    raw === "frontend" ||
    raw === "database" ||
    raw === "cache" ||
    raw === "jobs" ||
    raw === "deployments" ||
    raw === "incidents" ||
    raw === "spend" ||
    raw === "settings"
  ) {
    return raw;
  }
  return "board";
}

function formatDuration(ms: number | null | undefined): string {
  if (typeof ms !== "number" || ms <= 0) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

export function ProjectDetailPage({
  orgSlug,
  projectSlug,
}: {
  orgSlug: string;
  projectSlug: string;
}) {
  const navigate = useNavigate();
  const searchStr = useRouterState({ select: (s) => s.location.searchStr });
  const queryClient = useQueryClient();
  const { data: session, isPending: sessionPending } = authClient.useSession();
  const orgId = session?.session?.activeOrganizationId ?? undefined;

  const tab = parseInitialTab(searchStr);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [addServiceOpen, setAddServiceOpen] = useState(false);

  const openBoardTab = (openAdd = false) => {
    void navigate({ href: buildWorkspacePath(orgSlug, `projects/${projectSlug}`) });
    if (openAdd) setAddServiceOpen(true);
  };

  // Fetch project metadata and Infra Board IN PARALLEL using projectSlug (no serial waterfall)
  const projectQuery = useQuery({
    queryKey: ["project", orgId, projectSlug],
    queryFn: () => api.getProject(projectSlug, orgId),
    enabled: Boolean(session?.user && orgId),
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
    queryFn: () => api.listDeployments(orgId, resolvedProjectId!),
    enabled: Boolean(orgId && resolvedProjectId),
  });

  const servicesQuery = useQuery({
    queryKey: ["services", orgId, resolvedProjectId],
    queryFn: () => api.listServices(orgId, resolvedProjectId!),
    enabled: Boolean(orgId && resolvedProjectId && tab !== "board"),
  });

  const incidentsQuery = useQuery({
    queryKey: ["incidents", orgId, resolvedProjectId],
    queryFn: () => api.listIncidents(orgId, resolvedProjectId!),
    enabled: Boolean(orgId && resolvedProjectId && (tab === "incidents" || isAnalyticsView(tab))),
  });

  const logsQuery = useQuery({
    queryKey: ["logs", orgId, resolvedProjectId],
    queryFn: () => api.listLogs(orgId, resolvedProjectId!),
    enabled: Boolean(orgId && resolvedProjectId && tab === "incidents"),
  });

  const spendQuery = useQuery({
    queryKey: ["spend", orgId, resolvedProjectId],
    queryFn: () => api.listSpend(orgId, resolvedProjectId!),
    enabled: Boolean(orgId && resolvedProjectId && tab === "spend"),
  });

  // Editable settings form synced to loaded project
  const [editName, setEditName] = useState("");
  const [editEnv, setEditEnv] = useState("production");
  const [editRepos, setEditRepos] = useState<ProjectRepository[]>([]);
  const [newRepoName, setNewRepoName] = useState("");
  const [newRepoBranch, setNewRepoBranch] = useState("main");
  const [editDesc, setEditDesc] = useState("");

  useEffect(() => {
    if (!project) return;
    setEditName(project.name);
    setEditEnv(project.environment);
    const list =
      project.repositories && project.repositories.length > 0
        ? project.repositories
        : project.repoFullName
          ? [
              {
                repoFullName: project.repoFullName,
                defaultBranch: project.defaultBranch ?? "main",
              },
            ]
          : [];
    setEditRepos(list);
    setEditDesc(project.description ?? "");
  }, [project]);

  const updateProject = useMutation({
    mutationFn: () =>
      api.updateProject(
        project!.id,
        {
          name: editName.trim(),
          environment: editEnv as "production" | "staging" | "preview" | "development",
          repositories: editRepos,
          repoFullName: editRepos[0]?.repoFullName ?? null,
          defaultBranch: editRepos[0]?.defaultBranch ?? null,
          description: editDesc.trim() || null,
        },
        orgId,
      ),
    onSuccess: () => {
      toast.success("Project settings saved");
      void queryClient.invalidateQueries({ queryKey: ["project", orgId, projectSlug] });
      void queryClient.invalidateQueries({ queryKey: ["projects", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["project-board", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["project-detected-apps", orgId] });
    },
    onError: (err) => {
      toast.error("Could not update project", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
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
      <InfraCanvas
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
    );
  }

  if (waitingForAuth || (projectQuery.isPending && !projectQuery.isError)) {
    return <ProjectDetailSkeleton />;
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
  const projectLogs = logsQuery.data?.items ?? [];

  function onSaveSettings(e: FormEvent) {
    e.preventDefault();
    updateProject.mutate();
  }

  return (
    <div className="space-y-5">
      {/* Project Overview & Inline Detected-Stack Tabs */}
      {isAnalyticsView(tab) && orgId ? (
        <ProjectAnalyticsPanel
          view={tab}
          onChangeView={(nextView) => {
            const base = buildWorkspacePath(orgSlug, `projects/${projectSlug}`);
            void navigate({ href: `${base}?tab=${nextView}`, replace: true });
          }}
          orgId={orgId}
          orgSlug={orgSlug}
          projectSlug={projectSlug}
          projectId={project.id}
          projectName={project.name}
          services={projectSvcs}
          deployments={projectDeps}
          onOpenAddService={() => openBoardTab(true)}
        />
      ) : null}

      {/* Tab 3: Scoped Project Deployments */}
      {tab === "deployments" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sf-line pb-4">
            <div>
              <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
                Deployments
              </h1>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Releases tracked for {project.name}
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => openBoardTab(true)}>
              <Plus className="size-3.5" aria-hidden />
              Map services
            </Button>
          </div>
          {deploymentsQuery.isLoading ? (
            <DataTableSkeleton rows={5} cols={7} />
          ) : projectDeps.length === 0 ? (
            <EmptyState
              title="No deployments in this project yet"
              description="Map your live Vercel, Railway, Render, or GitHub services onto the Infra Board to track every deployment here automatically."
              action={
                <Button variant="primary" size="sm" onClick={() => openBoardTab(true)}>
                  <Plus className="size-3.5" aria-hidden />
                  Map services on Infra Board
                </Button>
              }
            />
          ) : (
          <div className="overflow-x-auto rounded-xl border border-sf-line bg-sf-panel">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-sf-line bg-sf-inset/60 text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Commit / ID</th>
                  <th className="px-4 py-2.5 font-medium">Summary</th>
                  <th className="px-4 py-2.5 font-medium">Source</th>
                  <th className="px-4 py-2.5 font-medium">Provider</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Duration</th>
                  <th className="px-4 py-2.5 font-medium">Started</th>
                  <th className="px-4 py-2.5 text-right font-medium">Link</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sf-line">
                {projectDeps.map((dep) => (
                  <tr key={dep.id} className="hover:bg-sf-hover">
                    <td className="px-4 py-2.5 font-mono text-xs text-accent-ink">
                      {dep.commitSha?.slice(0, 7) ?? dep.externalDeploymentId.slice(0, 10)}
                    </td>
                    <td className="max-w-72 truncate px-4 py-2.5 text-foreground">
                      {dep.commitMessage ?? "—"}
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge variant="neutral" size="sm">
                        {dep.origin === "github_repo" ? "GitHub repo" : "Provider sync"}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5">
                        <BrandMark
                          id={dep.provider as BrandMarkId}
                          className="size-3.5 text-foreground"
                        />
                        {dep.provider}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusPill status={dep.status} />
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-muted-foreground">
                      {formatDuration(dep.durationMs)}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-muted-foreground">
                      {formatRelative(dep.startedAt)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {dep.url ? (
                        <a
                          href={dep.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                        >
                          Open
                          <ExternalLink className="size-3" aria-hidden />
                        </a>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </div>
      ) : null}

      {/* Tab 4: Logs & Incidents */}
      {tab === "incidents" ? (
        <div className="space-y-5">
          <div className="border-b border-sf-line pb-4">
            <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
              Logs &amp; Incidents
            </h1>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Live redacted logs and correlated incidents for {project.name}
            </p>
          </div>
          <div className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-3">
            <h2 className="text-[14px] font-medium text-foreground">
              Project incidents ({projectIncs.length})
            </h2>
            {incidentsQuery.isLoading ? (
              <CardListSkeleton rows={3} />
            ) : projectIncs.length === 0 ? (
              <EmptyState
                title="No incidents in this project"
                description="Failed production deployments correlated to this project's services appear here automatically."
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
                      <h3 className="mt-2 text-[13px] font-medium text-foreground">
                        {inc.title}
                      </h3>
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

          <div className="space-y-3">
            <h2 className="text-[14px] font-medium text-foreground">
              Redacted runtime &amp; build logs
            </h2>
            {logsQuery.isLoading ? (
              <CardListSkeleton rows={4} />
            ) : projectLogs.length === 0 ? (
              <EmptyState
                title="No live logs available"
                description="Connect Vercel, Render, or GitHub Actions logs on this project's services to inspect redacted build and runtime streams."
              />
            ) : (
              <div className="max-h-112 space-y-1.5 overflow-y-auto rounded-xl border border-sf-line bg-sf-panel p-3.5 font-mono text-xs">
                {projectLogs.slice(0, 60).map((log) => (
                  <p key={log.id} className="break-words text-foreground/90">
                    <span className="text-muted-foreground">
                      {log.timestamp.slice(11, 19)} [{log.provider}]{" "}
                    </span>
                    <span
                      className={
                        log.level === "error"
                          ? "text-status-alert"
                          : log.level === "warn"
                            ? "text-status-warn"
                            : ""
                      }
                    >
                      {log.message}
                    </span>
                  </p>
                ))}
              </div>
            )}
          </div>
          </div>
        </div>
      ) : null}

      {/* Tab 5: Project Settings */}
      {tab === "settings" ? (
        <div className="space-y-5">
          <div className="border-b border-sf-line pb-4">
            <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
              Project Settings
            </h1>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Repository tracking, environment, and danger zone for {project.name}
            </p>
          </div>
          <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Card padding="default" className="border-sf-line bg-sf-panel">
            <form onSubmit={onSaveSettings} className="space-y-3.5">
              <h2 className="text-sm font-medium text-foreground">Project details</h2>
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
                <div>
                  <Label htmlFor="edit-proj-name" className="mb-1.5">
                    Name
                  </Label>
                  <Input
                    id="edit-proj-name"
                    required
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="edit-proj-env" className="mb-1.5">
                    Environment
                  </Label>
                  <Select value={editEnv} onValueChange={setEditEnv}>
                    <SelectTrigger id="edit-proj-env" size="md">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="production">Production</SelectItem>
                      <SelectItem value="staging">Staging</SelectItem>
                      <SelectItem value="preview">Preview</SelectItem>
                      <SelectItem value="development">Development</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="edit-add-repo" className="mb-1">
                  Tracked GitHub repositories
                </Label>
                {editRepos.length > 0 ? (
                  <div className="space-y-1.5">
                    {editRepos.map((repo, idx) => (
                      <div
                        key={repo.repoFullName}
                        className="flex items-center justify-between gap-2 rounded-lg border border-sf-line bg-sf-inset px-3 py-2 text-xs"
                      >
                        <span className="inline-flex min-w-0 items-center gap-2">
                          <GitBranch
                            className="size-3.5 shrink-0 text-muted-foreground"
                            aria-hidden
                          />
                          <span className="truncate font-mono text-foreground">
                            {repo.repoFullName}
                          </span>
                          <span className="shrink-0 font-mono text-muted-foreground">
                            · {repo.defaultBranch}
                          </span>
                          {idx === 0 && editRepos.length > 1 ? (
                            <Badge variant="neutral" size="sm">
                              Primary
                            </Badge>
                          ) : null}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setEditRepos((prev) =>
                              prev.filter((r) => r.repoFullName !== repo.repoFullName),
                            )
                          }
                          aria-label={`Remove ${repo.repoFullName}`}
                          className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                        >
                          <X className="size-3.5" aria-hidden />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    No repositories attached yet. Add one below.
                  </p>
                )}

                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_6.5rem_auto]">
                  <Input
                    id="edit-add-repo"
                    value={newRepoName}
                    onChange={(e) => setNewRepoName(e.target.value)}
                    placeholder="owner/repo"
                    className="font-mono text-xs"
                  />
                  <Input
                    aria-label="Branch"
                    value={newRepoBranch}
                    onChange={(e) => setNewRepoBranch(e.target.value)}
                    placeholder="main"
                    className="font-mono text-xs"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    onClick={() => {
                      const clean = newRepoName.trim();
                      if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(clean)) {
                        toast.error("Use owner/repo format");
                        return;
                      }
                      if (
                        editRepos.some(
                          (r) => r.repoFullName.toLowerCase() === clean.toLowerCase(),
                        )
                      ) {
                        setNewRepoName("");
                        return;
                      }
                      setEditRepos((prev) => [
                        ...prev,
                        {
                          repoFullName: clean,
                          defaultBranch: newRepoBranch.trim() || "main",
                        },
                      ]);
                      setNewRepoName("");
                      setNewRepoBranch("main");
                    }}
                  >
                    <Plus className="size-3.5" aria-hidden />
                    Add repo
                  </Button>
                </div>
              </div>

              <div>
                <Label htmlFor="edit-proj-desc" className="mb-1.5">
                  Description
                </Label>
                <Input
                  id="edit-proj-desc"
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                />
              </div>

              <div className="pt-1">
                <Button type="submit" size="md" disabled={updateProject.isPending}>
                  {updateProject.isPending ? "Saving…" : "Save changes"}
                </Button>
              </div>
            </form>
          </Card>

          <Card padding="default" className="h-fit border-status-alert/25 bg-sf-panel">
            <div className="flex items-center gap-2 text-accent-ink">
              <AlertTriangle className="size-4" aria-hidden />
              <h2 className="text-sm font-medium">Delete project</h2>
            </div>
            <p className="mt-2 text-xs/relaxed text-muted-foreground">
              Deleting this project removes the board and frees a plan slot. Everything
              running in your own cloud accounts stays online untouched.
            </p>
            <Button
              variant="danger"
              size="sm"
              className="mt-4"
              onClick={() => setDeleteOpen(true)}
            >
              <Trash2 className="size-3.5" aria-hidden />
              Delete project
            </Button>
          </Card>
          </div>
        </div>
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
