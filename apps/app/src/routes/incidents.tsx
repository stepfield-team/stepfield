import { Button, Input, SegmentedTabs, toast } from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import Search from "reicon-react/icons/Search";
import { ProjectFilter } from "~/components/project-filter";
import { CardListSkeleton } from "~/components/section-skeletons";
import {
  EmptyState,
  StatusPill,
  formatRelative,
} from "~/components/ui";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";

export const Route = createFileRoute("/incidents")({
  component: IncidentsPage,
});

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
        <CardListSkeleton rows={5} />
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
        <div className="divide-y divide-sf-line overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
          {visibleItems.map((inc) => (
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
                <h2 className="mt-2 text-[13px] font-medium text-foreground">{inc.title}</h2>
                <p className="mt-1 max-w-[70ch] text-xs/relaxed text-muted-foreground">
                  {inc.summary}
                </p>
                {inc.rootCauseCommitSha ? (
                  <p className="mt-2 font-mono text-xs text-accent-ink">
                    Root-cause commit: {inc.rootCauseCommitSha.slice(0, 12)}
                  </p>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {inc.status !== "investigating" && inc.status !== "resolved" ? (
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() =>
                      updateStatus.mutate({ id: inc.id, status: "investigating" })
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
                      updateStatus.mutate({ id: inc.id, status: "resolved" })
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
  );
}
