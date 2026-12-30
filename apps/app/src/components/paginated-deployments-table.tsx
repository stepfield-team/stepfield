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
} from "@stepfield/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ExternalLink, RotateCcw } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import Search from "reicon-react/icons/Search";
import { ProjectFilter } from "~/components/project-filter";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { DataTableSkeleton } from "~/components/section-skeletons";
import { TablePagination } from "~/components/table-pagination";
import { EmptyState, StatusPill, formatRelative } from "~/components/ui";
import { api } from "~/lib/api";

type DepStatusFilter = "all" | "ready" | "building" | "error";
type OriginFilter = "all" | "provider_sync" | "github_repo";

const PROVIDER_FILTER_OPTIONS: ReadonlyArray<{ id: string; label: string }> = [
  { id: "all", label: "All providers" },
  { id: "coolify", label: "Coolify" },
  { id: "vercel", label: "Vercel" },
  { id: "github", label: "GitHub" },
  { id: "render", label: "Render" },
  { id: "railway", label: "Railway" },
  { id: "fly", label: "Fly.io" },
  { id: "netlify", label: "Netlify" },
];

const ENV_FILTER_OPTIONS: ReadonlyArray<{ id: string; label: string }> = [
  { id: "all", label: "All environments" },
  { id: "production", label: "Production" },
  { id: "preview", label: "Preview" },
  { id: "staging", label: "Staging" },
];

function formatDuration(ms: number | null | undefined): string {
  if (typeof ms !== "number" || ms <= 0) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

export function PaginatedDeploymentsTable({
  orgId,
  projectId: fixedProjectId = null,
  title = "Deployments",
  subtitle,
  showProjectColumn = false,
  headerAction,
  emptyAction,
}: {
  orgId: string | undefined;
  projectId?: string | null;
  title?: string;
  subtitle?: string;
  showProjectColumn?: boolean;
  headerAction?: ReactNode;
  emptyAction?: ReactNode;
}) {
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const effectiveProjectId = fixedProjectId ?? (selectedProjectId || null);

  const [originFilter, setOriginFilter] = useState<OriginFilter>("all");
  const [statusFilter, setStatusFilter] = useState<DepStatusFilter>("all");
  const [providerFilter, setProviderFilter] = useState("all");
  const [envFilter, setEnvFilter] = useState("all");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(searchInput.trim()), 250);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    setPage(1);
  }, [
    effectiveProjectId,
    originFilter,
    statusFilter,
    providerFilter,
    envFilter,
    debouncedSearch,
    pageSize,
  ]);

  const depsQuery = useQuery({
    queryKey: [
      "deployments-page",
      orgId,
      effectiveProjectId ?? "all",
      originFilter,
      statusFilter,
      providerFilter,
      envFilter,
      debouncedSearch,
      page,
      pageSize,
    ],
    queryFn: () =>
      api.listDeployments(orgId, effectiveProjectId, {
        origin: originFilter,
        status: statusFilter,
        provider: providerFilter,
        environment: envFilter,
        search: debouncedSearch || null,
        page,
        pageSize,
      }),
    enabled: Boolean(orgId),
    placeholderData: keepPreviousData,
  });

  const projectsQuery = useQuery({
    queryKey: ["projects", orgId],
    queryFn: () => api.listProjects(orgId),
    enabled: Boolean(orgId && showProjectColumn),
  });

  const projectNameById = new Map(
    (projectsQuery.data?.items ?? []).map((p) => [p.id, p.name]),
  );

  const items = depsQuery.data?.items ?? [];
  const total = depsQuery.data?.total ?? items.length;
  const totalPages = depsQuery.data?.totalPages ?? 1;
  const counts = depsQuery.data?.countsByStatus ?? {
    all: total,
    ready: items.filter((d) => d.status === "ready").length,
    building: items.filter((d) => d.status === "building" || d.status === "queued").length,
    error: items.filter((d) => d.status === "error").length,
  };

  const hasActiveFilters = Boolean(
    debouncedSearch ||
      originFilter !== "all" ||
      statusFilter !== "all" ||
      providerFilter !== "all" ||
      envFilter !== "all" ||
      (showProjectColumn && selectedProjectId),
  );

  const resetFilters = () => {
    setSearchInput("");
    setDebouncedSearch("");
    setOriginFilter("all");
    setStatusFilter("all");
    setProviderFilter("all");
    setEnvFilter("all");
    if (showProjectColumn) setSelectedProjectId("");
    setPage(1);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sf-line pb-3.5">
        <div className="min-w-0">
          <h1 className="text-[18px]/tight font-semibold tracking-[-0.02em] text-foreground">
            {title}
          </h1>
          {subtitle ? (
            <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SegmentedTabs
            ariaLabel="Filter by deployment source"
            size="xs"
            value={originFilter}
            onValueChange={setOriginFilter}
            items={[
              { id: "all", label: "All tracked" },
              { id: "provider_sync", label: "Cloud providers" },
              { id: "github_repo", label: "GitHub repos" },
            ]}
          />

          {showProjectColumn ? (
            <ProjectFilter
              orgId={orgId}
              value={selectedProjectId}
              onChange={setSelectedProjectId}
              size="sm"
              className="w-44"
            />
          ) : null}

          {headerAction}
        </div>
      </div>

      {/* Unified Filter Bar */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-sf-line bg-sf-panel p-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="relative min-w-52 flex-1 sm:max-w-xs">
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
              placeholder="Search commits, branches, or providers…"
              aria-label="Search deployments"
              className="pl-8"
            />
          </div>

          <SegmentedTabs
            ariaLabel="Filter deployments by status"
            size="sm"
            value={statusFilter}
            onValueChange={setStatusFilter}
            items={[
              { id: "all", label: "All", count: counts.all },
              { id: "ready", label: "Ready", count: counts.ready },
              { id: "building", label: "Building", count: counts.building },
              { id: "error", label: "Error", count: counts.error },
            ]}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-sf-line/70 pt-2.5">
          <Select value={providerFilter} onValueChange={setProviderFilter}>
            <SelectTrigger size="xs" className="w-36" aria-label="Filter by provider">
              <SelectValue placeholder="All providers" />
            </SelectTrigger>
            <SelectContent>
              {PROVIDER_FILTER_OPTIONS.map((opt) => (
                <SelectItem key={opt.id} value={opt.id}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={envFilter} onValueChange={setEnvFilter}>
            <SelectTrigger size="xs" className="w-40" aria-label="Filter by environment">
              <SelectValue placeholder="All environments" />
            </SelectTrigger>
            <SelectContent>
              {ENV_FILTER_OPTIONS.map((opt) => (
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

      {depsQuery.isLoading ? (
        <DataTableSkeleton rows={7} cols={showProjectColumn ? 9 : 8} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No tracked deployments found"
          description={
            hasActiveFilters
              ? "Try clearing your search, provider, environment, or status filter."
              : effectiveProjectId
                ? "Map live hosting services on this project's Infra Board or sync a connected provider to view releases."
                : "Create a project and map your deployed services from Vercel, Railway, Render, Fly.io, Netlify, Coolify, or GitHub to start tracking releases."
          }
          action={
            hasActiveFilters ? (
              <Button variant="secondary" size="sm" onClick={resetFilters}>
                Reset filters
              </Button>
            ) : (
              emptyAction
            )
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-sf-line bg-sf-inset/60 text-xs text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Commit / ID</th>
                  <th className="px-4 py-2.5 font-medium">Summary</th>
                  {showProjectColumn ? (
                    <th className="px-4 py-2.5 font-medium">Project</th>
                  ) : null}
                  <th className="px-4 py-2.5 font-medium">Source</th>
                  <th className="px-4 py-2.5 font-medium">Provider</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Duration</th>
                  <th className="px-4 py-2.5 font-medium">Started</th>
                  <th className="px-4 py-2.5 text-right font-medium">Link</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sf-line">
                {items.map((dep) => (
                  <tr key={dep.id} className="transition-colors hover:bg-sf-hover">
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs text-accent-ink">
                      {dep.commitSha?.slice(0, 7) ?? dep.externalDeploymentId.slice(0, 10)}
                    </td>
                    <td className="max-w-72 truncate px-4 py-2.5 text-foreground">
                      {dep.commitMessage ?? "—"}
                    </td>
                    {showProjectColumn ? (
                      <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted-foreground">
                        {dep.projectId
                          ? (projectNameById.get(dep.projectId) ?? "Project")
                          : "Workspace"}
                      </td>
                    ) : null}
                    <td className="whitespace-nowrap px-4 py-2.5">
                      <Badge variant="neutral" size="sm">
                        {dep.origin === "github_repo" ? "GitHub repo" : "Provider sync"}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1.5">
                        <BrandMark
                          id={dep.provider as BrandMarkId}
                          className="size-3.5 text-foreground"
                        />
                        {dep.provider}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      <StatusPill status={dep.status} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs tabular-nums text-muted-foreground">
                      {formatDuration(dep.durationMs)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs tabular-nums text-muted-foreground">
                      {formatRelative(dep.startedAt)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right">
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
            isFetching={depsQuery.isFetching}
            itemLabel="deployments"
          />
        </div>
      )}
    </div>
  );
}
