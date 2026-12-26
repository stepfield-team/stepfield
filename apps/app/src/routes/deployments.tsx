import { Badge } from "@stepfield/ui";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { useMemo, useState } from "react";
import Search from "reicon-react/icons/Search";
import { ProjectFilter } from "~/components/project-filter";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { DataTableSkeleton } from "~/components/section-skeletons";
import { EmptyState, StatusPill, formatRelative } from "~/components/ui";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";

export const Route = createFileRoute("/deployments")({
  component: DeploymentsPage,
});

type DepStatusFilter = "all" | "ready" | "building" | "error";
type OriginFilter = "all" | "provider_sync" | "github_repo";

function formatDuration(ms: number | null | undefined): string {
  if (typeof ms !== "number" || ms <= 0) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

export function DeploymentsPage() {
  const { data: session } = authClient.useSession();
  const orgId = session?.session?.activeOrganizationId ?? undefined;
  const [projectId, setProjectId] = useState("");
  const [originFilter, setOriginFilter] = useState<OriginFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<DepStatusFilter>("all");

  const deps = useQuery({
    queryKey: ["deployments", orgId, projectId, originFilter],
    queryFn: () => api.listDeployments(orgId, projectId || null, originFilter),
    enabled: Boolean(session?.user && orgId),
  });

  const projects = useQuery({
    queryKey: ["projects", orgId],
    queryFn: () => api.listProjects(orgId),
    enabled: Boolean(session?.user && orgId),
  });

  const projectNameById = new Map((projects.data?.items ?? []).map((p) => [p.id, p.name]));

  const allItems = deps.data?.items ?? [];
  const q = searchQuery.trim().toLowerCase();
  const searchMatched = useMemo(() => {
    if (!q) return allItems;
    return allItems.filter(
      (d) =>
        (d.commitSha ?? "").toLowerCase().includes(q) ||
        (d.commitMessage ?? "").toLowerCase().includes(q) ||
        d.provider.toLowerCase().includes(q) ||
        d.environment.toLowerCase().includes(q) ||
        d.externalDeploymentId.toLowerCase().includes(q),
    );
  }, [allItems, q]);

  const counts = useMemo(
    () => ({
      all: searchMatched.length,
      ready: searchMatched.filter((d) => d.status === "ready").length,
      building: searchMatched.filter(
        (d) => d.status === "building" || d.status === "queued",
      ).length,
      error: searchMatched.filter((d) => d.status === "error").length,
    }),
    [searchMatched],
  );

  const visibleItems = useMemo(() => {
    if (statusFilter === "all") return searchMatched;
    if (statusFilter === "building") {
      return searchMatched.filter((d) => d.status === "building" || d.status === "queued");
    }
    return searchMatched.filter((d) => d.status === statusFilter);
  }, [searchMatched, statusFilter]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sf-line pb-4">
        <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
          Deployments
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Filter by deployment source"
            className="inline-flex rounded-lg border border-sf-line bg-sf-inset p-0.5"
          >
            {(
              [
                { id: "all" as const, label: "All tracked" },
                { id: "provider_sync" as const, label: "Cloud providers" },
                { id: "github_repo" as const, label: "GitHub repos" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setOriginFilter(opt.id)}
                className={`h-7 cursor-pointer rounded-md px-2.5 text-xs font-medium transition-colors ${
                  originFilter === opt.id
                    ? "bg-sf-elevated text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <ProjectFilter
            orgId={orgId}
            value={projectId}
            onChange={setProjectId}
            size="sm"
            className="w-46"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-64">
          <Search
            size={14}
            weight="Outline"
            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search commits or providers"
            aria-label="Search deployments"
            className="h-8 w-full rounded-lg border border-sf-line bg-sf-control pr-3 pl-8 text-xs text-foreground placeholder:text-muted-foreground/80 transition-colors focus:border-sf-line-strong focus:bg-sf-panel focus:outline-none"
          />
        </div>

        <div
          role="group"
          aria-label="Filter deployments by status"
          className="flex flex-wrap items-center gap-1.5"
        >
          {(
            [
              { id: "all" as const, label: "All", count: counts.all },
              { id: "ready" as const, label: "Ready", count: counts.ready },
              { id: "building" as const, label: "Building", count: counts.building },
              { id: "error" as const, label: "Error", count: counts.error },
            ] as const
          ).map((pill) => {
            const active = statusFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                aria-pressed={active}
                onClick={() => setStatusFilter(pill.id)}
                className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium whitespace-nowrap transition-colors ${
                  active
                    ? "bg-foreground text-background"
                    : "border border-sf-line bg-transparent text-muted-foreground hover:border-sf-line-strong hover:text-foreground"
                }`}
              >
                <span>{pill.label}</span>
                <span
                  className={`font-mono tabular-nums ${
                    active ? "text-background/75" : "text-muted-foreground/80"
                  }`}
                >
                  {pill.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <p className="max-w-[78ch] text-[13px]/relaxed text-muted-foreground">
        Read-only deployment timeline scoped strictly to repositories and live services
        mapped inside your Stepfield projects—never cluttered with unrelated repos.
      </p>

      {deps.isLoading ? (
        <DataTableSkeleton rows={7} cols={8} />
      ) : visibleItems.length === 0 ? (
        <EmptyState
          title="No tracked deployments found"
          description={
            projectId
              ? "Map live hosting services on this project's Infra Board or sync a connected provider to view releases."
              : allItems.length === 0
                ? "Create a project and map your deployed services from Vercel, Railway, Render, Fly.io, Netlify, Coolify, or GitHub to start tracking releases."
                : "Try clearing your search, source, or status filter."
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-sf-line bg-sf-panel">
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-sf-line bg-sf-inset/60 text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">Commit / ID</th>
                <th className="px-4 py-2.5 font-medium">Summary</th>
                <th className="px-4 py-2.5 font-medium">Project</th>
                <th className="px-4 py-2.5 font-medium">Source</th>
                <th className="px-4 py-2.5 font-medium">Provider</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Duration</th>
                <th className="px-4 py-2.5 font-medium">Started</th>
                <th className="px-4 py-2.5 text-right font-medium">Link</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sf-line">
              {visibleItems.map((dep) => (
                <tr key={dep.id} className="hover:bg-sf-hover">
                  <td className="px-4 py-2.5 font-mono text-xs text-accent-ink">
                    {dep.commitSha?.slice(0, 7) ?? dep.externalDeploymentId.slice(0, 10)}
                  </td>
                  <td className="max-w-72 truncate px-4 py-2.5 text-foreground">
                    {dep.commitMessage ?? "—"}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-muted-foreground">
                    {dep.projectId ? (projectNameById.get(dep.projectId) ?? "Project") : "Workspace"}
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
  );
}
