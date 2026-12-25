import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import Search from "reicon-react/icons/Search";
import { DataTableSkeleton } from "~/components/section-skeletons";
import { EmptyState, formatRelative } from "~/components/ui";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";

export const Route = createFileRoute("/audit")({
  component: AuditPage,
});

export function AuditPage() {
  const { data: session } = authClient.useSession();
  const orgId = session?.session?.activeOrganizationId ?? undefined;
  const [searchQuery, setSearchQuery] = useState("");

  const audit = useQuery({
    queryKey: ["audit", orgId],
    queryFn: () => api.listAuditEvents(orgId),
    enabled: Boolean(session?.user),
  });

  const allItems = audit.data?.items ?? [];
  const q = searchQuery.trim().toLowerCase();
  const visibleItems = useMemo(() => {
    if (!q) return allItems;
    return allItems.filter(
      (ev) =>
        ev.action.toLowerCase().includes(q) ||
        ev.actorType.toLowerCase().includes(q) ||
        ev.resourceType.toLowerCase().includes(q) ||
        (ev.resourceId ?? "").toLowerCase().includes(q),
    );
  }, [allItems, q]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sf-line pb-4">
        <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
          Audit Trail
        </h1>
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          {visibleItems.length} event{visibleItems.length === 1 ? "" : "s"}
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-72">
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
            placeholder="Search actions, actors, or resources"
            aria-label="Search audit events"
            className="h-8 w-full rounded-lg border border-sf-line bg-sf-control pr-3 pl-8 text-xs text-foreground placeholder:text-muted-foreground/80 transition-colors focus:border-sf-line-strong focus:bg-sf-panel focus:outline-none"
          />
        </div>
      </div>

      <p className="max-w-[78ch] text-[13px]/relaxed text-muted-foreground">
        Append-only record of workspace auth events, connection syncs, Infra Board
        mappings, and read-only MCP tool invocations.
      </p>

      {audit.isLoading ? (
        <DataTableSkeleton rows={8} cols={4} />
      ) : visibleItems.length === 0 ? (
        <EmptyState
          title="No audit events yet"
          description={
            allItems.length === 0
              ? "Actions taken by teammates, API keys, and AI agents appear here permanently."
              : "No audit events match your search."
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-sf-line bg-sf-panel">
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-sf-line bg-sf-inset/60 text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 font-medium">Action</th>
                <th className="px-4 py-2.5 font-medium">Actor</th>
                <th className="px-4 py-2.5 font-medium">Resource</th>
                <th className="px-4 py-2.5 text-right font-medium">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sf-line">
              {visibleItems.map((ev) => (
                <tr key={ev.id} className="hover:bg-sf-hover">
                  <td className="px-4 py-2.5 font-mono text-xs text-foreground">
                    {ev.action}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-muted-foreground">
                    {ev.actorType}
                    {ev.actorId ? ` · ${ev.actorId.slice(0, 8)}` : ""}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground">
                    {ev.resourceType}
                    {ev.resourceId ? `/${ev.resourceId.slice(0, 8)}` : ""}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                    {formatRelative(ev.createdAt)}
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
