import { Button } from "@stepfield/ui";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { ProjectFilter } from "~/components/project-filter";
import { TopologySkeleton } from "~/components/section-skeletons";
import { TopologyBoard } from "~/components/topology-board";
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
  const [projectId, setProjectId] = useState("");

  const topology = useQuery({
    queryKey: ["topology", orgId, projectId],
    queryFn: () => api.getTopology(orgId, projectId || null),
    enabled: Boolean(session?.user && orgId),
  });

  const hasNodes = (topology.data?.nodes ?? []).length > 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sf-line pb-4">
        <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
          Live Infra Board
        </h1>
        <ProjectFilter
          orgId={orgId}
          value={projectId}
          onChange={setProjectId}
          size="sm"
          className="w-46"
        />
      </div>

      <p className="max-w-[78ch] text-[13px]/relaxed text-muted-foreground">
        Interactive topology linking synced repositories, hosts, and DNS zones without
        migration.
      </p>

      {topology.isLoading ? (
        <TopologySkeleton />
      ) : !hasNodes || !topology.data ? (
        <EmptyState
          title="No services mapped yet"
          description={
            projectId
              ? "Link synced services to this project to map its release topology."
              : "Connect GitHub, Vercel, or Cloudflare DNS to populate your live release topology."
          }
          action={
            <Button asChild variant="primary" size="sm">
              <WorkspaceLink
                href={
                  activeSlug
                    ? buildWorkspacePath(activeSlug, "connections")
                    : "/connections"
                }
              >
                Connect provider
              </WorkspaceLink>
            </Button>
          }
        />
      ) : (
        <TopologyBoard topology={topology.data} className="min-h-110 flex-1 rounded-xl" />
      )}
    </div>
  );
}
