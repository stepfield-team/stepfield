import { Input, SegmentedTabs, toast } from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import Search from "reicon-react/icons/Search";
import { IncidentListCard } from "~/components/incident-list-card";
import { ProjectFilter } from "~/components/project-filter";
import { IncidentsListSkeleton } from "~/components/section-skeletons";
import { EmptyState } from "~/components/ui";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";

type IncidentStatusFilter = "all" | "open" | "investigating" | "resolved";

export function IncidentsPage() {
  const { data: session } = authClient.useSession();
  const orgId = session?.session?.activeOrganizationId ?? undefined;
  const queryClient = useQueryClient();
  const [projectId, setProjectId] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<IncidentStatusFilter>("all");

  const incidents = useQuery({
    queryKey: ["incidents", orgId, projectId],
    queryFn: () => api.listIncidents(orgId, projectId || null),
    enabled: Boolean(session?.user && orgId),
  });

  const projectsQuery = useQuery({
    queryKey: ["projects", orgId],
    queryFn: () => api.listProjects(orgId),
    enabled: Boolean(session?.user && orgId),
  });

  const projectNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const proj of projectsQuery.data?.items ?? []) {
      map.set(proj.id, proj.name);
    }
    return map;
  }, [projectsQuery.data?.items]);

  const updateStatus = useMutation({
    mutationFn: (args: { id: string; status: "open" | "investigating" | "resolved" }) =>
      api.updateIncident(args.id, { status: args.status }, orgId),
    onSuccess: (_data, vars) => {
      toast.success(`Incident marked ${vars.status}`);
      void queryClient.invalidateQueries({ queryKey: ["incidents"] });
      void queryClient.invalidateQueries({ queryKey: ["overview"] });
    },
    onError: (err) => {
      toast.error("Could not update incident", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

  const allItems = incidents.data?.items ?? [];
  const q = searchQuery.trim().toLowerCase();
  const searchMatched = useMemo(() => {
    if (!q) return allItems;
    return allItems.filter(
      (inc) =>
        inc.title.toLowerCase().includes(q) ||
        inc.summary.toLowerCase().includes(q) ||
        (inc.rootCauseCommitSha ?? "").toLowerCase().includes(q),
    );
  }, [allItems, q]);

  const counts = useMemo(
    () => ({
      all: searchMatched.length,
      open: searchMatched.filter((i) => i.status === "open").length,
      investigating: searchMatched.filter((i) => i.status === "investigating").length,
      resolved: searchMatched.filter((i) => i.status === "resolved").length,
    }),
    [searchMatched],
  );

  const visibleItems = useMemo(() => {
    if (statusFilter === "all") return searchMatched;
    return searchMatched.filter((i) => i.status === statusFilter);
  }, [searchMatched, statusFilter]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sf-line pb-4">
        <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
          Incidents
        </h1>
        <ProjectFilter
          orgId={orgId}
          value={projectId}
          onChange={setProjectId}
          size="sm"
          className="w-46"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-64">
          <Search
            size={14}
            weight="Outline"
            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            type="search"
            size="sm"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search incidents"
            aria-label="Search incidents"
            className="pl-8"
          />
        </div>

        <SegmentedTabs
          ariaLabel="Filter incidents by status"
          size="sm"
          value={statusFilter}
          onValueChange={setStatusFilter}
          items={[
            { id: "all", label: "All", count: counts.all },
            { id: "open", label: "Open", count: counts.open },
            { id: "investigating", label: "Investigating", count: counts.investigating },
            { id: "resolved", label: "Resolved", count: counts.resolved },
          ]}
        />
      </div>

      <p className="max-w-[78ch] text-[13px]/relaxed text-muted-foreground">
        Sentinel-detected regressions correlated directly with production deployments and
        commit SHAs.
      </p>

      {incidents.isLoading ? (
        <IncidentsListSkeleton rows={5} />
      ) : visibleItems.length === 0 ? (
        <EmptyState
          title="No incidents recorded"
          description={
            allItems.length === 0
              ? "Failed production deployments and sentinel alerts appear here automatically with root-cause commit links."
              : "Try clearing your search or status filter."
          }
        />
      ) : (
        <div className="space-y-2.5">
          {visibleItems.map((inc) => (
            <IncidentListCard
              key={inc.id}
              incident={inc}
              projectName={inc.projectId ? (projectNames.get(inc.projectId) ?? null) : null}
              isUpdating={
                updateStatus.isPending && updateStatus.variables?.id === inc.id
              }
              onUpdateStatus={(status) =>
                updateStatus.mutate({ id: inc.id, status })
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}
