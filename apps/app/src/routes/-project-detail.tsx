import { GitBranch } from "@stepfield/icons/GitBranch";
import ArrowLeft from "reicon-react/icons/ArrowLeft";
import Link from "reicon-react/icons/Link";
import LinkBroken from "reicon-react/icons/LinkBroken";
import Trash from "reicon-react/icons/Trash";
import Undo from "reicon-react/icons/Undo";
import Warning from "reicon-react/icons/Warning";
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
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import {
  CardListSkeleton,
  DataTableSkeleton,
  ProjectDetailSkeleton,
  TopologySkeleton,
} from "~/components/section-skeletons";
import { TopologyBoard } from "~/components/topology-board";
import {
  EmptyState,
  StatusPill,
  formatRelative,
} from "~/components/ui";
import { WorkspaceLink } from "~/components/workspace-link";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";
import { buildWorkspacePath } from "~/lib/workspace-routes";

type ProjectTab = "deployments" | "board" | "services" | "incidents" | "settings";

export function ProjectDetailPage({
  orgSlug,
  projectSlug,
}: {
  orgSlug: string;
  projectSlug: string;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: session } = authClient.useSession();
  const orgId = session?.session?.activeOrganizationId ?? undefined;

  const [tab, setTab] = useState<ProjectTab>("deployments");
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [selectedServiceToLink, setSelectedServiceToLink] = useState("");

  const projectQuery = useQuery({
    queryKey: ["project", orgId, projectSlug],
    queryFn: () => api.getProject(projectSlug, orgId),
    enabled: Boolean(session?.user && orgId),
  });

  const project = projectQuery.data;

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

  const allServicesQuery = useQuery({
    queryKey: ["services", orgId, "all"],
    queryFn: () => api.listServices(orgId, null),
    enabled: Boolean(orgId && project?.id && tab === "services"),
  });

  const incidentsQuery = useQuery({
    queryKey: ["incidents", orgId, project?.id],
    queryFn: () => api.listIncidents(orgId, project!.id),
    enabled: Boolean(orgId && project?.id),
  });

  const topologyQuery = useQuery({
    queryKey: ["topology", orgId, project?.id],
    queryFn: () => api.getTopology(orgId, project!.id),
    enabled: Boolean(orgId && project?.id && tab === "board"),
  });

  // Editable form state synced to loaded project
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
      setDeleteOpen(false);
      void navigate({ href: buildWorkspacePath(orgSlug, "projects") });
    },
  });

  const linkService = useMutation({
    mutationFn: (args: { serviceId: string; targetProjectId: string | null }) =>
      api.assignServiceProject(args.serviceId, args.targetProjectId, orgId),
    onSuccess: (_, vars) => {
      setSelectedServiceToLink("");
      setNotice({
        kind: "ok",
        text: vars.targetProjectId
          ? "Service linked — its deployments and incidents now appear in this project."
          : "Service unlinked from this project.",
      });
      void queryClient.invalidateQueries({ queryKey: ["services", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["deployments", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["incidents", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["project", orgId, projectSlug] });
      void queryClient.invalidateQueries({ queryKey: ["projects", orgId] });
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

  const linkableServices = (allServicesQuery.data?.items ?? []).filter(
    (s) => s.projectId !== project.id,
  );
  const projectDeps = deploymentsQuery.data?.items ?? [];
  const projectSvcs = servicesQuery.data?.items ?? [];
  const projectIncs = incidentsQuery.data?.items ?? [];

  function onSaveSettings(e: FormEvent) {
    e.preventDefault();
    setNotice(null);
    updateProject.mutate();
  }

  return (
    <div className="space-y-6">
      <div>
        <WorkspaceLink
          href={buildWorkspacePath(orgSlug, "projects")}
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft size={14} aria-hidden />
          Projects
        </WorkspaceLink>

        <div className="mt-3 flex flex-wrap items-start justify-between gap-4 border-b border-sf-line pb-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
                {project.name}
              </h1>
              <Badge variant="neutral" size="sm">
                {project.environment}
              </Badge>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              <span className="font-mono">{project.slug}</span>
              {project.repoFullName ? (
                <span className="inline-flex items-center gap-1 font-mono">
                  <GitBranch size={13} aria-hidden />
                  {project.repoFullName}
                  {project.defaultBranch ? ` · ${project.defaultBranch}` : ""}
                </span>
              ) : null}
            </div>
            {project.description ? (
              <p className="mt-2 max-w-[66ch] text-xs/relaxed text-muted-foreground">
                {project.description}
              </p>
            ) : null}
          </div>

          <div className="flex items-center gap-4 text-xs">
            <div className="text-right">
              <p className="font-mono text-sm font-medium tabular-nums text-foreground">
                {project.counts?.deployments ?? projectDeps.length}
              </p>
              <p className="text-muted-foreground">deployments</p>
            </div>
            <div className="h-6 w-px bg-sf-chip" />
            <div className="text-right">
              <p className="font-mono text-sm font-medium tabular-nums text-foreground">
                {project.counts?.services ?? projectSvcs.length}
              </p>
              <p className="text-muted-foreground">services</p>
            </div>
          </div>
        </div>
      </div>

      {/* Tab switcher */}
      <div
        role="tablist"
        aria-label="Project sections"
        className="inline-flex max-w-full overflow-x-auto rounded-xl border border-sf-line bg-background p-0.5"
      >
        {(
          [
            { id: "deployments" as const, label: `Deployments (${projectDeps.length})` },
            { id: "board" as const, label: "Infra Board" },
            { id: "services" as const, label: `Services (${projectSvcs.length})` },
            { id: "incidents" as const, label: `Incidents (${projectIncs.length})` },
            { id: "settings" as const, label: "Settings" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => {
              setNotice(null);
              setTab(t.id);
            }}
            className={`h-8 cursor-pointer rounded-[10px] px-3 text-xs font-medium transition-colors ${
              tab === t.id
                ? "bg-sf-elevated text-foreground shadow-[0_1px_2px_rgba(0,0,0,0.45)]"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {notice ? (
        <div
          role={notice.kind === "error" ? "alert" : "status"}
          className={`rounded-xl border px-3.5 py-2.5 text-xs ${
            notice.kind === "error"
              ? "border-status-alert/35 bg-accent-soft text-accent-ink"
              : "border-status-ok/30 bg-status-ok/10 text-status-ok"
          }`}
        >
          {notice.text}
        </div>
      ) : null}

      {tab === "deployments" ? (
        deploymentsQuery.isLoading ? (
          <DataTableSkeleton rows={5} cols={7} />
        ) : projectDeps.length === 0 ? (
          <EmptyState
            title="No deployments in this project yet"
            description="Link a synced GitHub or Vercel service under the Services tab (or set the matching owner/repo in Settings) to stream this project's deployments."
            action={
              <Button variant="secondary" size="sm" onClick={() => setTab("services")}>
                <Link size={15} aria-hidden />
                Link org service
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-sf-line bg-sf-panel">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-sf-line bg-sf-inset/60 text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Commit / ID</th>
                  <th className="px-4 py-2.5 font-medium">Message</th>
                  <th className="px-4 py-2.5 font-medium">Provider</th>
                  <th className="px-4 py-2.5 font-medium">Environment</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Started</th>
                  <th className="px-4 py-2.5 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sf-line">
                {projectDeps.map((dep) => (
                  <tr key={dep.id} className="hover:bg-sf-hover">
                    <td className="px-4 py-2.5 font-mono text-xs text-accent-ink">
                      {dep.commitSha?.slice(0, 7) ?? dep.externalDeploymentId.slice(0, 8)}
                    </td>
                    <td className="max-w-72 truncate px-4 py-2.5 text-foreground">
                      {dep.commitMessage ?? "—"}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">
                      {dep.provider}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">
                      {dep.environment}
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusPill status={dep.status} />
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs tabular-nums text-muted-foreground">
                      {formatRelative(dep.startedAt)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {dep.status === "ready" && dep.provider === "vercel" ? (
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
                          <Undo size={13} aria-hidden />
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

      {tab === "board" ? (
        topologyQuery.isLoading ? (
          <TopologySkeleton />
        ) : (topologyQuery.data?.nodes ?? []).length === 0 || !topologyQuery.data ? (
          <EmptyState
            title="No services mapped in this project yet"
            description="Link synced GitHub, Vercel, or Cloudflare DNS services under the Services tab to visualize this project's release topology."
            action={
              <Button variant="secondary" size="sm" onClick={() => setTab("services")}>
                <Link size={15} aria-hidden />
                Link org service
              </Button>
            }
          />
        ) : (
          <TopologyBoard topology={topologyQuery.data} className="h-120 min-h-96" />
        )
      ) : null}

      {tab === "services" ? (
        <div className="space-y-4">
          <Card padding="compact" className="flex flex-wrap items-center justify-between gap-3 border-sf-line bg-sf-panel">
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-foreground">
                Link an organization service
              </p>
              <p className="text-xs text-muted-foreground">
                Attaching a service automatically assigns its existing deployments and
                correlated incidents to this project.
              </p>
            </div>
            <div className="flex w-full items-center gap-2 sm:w-auto">
              <div className="min-w-52 flex-1 sm:flex-none">
                <Select
                  value={selectedServiceToLink}
                  onValueChange={setSelectedServiceToLink}
                >
                  <SelectTrigger size="sm" aria-label="Select service to link">
                    <SelectValue placeholder="Choose synced service…" />
                  </SelectTrigger>
                  <SelectContent>
                    {linkableServices.length === 0 ? (
                      <div className="px-2.5 py-2 text-xs text-muted-foreground">
                        No unlinked services available
                      </div>
                    ) : (
                      linkableServices.map((s) => (
                        <SelectItem key={s.id} value={s.id} description={`${s.provider} · ${s.kind}`}>
                          {s.name}
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
              </div>
              <Button
                size="sm"
                disabled={!selectedServiceToLink || linkService.isPending}
                onClick={() =>
                  linkService.mutate({
                    serviceId: selectedServiceToLink,
                    targetProjectId: project.id,
                  })
                }
              >
                <Link size={14} aria-hidden />
                Link
              </Button>
            </div>
          </Card>

          {projectSvcs.length === 0 ? (
            <EmptyState
              title="No services linked yet"
              description="Connect GitHub or Vercel in Connections first, then link its services here."
            />
          ) : (
            <div className="divide-y divide-sf-line overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
              {projectSvcs.map((svc) => (
                <div
                  key={svc.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-medium text-foreground">
                        {svc.name}
                      </span>
                      <StatusPill status={svc.status} />
                    </div>
                    <p className="mt-1 font-mono text-xs text-muted-foreground">
                      {svc.provider} · {svc.kind}
                      {svc.region ? ` · ${svc.region}` : ""}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="xs"
                    disabled={linkService.isPending}
                    onClick={() =>
                      linkService.mutate({ serviceId: svc.id, targetProjectId: null })
                    }
                  >
                    <LinkBroken size={13} aria-hidden />
                    Unlink
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {tab === "incidents" ? (
        incidentsQuery.isLoading ? (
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
                  <h2 className="mt-2 text-[13px] font-medium text-foreground">
                    {inc.title}
                  </h2>
                  <p className="mt-1 text-xs/relaxed text-muted-foreground">{inc.summary}</p>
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
        )
      ) : null}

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
                    Repository (owner/repo)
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
              <Warning size={17} weight="Filled" aria-hidden />
              <h2 className="text-sm font-medium">Delete project</h2>
            </div>
            <p className="mt-2 text-xs/relaxed text-muted-foreground">
              Deleting this project detaches its services, deployments, and incidents back
              to the organization without deleting synced history.
            </p>
            <Button
              variant="danger"
              size="sm"
              className="mt-4"
              onClick={() => setDeleteOpen(true)}
            >
              <Trash size={14} aria-hidden />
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
              This removes the project record and frees up a slot in your plan quota.
              Synced deployments and services remain in your organization.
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
