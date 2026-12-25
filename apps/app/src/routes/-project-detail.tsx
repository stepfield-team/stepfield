import { GitBranch } from "@stepfield/icons/GitBranch";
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
} from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import {
  ArrowLeft,
  BarChart3,
  Layers,
  Plus,
  Rocket,
  Settings,
  Terminal,
  Trash2,
  Undo2,
  AlertTriangle,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { InfraCanvas } from "~/components/infra-board/infra-canvas";
import { ProjectAnalyticsPanel } from "~/components/project-analytics-panel";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import {
  CardListSkeleton,
  DataTableSkeleton,
  ProjectDetailSkeleton,
  TopologySkeleton,
} from "~/components/section-skeletons";
import { EmptyState, StatusPill, formatRelative } from "~/components/ui";
import { WorkspaceLink } from "~/components/workspace-link";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";
import { buildWorkspacePath } from "~/lib/workspace-routes";

type ProjectTab = "board" | "analytics" | "deployments" | "incidents" | "settings";

function parseInitialTab(searchStr: string): ProjectTab {
  const raw = new URLSearchParams(searchStr).get("tab");
  if (
    raw === "board" ||
    raw === "analytics" ||
    raw === "deployments" ||
    raw === "incidents" ||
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
  const { data: session } = authClient.useSession();
  const orgId = session?.session?.activeOrganizationId ?? undefined;

  const [tab, setTab] = useState<ProjectTab>(() => parseInitialTab(searchStr));
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [addServiceOpen, setAddServiceOpen] = useState(false);

  useEffect(() => {
    const requested = new URLSearchParams(searchStr).get("tab");
    if (
      requested === "board" ||
      requested === "analytics" ||
      requested === "deployments" ||
      requested === "incidents" ||
      requested === "settings"
    ) {
      setTab(requested);
    }
  }, [searchStr]);

  const projectQuery = useQuery({
    queryKey: ["project", orgId, projectSlug],
    queryFn: () => api.getProject(projectSlug, orgId),
    enabled: Boolean(session?.user && orgId),
  });

  const project = projectQuery.data;

  const boardQuery = useQuery({
    queryKey: ["project-board", orgId, project?.id],
    queryFn: () => api.getProjectBoard(project!.id, orgId),
    enabled: Boolean(orgId && project?.id),
  });

  const deploymentsQuery = useQuery({
    queryKey: ["deployments", orgId, project?.id],
    queryFn: () => api.listDeployments(orgId, project!.id),
    enabled: Boolean(orgId && project?.id),
  });

  const servicesQuery = useQuery({
    queryKey: ["services", orgId, project?.id],
    queryFn: () => api.listServices(orgId, project!.id),
    enabled: Boolean(orgId && project?.id),
  });

  const incidentsQuery = useQuery({
    queryKey: ["incidents", orgId, project?.id],
    queryFn: () => api.listIncidents(orgId, project!.id),
    enabled: Boolean(orgId && project?.id),
  });

  const logsQuery = useQuery({
    queryKey: ["logs", orgId, project?.id],
    queryFn: () => api.listLogs(orgId, project!.id),
    enabled: Boolean(orgId && project?.id && tab === "incidents"),
  });

  // Editable settings form synced to loaded project
  const [editName, setEditName] = useState("");
  const [editEnv, setEditEnv] = useState("production");
  const [editRepo, setEditRepo] = useState("");
  const [editBranch, setEditBranch] = useState("main");
  const [editDesc, setEditDesc] = useState("");

  useEffect(() => {
    if (!project) return;
    setEditName(project.name);
    setEditEnv(project.environment);
    setEditRepo(project.repoFullName ?? "");
    setEditBranch(project.defaultBranch ?? "main");
    setEditDesc(project.description ?? "");
  }, [project]);

  const updateProject = useMutation({
    mutationFn: () =>
      api.updateProject(
        project!.id,
        {
          name: editName.trim(),
          environment: editEnv as "production" | "staging" | "preview" | "development",
          repoFullName: editRepo.trim() || null,
          defaultBranch: editRepo.trim() ? editBranch.trim() || "main" : null,
          description: editDesc.trim() || null,
        },
        orgId,
      ),
    onSuccess: () => {
      setNotice({ kind: "ok", text: "Project settings saved." });
      void queryClient.invalidateQueries({ queryKey: ["project", orgId, projectSlug] });
      void queryClient.invalidateQueries({ queryKey: ["projects", orgId] });
    },
    onError: (err) => {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not update project.",
      });
    },
  });

  const deleteProject = useMutation({
    mutationFn: () => api.deleteProject(project!.id, orgId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["projects", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["billing", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["overview", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["analytics", orgId] });
      setDeleteOpen(false);
      void navigate({ href: buildWorkspacePath(orgSlug, "projects") });
    },
  });

  const proposeRollback = useMutation({
    mutationFn: (payload: {
      provider: string;
      projectId: string;
      targetDeploymentId: string;
    }) =>
      api.createApproval(
        {
          projectId: project!.id,
          action: "deployment:rollback",
          targetSummary: `Rollback ${payload.provider} deployment to ${payload.targetDeploymentId}`,
          payload,
          expiresInMinutes: 60,
        },
        orgId,
      ),
    onSuccess: (created) => {
      setNotice({
        kind: "ok",
        text: `Queued rollback proposal ${created.id.slice(0, 8)} for human approval.`,
      });
      void queryClient.invalidateQueries({ queryKey: ["approvals"] });
    },
  });

  const updateIncident = useMutation({
    mutationFn: (args: { id: string; status: "open" | "investigating" | "resolved" }) =>
      api.updateIncident(args.id, { status: args.status }, orgId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["incidents", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["project", orgId, projectSlug] });
      void queryClient.invalidateQueries({ queryKey: ["analytics", orgId] });
    },
  });

  if (projectQuery.isLoading) {
    return <ProjectDetailSkeleton />;
  }

  if (!project) {
    return (
      <div className="py-8">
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
    setNotice(null);
    updateProject.mutate();
  }

  return (
    <div className="space-y-5">
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sf-line pb-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <WorkspaceLink
              href={buildWorkspacePath(orgSlug, "projects")}
              aria-label="Back to projects"
              className="inline-flex size-7 items-center justify-center rounded-lg border border-sf-line bg-sf-control text-muted-foreground transition-colors hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" aria-hidden />
            </WorkspaceLink>
            <h1 className="truncate text-xl font-medium tracking-[-0.02em] text-foreground">
              {project.name}
            </h1>
            <Badge variant="neutral" size="sm">
              {project.environment}
            </Badge>
            {project.repoFullName ? (
              <span className="hidden items-center gap-1 rounded-full border border-sf-line bg-sf-inset px-2.5 py-0.5 font-mono text-xs text-muted-foreground sm:inline-flex">
                <GitBranch size={12} aria-hidden />
                {project.repoFullName}
                {project.defaultBranch ? ` · ${project.defaultBranch}` : ""}
              </span>
            ) : null}
          </div>
        </div>

        {/* Tab switcher inline in header for spacious full-height Infra Board */}
        <div
          role="tablist"
          aria-label="Project sections"
          className="inline-flex max-w-full overflow-x-auto rounded-xl border border-sf-line bg-sf-inset p-0.5"
        >
          {(
            [
              { id: "board" as const, label: "Infra Board", icon: Layers },
              { id: "analytics" as const, label: "Analytics", icon: BarChart3 },
              {
                id: "deployments" as const,
                label: `Deployments (${projectDeps.length})`,
                icon: Rocket,
              },
              {
                id: "incidents" as const,
                label: `Logs & Incidents`,
                icon: Terminal,
              },
              { id: "settings" as const, label: "Settings", icon: Settings },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => {
                  setNotice(null);
                  setTab(t.id);
                }}
                className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-[10px] px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                  tab === t.id
                    ? "bg-sf-elevated text-foreground ring-1 ring-sf-line"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Icon className="size-3.5" aria-hidden />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {notice ? (
        <div
          role={notice.kind === "error" ? "alert" : "status"}
          className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs ${
            notice.kind === "error"
              ? "border-status-alert/35 bg-accent-soft text-accent-ink"
              : "border-status-ok/30 bg-status-ok/10 text-status-ok"
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="shrink-0 cursor-pointer opacity-75 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {/* Tab 1: Interactive Project Infra Board */}
      {tab === "board" ? (
        boardQuery.isLoading || !boardQuery.data || !orgId ? (
          <TopologySkeleton />
        ) : (
          <InfraCanvas
            orgId={orgId}
            orgSlug={orgSlug}
            projectId={project.id}
            projectSlug={project.slug}
            projectName={project.name}
            defaultBranch={project.defaultBranch ?? "main"}
            board={boardQuery.data}
            projectDeployments={projectDeps}
            addDialogOpen={addServiceOpen}
            onAddDialogOpenChange={setAddServiceOpen}
            onNotice={setNotice}
          />
        )
      ) : null}

      {/* Tab 2: Project-Wise Analytics */}
      {tab === "analytics" && orgId ? (
        <ProjectAnalyticsPanel
          orgId={orgId}
          orgSlug={orgSlug}
          projectId={project.id}
          projectName={project.name}
          services={projectSvcs}
          onOpenAddService={() => {
            setTab("board");
            setAddServiceOpen(true);
          }}
        />
      ) : null}

      {/* Tab 3: Scoped Project Deployments */}
      {tab === "deployments" ? (
        deploymentsQuery.isLoading ? (
          <DataTableSkeleton rows={5} cols={7} />
        ) : projectDeps.length === 0 ? (
          <EmptyState
            title="No deployments in this project yet"
            description="Only deployments for this project's GitHub repository and deployments triggered from the Infra Board appear here."
            action={
              <Button
                variant="accent"
                size="sm"
                onClick={() => {
                  setTab("board");
                  setAddServiceOpen(true);
                }}
              >
                <Plus className="size-3.5" aria-hidden />
                Deploy on Infra Board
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
                  <th className="px-4 py-2.5 font-medium">Origin</th>
                  <th className="px-4 py-2.5 font-medium">Provider</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Duration</th>
                  <th className="px-4 py-2.5 font-medium">Started</th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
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
                        {dep.origin === "stepfield" ? "Stepfield" : "GitHub repo"}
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
                      {dep.status === "ready" &&
                      (dep.provider === "vercel" ||
                        dep.provider === "render" ||
                        dep.provider === "railway") ? (
                        <Button
                          variant="secondary"
                          size="xs"
                          disabled={proposeRollback.isPending}
                          onClick={() =>
                            proposeRollback.mutate({
                              provider: dep.provider,
                              projectId: String(dep.metadata.projectName ?? dep.serviceId ?? ""),
                              targetDeploymentId: dep.externalDeploymentId,
                            })
                          }
                        >
                          <Undo2 className="size-3" aria-hidden />
                          Rollback
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}

      {/* Tab 4: Logs & Incidents */}
      {tab === "incidents" ? (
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
      ) : null}

      {/* Tab 5: Project Settings */}
      {tab === "settings" ? (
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

              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_7rem]">
                <div>
                  <Label htmlFor="edit-proj-repo" className="mb-1.5">
                    Tracked GitHub repository (owner/repo)
                  </Label>
                  <Input
                    id="edit-proj-repo"
                    value={editRepo}
                    onChange={(e) => setEditRepo(e.target.value)}
                    placeholder="acme/storefront"
                    className="font-mono text-xs"
                  />
                </div>
                <div>
                  <Label htmlFor="edit-proj-branch" className="mb-1.5">
                    Branch
                  </Label>
                  <Input
                    id="edit-proj-branch"
                    value={editBranch}
                    onChange={(e) => setEditBranch(e.target.value)}
                    className="font-mono text-xs"
                  />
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
      ) : null}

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
