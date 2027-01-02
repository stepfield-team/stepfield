import type {
  ActiveServiceVersion,
  ReleaseGroup,
  ReleaseScope,
  ReleaseServiceState,
  Service,
} from "@stepfield/contracts";
import {
  Badge,
  Button,
  Card,
  Input,
  SegmentedTabs,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@stepfield/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  Clock,
  ExternalLink,
  GitBranch,
  GitCommitHorizontal,
  Layers,
  RotateCcw,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import Search from "reicon-react/icons/Search";
import { ProjectFilter } from "~/components/project-filter";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { DataTableSkeleton, DeploymentsListSkeleton } from "~/components/section-skeletons";
import { TablePagination } from "~/components/table-pagination";
import { EmptyState, StatusPill, formatRelative } from "~/components/ui";
import { api } from "~/lib/api";
import { buildProviderFilterOptions } from "~/lib/provider-filters";

type ViewMode = "releases" | "events";
type DepStatusFilter = "all" | "ready" | "building" | "error";
type OriginFilter = "all" | "provider_sync" | "github_repo";

const ENV_FILTER_OPTIONS: ReadonlyArray<{ id: string; label: string }> = [
  { id: "all", label: "All environments" },
  { id: "production", label: "Production" },
  { id: "preview", label: "Preview" },
  { id: "staging", label: "Staging" },
];

const SCOPE_FILTER_OPTIONS: ReadonlyArray<{ id: string; label: string }> = [
  { id: "all", label: "All scopes" },
  { id: "multi_service", label: "Multi-service" },
  { id: "fullstack", label: "Full stack" },
  { id: "frontend", label: "Frontend" },
  { id: "backend", label: "Backend" },
  { id: "repo_only", label: "GitHub only" },
  { id: "manual", label: "Manual" },
];

const SCOPE_TEXT_LABEL: Record<ReleaseScope, string> = {
  multi_service: "Multi-service",
  fullstack: "Full stack",
  frontend: "Frontend",
  backend: "Backend",
  repo_only: "GitHub only",
  manual: "Manual",
};

function formatDuration(ms: number | null | undefined): string {
  if (typeof ms !== "number" || ms <= 0) return "—";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

function ServiceStatusIcon({ status }: { status: ReleaseServiceState["status"] }) {
  if (status === "ready") {
    return <CheckCircle2 className="size-3.5 shrink-0 text-status-ok" aria-hidden />;
  }
  if (status === "error") {
    return <AlertCircle className="size-3.5 shrink-0 text-status-alert" aria-hidden />;
  }
  if (status === "building" || status === "queued") {
    return <Clock className="size-3.5 shrink-0 text-status-warn" aria-hidden />;
  }
  return <Clock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />;
}

function ReleaseGroupCard({
  group,
  showProjectBadge,
  liveDeploymentIds,
  isLiveRelease,
  expanded,
  onToggle,
}: {
  group: ReleaseGroup;
  showProjectBadge: boolean;
  liveDeploymentIds: Set<string>;
  isLiveRelease: boolean;
  expanded: boolean;
  onToggle: () => void;
}) {
  const deployedServices = group.services.filter((s) => s.role === "deployed");
  const unchangedServices = group.services.filter((s) => s.role === "unchanged");

  const isSupersededGithubFailure =
    group.scope === "repo_only" &&
    group.status === "error" &&
    group.isLatestCommit === false;

  const statusBadge = isSupersededGithubFailure ? (
    <Badge variant="neutral" size="sm" radius="md">
      <span>Superseded</span>
    </Badge>
  ) : group.status === "error" ? (
    <StatusPill
      status="error"
      label={
        group.failedCount > 0 && group.deployedCount > 1
          ? `${group.failedCount}/${group.deployedCount} failed`
          : "Failed"
      }
    />
  ) : group.status === "building" || group.status === "queued" ? (
      <StatusPill
        status={group.status}
        label={
          group.deployedCount > 1
            ? `${group.deployedCount - group.buildingCount}/${group.deployedCount} building`
            : undefined
        }
      />
    ) : group.status === "ready" ? (
      isLiveRelease ? (
        <StatusPill status="ready" label="Live" />
      ) : (
        <Badge variant="neutral" size="sm" radius="md">
          <span>Deployed</span>
        </Badge>
      )
    ) : (
      <StatusPill status={group.status} />
    );

  return (
    <Card
      padding="none"
      className="overflow-hidden border-sf-line bg-sf-panel transition-colors hover:border-sf-line-strong"
    >
      {/* Clickable release header */}
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className="flex w-full cursor-pointer flex-col gap-3 p-4 text-left transition-colors hover:bg-sf-hover/55 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        {/* Top row: Commit headline + SHA + single clear status badge + Time */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-md border border-sf-line-strong bg-sf-control px-1.5 py-0.5 font-mono text-xs text-accent-ink">
                <GitCommitHorizontal className="size-3 shrink-0" aria-hidden />
                {group.shortSha ?? "manual"}
              </span>

              <h3 className="min-w-0 truncate text-[14px]/5 font-medium text-foreground">
                {group.commitMessage ||
                  (group.shortSha ? `Release ${group.shortSha}` : "Manual provider deployment")}
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
              {showProjectBadge && group.projectName ? (
                <span className="font-medium text-foreground/80">{group.projectName}</span>
              ) : null}

              <span>
                {group.scope === "repo_only" && group.unmatchedReason === "awaiting"
                  ? "Awaiting host"
                  : SCOPE_TEXT_LABEL[group.scope]}
              </span>

              {group.isPartial ? (
                <span className="font-mono tabular-nums">
                  {group.deployedCount}/{group.totalComputeCount} updated
                </span>
              ) : group.deployedCount > 1 ? (
                <span className="font-mono tabular-nums">
                  {group.deployedCount} services
                </span>
              ) : null}

              {group.branch ? (
                <span className="inline-flex items-center gap-1 font-mono">
                  <GitBranch className="size-3 shrink-0" aria-hidden />
                  <span className="max-w-40 truncate">{group.branch}</span>
                </span>
              ) : null}

              <span className="capitalize">{group.environment}</span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            {statusBadge}

            {group.totalDurationMs ? (
              <span className="hidden font-mono text-xs tabular-nums text-muted-foreground sm:inline">
                {formatDuration(group.totalDurationMs)}
              </span>
            ) : null}

            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              {formatRelative(group.startedAt)}
            </span>

            <ChevronDown
              className={`size-4 text-muted-foreground transition-transform duration-150 ${
                expanded ? "rotate-180" : ""
              }`}
              aria-hidden
            />
          </div>
        </div>

        {/* Service version chips strip (immediately shows deployed vs unchanged!) */}
        {group.services.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-sf-line pt-2.5">
            {deployedServices.map((svc) => (
              <span
                key={`dep-${svc.serviceId}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sf-line-strong bg-sf-control px-2.5 py-1 text-xs"
              >
                <BrandMark
                  id={svc.provider as BrandMarkId}
                  className="size-3.5 shrink-0 text-foreground"
                />
                <span className="max-w-36 truncate font-medium text-foreground">
                  {svc.serviceName}
                </span>
                <ServiceStatusIcon status={svc.status} />
                {svc.durationMs ? (
                  <span className="font-mono tabular-nums text-muted-foreground">
                    {formatDuration(svc.durationMs)}
                  </span>
                ) : null}
              </span>
            ))}

            {unchangedServices.map((svc) => (
              <span
                key={`keep-${svc.serviceId}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-sf-line bg-sf-inset/45 px-2.5 py-1 text-xs text-muted-foreground"
              >
                <BrandMark
                  id={svc.provider as BrandMarkId}
                  className="size-3.5 shrink-0 opacity-65"
                />
                <span className="max-w-36 truncate">{svc.serviceName}</span>
                <span className="font-mono text-xs opacity-80">
                  kept {svc.shortSha ?? "live"}
                </span>
              </span>
            ))}
          </div>
        ) : group.hasGithubEvent ? (
          <div className="flex items-center gap-2 border-t border-sf-line pt-2.5 text-xs text-muted-foreground">
            {group.unmatchedReason === "awaiting" ? (
              <>
                <Clock className="size-3.5 shrink-0 text-status-warn" aria-hidden />
                <span>
                  GitHub commit detected — checking linked hosting services for matching builds.
                </span>
              </>
            ) : group.unmatchedReason === "superseded" ? (
              <span>
                Superseded by a newer commit — no matching host build was recorded on this project.
              </span>
            ) : (
              <span>
                No matching hosting build reported for this GitHub commit yet.
              </span>
            )}
          </div>
        ) : null}
      </button>

      {/* Expandable per-service breakdown */}
      {expanded ? (
        <div className="border-t border-sf-line bg-sf-inset/35">
          {group.services.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-sf-line text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">Service</th>
                    <th className="px-4 py-2 font-medium">Provider</th>
                    <th className="px-4 py-2 font-medium">Change</th>
                    <th className="px-4 py-2 font-medium">Version</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 font-medium">Duration</th>
                    <th className="px-4 py-2 text-right font-medium">Link</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-sf-line">
                  {group.services.map((svc) => (
                    <tr key={`${svc.role}-${svc.serviceId}`} className="hover:bg-sf-hover/50">
                      <td className="px-4 py-2.5 font-medium text-foreground">
                        {svc.serviceName}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          <BrandMark
                            id={svc.provider as BrandMarkId}
                            className="size-3.5 text-foreground"
                          />
                          {svc.provider}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5">
                        <Badge
                          variant={svc.role === "deployed" ? "accent" : "outline"}
                          size="sm"
                          radius="md"
                        >
                          {svc.role === "deployed" ? "Redeployed" : "Unchanged"}
                        </Badge>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 font-mono text-muted-foreground">
                        {svc.shortSha ?? "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5">
                        {svc.deploymentId && liveDeploymentIds.has(svc.deploymentId) ? (
                          <StatusPill status="ready" label="Live" />
                        ) : svc.status === "ready" ? (
                          <Badge variant="neutral" size="sm" radius="md">
                            <span>{svc.role === "unchanged" ? "Active prior" : "Superseded"}</span>
                          </Badge>
                        ) : (
                          <StatusPill status={svc.status} />
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 font-mono tabular-nums text-muted-foreground">
                        {svc.role === "deployed" ? formatDuration(svc.durationMs) : "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right">
                        {svc.url ? (
                          <a
                            href={svc.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-muted-foreground hover:text-foreground"
                          >
                            Open
                            <ExternalLink className="size-3" aria-hidden />
                          </a>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {group.hasGithubEvent && group.githubUrl ? (
            <div className="flex items-center justify-between border-t border-sf-line px-4 py-2 text-xs text-muted-foreground">
              <span>Tracked from GitHub repository event</span>
              <a
                href={group.githubUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-medium text-foreground/85 hover:text-foreground"
              >
                View on GitHub
                <ExternalLink className="size-3" aria-hidden />
              </a>
            </div>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

export function PaginatedDeploymentsTable({
  orgId,
  projectId: fixedProjectId = null,
  services: providedServices,
  title = "Deployments",
  subtitle,
  showProjectColumn = false,
  headerAction,
  emptyAction,
}: {
  orgId: string | undefined;
  projectId?: string | null;
  services?: Service[];
  title?: string;
  subtitle?: string;
  showProjectColumn?: boolean;
  headerAction?: ReactNode;
  emptyAction?: ReactNode;
}) {
  const [viewMode, setViewMode] = useState<ViewMode>("releases");
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const effectiveProjectId = fixedProjectId ?? (selectedProjectId || null);

  const [originFilter, setOriginFilter] = useState<OriginFilter>("all");
  const [scopeFilter, setScopeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<DepStatusFilter>("all");
  const [providerFilter, setProviderFilter] = useState("all");
  const [envFilter, setEnvFilter] = useState("all");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(searchInput.trim()), 250);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    setPage(1);
  }, [
    viewMode,
    effectiveProjectId,
    originFilter,
    scopeFilter,
    statusFilter,
    providerFilter,
    envFilter,
    debouncedSearch,
    pageSize,
  ]);

  const releasesQuery = useQuery({
    queryKey: [
      "releases-page",
      orgId,
      effectiveProjectId ?? "all",
      scopeFilter,
      statusFilter,
      providerFilter,
      envFilter,
      debouncedSearch,
      page,
      pageSize,
    ],
    queryFn: () =>
      api.listReleases(orgId, effectiveProjectId, {
        scope: scopeFilter,
        status: statusFilter,
        provider: providerFilter,
        environment: envFilter,
        search: debouncedSearch || null,
        page,
        pageSize,
      }),
    enabled: Boolean(orgId && viewMode === "releases"),
    placeholderData: keepPreviousData,
    refetchInterval: (q) =>
      q.state.data?.items.some((g) => g.status === "building" || g.status === "queued")
        ? 10_000
        : false,
  });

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
    enabled: Boolean(orgId && viewMode === "events"),
    placeholderData: keepPreviousData,
    refetchInterval: (q) =>
      q.state.data?.items.some((d) => d.status === "building" || d.status === "queued")
        ? 10_000
        : false,
  });

  const servicesQuery = useQuery({
    queryKey: ["services", orgId, effectiveProjectId ?? "all"],
    queryFn: () => api.listServices(orgId, effectiveProjectId),
    enabled: Boolean(orgId && !providedServices),
  });

  const scopedServices = providedServices ?? servicesQuery.data?.items;

  const projectsQuery = useQuery({
    queryKey: ["projects", orgId],
    queryFn: () => api.listProjects(orgId),
    enabled: Boolean(orgId && showProjectColumn && viewMode === "events"),
  });

  const projectNameById = new Map(
    (projectsQuery.data?.items ?? []).map((p) => [p.id, p.name]),
  );

  const activeData = viewMode === "releases" ? releasesQuery.data : depsQuery.data;
  const activeVersions: ActiveServiceVersion[] = releasesQuery.data?.activeVersions ?? [];

  const providerOptions = useMemo(() => {
    const extra: string[] = [];
    for (const v of activeVersions) extra.push(v.provider);
    for (const g of releasesQuery.data?.items ?? []) {
      if (g.hasGithubEvent) extra.push("github");
      for (const s of g.services) {
        if (s.role === "deployed") extra.push(s.provider);
      }
    }
    for (const d of depsQuery.data?.items ?? []) {
      extra.push(d.provider);
    }
    return buildProviderFilterOptions({
      services: scopedServices ?? [],
      extraProviders: extra,
      mode: "deployments",
      selectedProvider: providerFilter,
    });
  }, [scopedServices, activeVersions, releasesQuery.data?.items, depsQuery.data?.items, providerFilter]);

  // Reset provider filter when switching project scope
  useEffect(() => {
    setProviderFilter("all");
  }, [effectiveProjectId]);

  useEffect(() => {
    if (providerFilter === "all" || !scopedServices) return;
    const valid = buildProviderFilterOptions({
      services: scopedServices,
      mode: "deployments",
    });
    if (!valid.some((o) => o.id === providerFilter)) {
      setProviderFilter("all");
    }
  }, [scopedServices, providerFilter]);
  const liveDeploymentIds = new Set<string>();
  const liveShortShas = new Set<string>();
  for (const v of activeVersions) {
    if (v.shortSha) liveShortShas.add(`${v.projectId ?? "org"}:${v.shortSha}`);
  }
  for (const g of releasesQuery.data?.items ?? []) {
    for (const s of g.services) {
      if (s.role === "deployed" && s.deploymentId && s.status === "ready") {
        const match = activeVersions.find(
          (v) => v.serviceId === s.serviceId && v.shortSha && v.shortSha === s.shortSha,
        );
        if (match) liveDeploymentIds.add(s.deploymentId);
      }
    }
  }
  const total = activeData?.total ?? 0;
  const totalPages = activeData?.totalPages ?? 1;
  const counts = activeData?.countsByStatus ?? { all: 0, ready: 0, building: 0, error: 0 };

  const hasActiveFilters = Boolean(
    debouncedSearch ||
      statusFilter !== "all" ||
      providerFilter !== "all" ||
      envFilter !== "all" ||
      (viewMode === "releases" ? scopeFilter !== "all" : originFilter !== "all") ||
      (showProjectColumn && selectedProjectId),
  );

  const resetFilters = () => {
    setSearchInput("");
    setDebouncedSearch("");
    setOriginFilter("all");
    setScopeFilter("all");
    setStatusFilter("all");
    setProviderFilter("all");
    setEnvFilter("all");
    if (showProjectColumn) setSelectedProjectId("");
    setPage(1);
  };

  const toggleExpanded = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className="space-y-4">
      {/* Header */}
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
            ariaLabel="Choose deployments view"
            size="sm"
            value={viewMode}
            onValueChange={setViewMode}
            items={[
              { id: "releases", label: "Releases" },
              { id: "events", label: "All events" },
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
              placeholder="Search commits, services, branches…"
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
          {viewMode === "releases" ? (
            <Select value={scopeFilter} onValueChange={setScopeFilter}>
              <SelectTrigger size="xs" className="w-40" aria-label="Filter by release scope">
                <SelectValue placeholder="All scopes" />
              </SelectTrigger>
              <SelectContent>
                {SCOPE_FILTER_OPTIONS.map((opt) => (
                  <SelectItem key={opt.id} value={opt.id}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Select
              value={originFilter}
              onValueChange={(v) => setOriginFilter(v as OriginFilter)}
            >
              <SelectTrigger size="xs" className="w-40" aria-label="Filter by source">
                <SelectValue placeholder="All tracked" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All tracked</SelectItem>
                <SelectItem value="provider_sync">Cloud providers</SelectItem>
                <SelectItem value="github_repo">GitHub repos</SelectItem>
              </SelectContent>
            </Select>
          )}

          <Select value={providerFilter} onValueChange={setProviderFilter}>
            <SelectTrigger size="xs" className="w-40" aria-label="Filter by provider">
              <SelectValue placeholder="All providers" />
            </SelectTrigger>
            <SelectContent>
              {providerOptions.map((opt) => (
                <SelectItem key={opt.id} value={opt.id}>
                  {opt.id === "all" ? (
                    opt.label
                  ) : (
                    <span className="inline-flex items-center gap-2">
                      <BrandMark
                        id={opt.id as BrandMarkId}
                        className="size-3.5 shrink-0 text-foreground"
                      />
                      <span className="truncate">{opt.label}</span>
                    </span>
                  )}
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

      {/* Compact Live Service Versions Strip — sits quietly below filters */}
      {viewMode === "releases" && activeVersions.length > 0 ? (
        <section
          aria-label="Live service versions"
          className="flex flex-wrap items-center gap-x-2.5 gap-y-2 rounded-xl border border-sf-line bg-sf-panel/60 px-3.5 py-2"
        >
          <span className="inline-flex shrink-0 items-center gap-1.5 pr-1 text-xs font-medium text-muted-foreground">
            <Layers className="size-3.5 shrink-0" aria-hidden />
            Live versions
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {activeVersions.slice(0, 8).map((v) => (
              <span
                key={v.serviceId}
                title={`${v.serviceName} · ${v.shortSha ?? "manual"} · updated ${formatRelative(v.startedAt)}`}
                className="inline-flex items-center gap-1.5 rounded-md border border-sf-line bg-sf-control px-2 py-1 text-xs"
              >
                <BrandMark
                  id={v.provider as BrandMarkId}
                  className="size-3 shrink-0 text-foreground"
                />
                <span className="max-w-32 truncate font-medium text-foreground">
                  {v.serviceName}
                </span>
                <span className="font-mono text-muted-foreground">
                  {v.shortSha ?? "manual"}
                </span>
                <ServiceStatusIcon status={v.status} />
              </span>
            ))}
          </div>
        </section>
      ) : null}

      {/* Main content: Grouped Releases OR Raw Events Table */}
      {viewMode === "releases" ? (
        releasesQuery.isLoading ? (
          <DeploymentsListSkeleton rows={5} />
        ) : (releasesQuery.data?.items ?? []).length === 0 ? (
          <EmptyState
            title="No release groups found"
            description={
              hasActiveFilters
                ? "Try clearing your search, scope, provider, environment, or status filter."
                : "GitHub commits and linked hosting deployments are grouped here automatically so you can see exactly which services updated on each release."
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
          <div className="space-y-2.5">
            {(releasesQuery.data?.items ?? []).map((group) => {
              const isLiveRelease =
                group.status === "ready" &&
                (group.services.some(
                  (s) =>
                    s.role === "deployed" &&
                    s.deploymentId &&
                    liveDeploymentIds.has(s.deploymentId),
                ) ||
                  Boolean(
                    group.shortSha &&
                      liveShortShas.has(`${group.projectId ?? "org"}:${group.shortSha}`),
                  ));
              return (
                <ReleaseGroupCard
                  key={group.groupKey}
                  group={group}
                  showProjectBadge={showProjectColumn}
                  liveDeploymentIds={liveDeploymentIds}
                  isLiveRelease={isLiveRelease}
                  expanded={expandedKeys.has(group.groupKey)}
                  onToggle={() => toggleExpanded(group.groupKey)}
                />
              );
            })}

            <div className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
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
                isFetching={releasesQuery.isFetching}
                itemLabel="releases"
              />
            </div>
          </div>
        )
      ) : depsQuery.isLoading ? (
        <DataTableSkeleton rows={7} cols={showProjectColumn ? 9 : 8} />
      ) : (depsQuery.data?.items ?? []).length === 0 ? (
        <EmptyState
          title="No tracked deployments found"
          description={
            hasActiveFilters
              ? "Try clearing your search, provider, environment, or status filter."
              : "Map live hosting services on your project's Infra Board to view release events."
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
                {(depsQuery.data?.items ?? []).map((dep) => (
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
