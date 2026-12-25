import { Button } from "@stepfield/ui";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { InfraCanvas } from "~/components/infra-board/infra-canvas";
import { ProjectFilter } from "~/components/project-filter";
import { TopologySkeleton } from "~/components/section-skeletons";
import { EmptyState } from "~/components/ui";
import { WorkspaceLink } from "~/components/workspace-link";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";
import { buildWorkspacePath } from "~/lib/workspace-routes";

export const Route = createFileRoute("/board")({
  component: BoardPage,
});

export function BoardPage() {
  const { data: session } = authClient.useSession();
  const { data: orgs } = authClient.useListOrganizations();
  const orgId = session?.session?.activeOrganizationId ?? undefined;
  const activeSlug = orgs?.find((o) => o.id === orgId)?.slug ?? "";
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const projectsQuery = useQuery({
    queryKey: ["projects", orgId],
    queryFn: () => api.listProjects(orgId),
    enabled: Boolean(session?.user && orgId),
  });

  const projects = projectsQuery.data?.items ?? [];
  const activeProject =
    projects.find((p) => p.id === selectedProjectId) ?? projects[0] ?? null;

  const boardQuery = useQuery({
    queryKey: ["project-board", orgId, activeProject?.id],
    queryFn: () => api.getProjectBoard(activeProject!.id, orgId),
    enabled: Boolean(orgId && activeProject?.id),
  });

  const depsQuery = useQuery({
    queryKey: ["deployments", orgId, activeProject?.id],
    queryFn: () => api.listDeployments(orgId, activeProject!.id),
    enabled: Boolean(orgId && activeProject?.id),
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sf-line pb-4">
        <div>
          <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
            Infra Board
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Design, wire, and one-click deploy services across your connected cloud accounts.
          </p>
        </div>
        <ProjectFilter
          orgId={orgId}
          value={activeProject?.id ?? ""}
          onChange={setSelectedProjectId}
          size="sm"
          className="w-52"
        />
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

      {projectsQuery.isLoading || (activeProject && boardQuery.isLoading) ? (
        <TopologySkeleton />
      ) : !activeProject || !boardQuery.data || !orgId ? (
        <EmptyState
          title="Create a project to open its Infra Board"
          description="Each project has an interactive visual canvas where you can deploy and wire services across Vercel, Render, Railway, Neon, Supabase, Upstash, and Cloudflare DNS."
          action={
            <Button asChild variant="primary" size="sm">
              <WorkspaceLink
                href={activeSlug ? buildWorkspacePath(activeSlug, "projects") : "/projects"}
              >
                Go to Projects
              </WorkspaceLink>
            </Button>
          }
        />
      ) : (
        <InfraCanvas
          orgId={orgId}
          orgSlug={activeSlug}
          projectId={activeProject.id}
          projectSlug={activeProject.slug}
          projectName={activeProject.name}
          defaultBranch={activeProject.defaultBranch ?? "main"}
          board={boardQuery.data}
          projectDeployments={depsQuery.data?.items ?? []}
          addDialogOpen={addOpen}
          onAddDialogOpenChange={setAddOpen}
          onNotice={setNotice}
        />
      )}
    </div>
  );
}
