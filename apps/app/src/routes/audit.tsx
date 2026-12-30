import {
  Badge,
  Button,
  Input,
  SegmentedTabs,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@stepfield/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ChevronDown, ChevronRight, RefreshCw, RotateCcw } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import Search from "reicon-react/icons/Search";
import { DataTableSkeleton } from "~/components/section-skeletons";
import { TablePagination } from "~/components/table-pagination";
import { EmptyState, formatRelative } from "~/components/ui";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";

export const Route = createFileRoute("/audit")({
  component: AuditPage,
});

type CategoryFilter = "all" | "projects" | "connections" | "incidents" | "billing" | "mcp";
type ActorTypeFilter = "all" | "user" | "agent" | "api_key" | "system";
type RangeFilter = "24h" | "7d" | "30d" | "90d" | "all";

const RANGE_OPTIONS: ReadonlyArray<{ id: RangeFilter; label: string }> = [
  { id: "24h", label: "Last 24 hours" },
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "90d", label: "Last 90 days" },
  { id: "all", label: "All retained" },
];

const ACTOR_OPTIONS: ReadonlyArray<{ id: ActorTypeFilter; label: string }> = [
  { id: "all", label: "All actors" },
  { id: "user", label: "Team members" },
  { id: "agent", label: "AI agents" },
  { id: "api_key", label: "API keys" },
  { id: "system", label: "System" },
];

function getInitials(label: string): string {
  const parts = label.trim().split(/[\s@._-]+/).filter(Boolean);
  if (parts.length === 0) return "S";
  if (parts.length === 1) return parts[0]!.slice(0, 1).toUpperCase();
  return (parts[0]!.slice(0, 1) + parts[1]!.slice(0, 1)).toUpperCase();
}

function actorTypeBadge(actorType: string): string {
  if (actorType === "agent") return "AI Agent";
  if (actorType === "api_key") return "API Key";
  if (actorType === "system") return "System";
  return "Member";
}

function resourceTypeLabel(resourceType: string): string {
  switch (resourceType) {
    case "provider_connection":
      return "Connection";
    case "agent_policy":
      return "MCP Policy";
    case "organization":
      return "Workspace";
    case "project":
      return "Project";
    case "service":
      return "Service";
    case "incident":
      return "Incident";
    default:
      return resourceType.replaceAll("_", " ");
  }
}

export function AuditPage() {
  const { data: session } = authClient.useSession();
  const orgId = session?.session?.activeOrganizationId ?? undefined;

  const [category, setCategory] = useState<CategoryFilter>("all");
  const [actorType, setActorType] = useState<ActorTypeFilter>("all");
  const [range, setRange] = useState<RangeFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(searchInput.trim()), 250);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    setPage(1);
  }, [category, actorType, range, debouncedSearch, pageSize]);

  const audit = useQuery({
    queryKey: ["audit", orgId, category, actorType, range, debouncedSearch, page, pageSize],
    queryFn: () =>
      api.listAuditEvents(orgId, {
        page,
        pageSize,
        category,
        actorType,
        range,
        search: debouncedSearch || undefined,
      }),
    enabled: Boolean(session?.user && orgId),
    placeholderData: keepPreviousData,
  });

  const items = audit.data?.items ?? [];
  const total = audit.data?.total ?? items.length;
  const totalPages = audit.data?.totalPages ?? 1;
  const retentionDays = audit.data?.retentionDays;
  const counts = audit.data?.countsByCategory ?? {
    all: total,
    projects: 0,
    connections: 0,
    incidents: 0,
    billing: 0,
    mcp: 0,
  };

  const hasActiveFilters = Boolean(
    debouncedSearch || category !== "all" || actorType !== "all" || range !== "all",
  );

  const resetFilters = () => {
    setSearchInput("");
    setDebouncedSearch("");
    setCategory("all");
    setActorType("all");
    setRange("all");
    setPage(1);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sf-line pb-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[18px]/tight font-semibold tracking-[-0.02em] text-foreground">
              Audit Trail
            </h1>
            {retentionDays ? (
              <Badge variant="neutral" size="sm">
                {retentionDays}d retention
              </Badge>
            ) : null}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Append-only history of workspace changes, provider syncs, incident updates, billing events, and MCP activity.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select value={range} onValueChange={(v) => setRange(v as RangeFilter)}>
            <SelectTrigger size="sm" className="w-36" aria-label="Time window">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {RANGE_OPTIONS.map((opt) => (
                <SelectItem key={opt.id} value={opt.id}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="secondary"
                size="icon-sm"
                aria-label="Refresh audit events"
                disabled={audit.isFetching}
                onClick={() => void audit.refetch()}
                className="border-sf-line-strong bg-sf-control hover:bg-sf-hover"
              >
                <RefreshCw
                  className={`size-3.5 ${audit.isFetching ? "animate-spin" : ""}`}
                  aria-hidden
                />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">Refresh audit trail</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Unified Filter Toolbar */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-sf-line bg-sf-panel p-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="relative min-w-52 flex-1 sm:max-w-sm">
            <Search
              size={14}
              weight="Outline"
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              size="sm"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search events, providers, or metadata…"
              aria-label="Search audit events"
              className="pl-8"
            />
          </div>

          <SegmentedTabs
            ariaLabel="Filter audit events by category"
            size="sm"
            value={category}
            onValueChange={setCategory}
            items={[
              { id: "all", label: "All", count: counts.all },
              { id: "projects", label: "Projects", count: counts.projects },
              { id: "connections", label: "Connections", count: counts.connections },
              { id: "incidents", label: "Incidents", count: counts.incidents },
              { id: "billing", label: "Billing", count: counts.billing },
              { id: "mcp", label: "MCP", count: counts.mcp },
            ]}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-sf-line/70 pt-2.5">
          <Select value={actorType} onValueChange={(v) => setActorType(v as ActorTypeFilter)}>
            <SelectTrigger size="xs" className="w-36" aria-label="Filter by actor type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ACTOR_OPTIONS.map((opt) => (
                <SelectItem key={opt.id} value={opt.id}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {hasActiveFilters ? (
            <Button
              variant="ghost"
              size="xs"
              onClick={resetFilters}
              className="ml-auto text-muted-foreground hover:text-foreground"
            >
              <RotateCcw className="size-3" aria-hidden />
              Reset filters
            </Button>
          ) : null}
        </div>
      </div>

      {audit.isLoading ? (
        <DataTableSkeleton rows={8} cols={5} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No audit events matched"
          description={
            hasActiveFilters
              ? "Try broadening the time window or resetting active filters."
              : "Actions taken by teammates, API keys, and AI agents appear here permanently."
          }
          action={
            hasActiveFilters ? (
              <Button variant="secondary" size="sm" onClick={resetFilters}>
                Reset filters
              </Button>
            ) : null
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-sf-line bg-sf-inset/60 text-xs text-muted-foreground">
                <tr>
                  <th className="w-8 py-2.5 pl-3 pr-1 font-medium" aria-label="Expand" />
                  <th className="px-3 py-2.5 font-medium">Event</th>
                  <th className="w-52 px-3 py-2.5 font-medium">Actor</th>
                  <th className="w-52 px-3 py-2.5 font-medium">Target</th>
                  <th className="w-32 px-4 py-2.5 text-right font-medium">When</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sf-line">
                {items.map((ev) => {
                  const isExpanded = expandedId === ev.id;
                  const actorName = ev.actorLabel ?? ev.actorType;
                  const title = ev.title ?? ev.action;
                  const summary = ev.summary ?? "";
                  const resLabel = ev.resourceLabel ?? ev.resourceType;
                  const resType = resourceTypeLabel(ev.resourceType);

                  return (
                    <Fragment key={ev.id}>
                      <tr
                        onClick={() => setExpandedId(isExpanded ? null : ev.id)}
                        className={`cursor-pointer transition-colors hover:bg-sf-hover ${
                          isExpanded ? "bg-sf-hover/70" : ""
                        }`}
                      >
                        <td className="py-3 pl-3 pr-1 text-muted-foreground">
                          {isExpanded ? (
                            <ChevronDown className="size-3.5" aria-hidden />
                          ) : (
                            <ChevronRight className="size-3.5" aria-hidden />
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <div className="font-medium text-foreground">{title}</div>
                          {summary && summary !== title ? (
                            <p className="mt-0.5 max-w-md truncate text-xs text-muted-foreground">
                              {summary}
                            </p>
                          ) : null}
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-2">
                            <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-sf-line bg-sf-inset text-xs font-medium text-foreground">
                              {getInitials(actorName)}
                            </span>
                            <div className="min-w-0">
                              <div className="truncate text-xs font-medium text-foreground">
                                {actorName}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {actorTypeBadge(ev.actorType)}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-2">
                            <Badge variant="neutral" size="sm" className="shrink-0">
                              {resType}
                            </Badge>
                            <span className="truncate text-xs text-foreground/90">
                              {resLabel}
                            </span>
                          </div>
                        </td>
                        <td
                          className="whitespace-nowrap px-4 py-3 text-right font-mono text-xs tabular-nums text-muted-foreground"
                          title={new Date(ev.createdAt).toLocaleString()}
                        >
                          {formatRelative(ev.createdAt)}
                        </td>
                      </tr>

                      {isExpanded ? (
                        <tr className="bg-sf-inset/80">
                          <td colSpan={5} className="px-4 py-3 text-xs">
                            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 pb-2.5 text-muted-foreground">
                              <span>
                                Action:{" "}
                                <span className="font-mono text-foreground">{ev.action}</span>
                              </span>
                              <span>
                                Time:{" "}
                                <span className="font-mono text-foreground">
                                  {new Date(ev.createdAt).toLocaleString()}
                                </span>
                              </span>
                              {ev.actorEmail ? (
                                <span>
                                  Email:{" "}
                                  <span className="font-mono text-foreground">
                                    {ev.actorEmail}
                                  </span>
                                </span>
                              ) : null}
                              {ev.resourceId ? (
                                <span>
                                  Resource ID:{" "}
                                  <span className="font-mono text-foreground">
                                    {ev.resourceId}
                                  </span>
                                </span>
                              ) : null}
                              {ev.requestId ? (
                                <span>
                                  Request:{" "}
                                  <span className="font-mono text-foreground">
                                    {ev.requestId.slice(0, 12)}
                                  </span>
                                </span>
                              ) : null}
                            </div>
                            {Object.keys(ev.metadata ?? {}).length > 0 ? (
                              <pre className="max-h-56 overflow-auto rounded-lg border border-sf-line bg-background p-3 font-mono text-xs/relaxed whitespace-pre-wrap break-all text-foreground">
                                {JSON.stringify(ev.metadata, null, 2)}
                              </pre>
                            ) : null}
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          <TablePagination
            page={page}
            pageSize={pageSize}
            total={total}
            totalPages={totalPages}
            onPageChange={setPage}
            onPageSizeChange={(next) => {
              setPageSize(next);
              setPage(1);
            }}
            isFetching={audit.isFetching}
            itemLabel="events"
          />
        </div>
      )}
    </div>
  );
}
