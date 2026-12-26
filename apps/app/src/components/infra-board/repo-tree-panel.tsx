import type {
  DetectedRepoAppItem,
  ProjectDetectedAppsResponse,
} from "@stepfield/contracts";
import {
  Badge,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@stepfield/ui";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderTree,
  GitBranch,
  Plus,
  RefreshCw,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  FrameworkMark,
  formatServiceKindLabel,
} from "~/components/framework-marks";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";

function formatWorkspaceTool(
  tool: ProjectDetectedAppsResponse["repositories"][number]["workspaceTool"],
): string | null {
  switch (tool) {
    case "turborepo":
      return "Turborepo";
    case "pnpm-workspaces":
      return "pnpm workspace";
    case "npm-workspaces":
      return "npm workspace";
    case "yarn-workspaces":
      return "Yarn workspace";
    case "nx":
      return "Nx";
    default:
      return null;
  }
}

function kindBadgeVariant(
  kind: DetectedRepoAppItem["kind"],
): "accent" | "neutral" {
  switch (kind) {
    case "fullstack":
      return "accent";
    default:
      return "neutral";
  }
}

interface FolderGroup {
  folder: string; // "" for root `.`, or "apps", "services", etc.
  items: DetectedRepoAppItem[];
}

function groupAppsByFolder(apps: readonly DetectedRepoAppItem[]): FolderGroup[] {
  const byFolder = new Map<string, DetectedRepoAppItem[]>();
  for (const app of apps) {
    const clean = app.rootDirectory === "." ? "" : app.rootDirectory;
    const idx = clean.lastIndexOf("/");
    const folder = idx === -1 ? "" : clean.slice(0, idx);
    const list = byFolder.get(folder) ?? [];
    list.push(app);
    byFolder.set(folder, list);
  }
  return Array.from(byFolder.entries())
    .sort(([a], [b]) => {
      if (a === "") return -1;
      if (b === "") return 1;
      return a.localeCompare(b);
    })
    .map(([folder, items]) => ({
      folder,
      items: [...items].sort((a, b) => a.rootDirectory.localeCompare(b.rootDirectory)),
    }));
}

function leafNameOf(app: DetectedRepoAppItem): string {
  if (app.rootDirectory === ".") {
    return app.repoFullName.split("/")[1] ?? app.name;
  }
  const parts = app.rootDirectory.split("/");
  return parts[parts.length - 1] ?? app.name;
}

export function RepoTreePanel({
  data,
  isLoading,
  isRefreshing,
  selectedNodeId,
  onRefresh,
  onSelectMappedNode,
  onOpenMapServices,
}: {
  data: ProjectDetectedAppsResponse | undefined;
  isLoading: boolean;
  isRefreshing: boolean;
  selectedNodeId: string | null;
  onRefresh: () => void;
  onSelectMappedNode: (serviceId: string) => void;
  onOpenMapServices: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [selectedRepo, setSelectedRepo] = useState<string>("__all__");
  const [showInternal, setShowInternal] = useState(false);

  const repositories = data?.repositories ?? [];
  const allApps = data?.apps ?? [];
  const allInternal = data?.internalPackages ?? [];
  const warnings = data?.warnings ?? [];

  const effectiveRepo =
    repositories.length === 1
      ? repositories[0]!.repoFullName
      : selectedRepo !== "__all__" &&
          repositories.some((r) => r.repoFullName === selectedRepo)
        ? selectedRepo
        : "__all__";

  const visibleApps = useMemo(() => {
    if (effectiveRepo === "__all__") return allApps;
    return allApps.filter((a) => a.repoFullName === effectiveRepo);
  }, [allApps, effectiveRepo]);

  const visibleInternal = useMemo(() => {
    if (effectiveRepo === "__all__") return allInternal;
    return allInternal.filter((p) => p.repoFullName === effectiveRepo);
  }, [allInternal, effectiveRepo]);

  const activeRepoMeta = useMemo(
    () =>
      effectiveRepo === "__all__"
        ? repositories[0] ?? null
        : repositories.find((r) => r.repoFullName === effectiveRepo) ?? null,
    [repositories, effectiveRepo],
  );

  const groupedByRepo = useMemo(() => {
    const repoOrder = new Map<string, DetectedRepoAppItem[]>();
    for (const app of visibleApps) {
      const list = repoOrder.get(app.repoFullName) ?? [];
      list.push(app);
      repoOrder.set(app.repoFullName, list);
    }
    return Array.from(repoOrder.entries()).map(([repoFullName, apps]) => ({
      repoFullName,
      groups: groupAppsByFolder(apps),
    }));
  }, [visibleApps]);

  const mappedCount = useMemo(
    () => allApps.filter((a) => Boolean(a.mappedServiceId)).length,
    [allApps],
  );

  // Hide completely when project has no GitHub repositories attached and nothing loading.
  if (!isLoading && repositories.length === 0 && warnings.length === 0) {
    return null;
  }

  const summaryPillFull = isLoading
    ? "Scanning…"
    : allApps.length > 0
      ? `${mappedCount}/${allApps.length} mapped`
      : warnings.length > 0
        ? "Needs access"
        : "0 apps";

  const summaryPillCompact = isLoading
    ? "…"
    : allApps.length > 0
      ? `${mappedCount}/${allApps.length}`
      : warnings.length > 0
        ? "!"
        : "0";

  return (
    <div
      className={`pointer-events-auto absolute top-4 left-4 z-20 flex flex-col overflow-hidden rounded-xl border border-sf-line-strong bg-sf-panel/95 shadow-md backdrop-blur-sm transition-[width,box-shadow] duration-200 ease-sf ${
        expanded
          ? "w-76 max-w-[calc(100%-2rem)] shadow-[0_18px_42px_-16px_rgba(0,0,0,0.55)] sm:w-82"
          : "w-auto"
      }`}
    >
      {/* Thin Collapsible Heading Bar */}
      <div className="flex h-9 items-center justify-between gap-2 px-3">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left focus-visible:outline-none"
        >
          <FolderTree
            className="size-3.5 shrink-0 text-muted-foreground"
            aria-hidden
          />
          <span className="truncate text-xs font-semibold tracking-[-0.01em] text-foreground">
            Project tree
          </span>
          <span className="shrink-0 rounded-md bg-sf-inset px-1.5 py-0.5 font-mono text-xs/none text-muted-foreground">
            <span className="sm:hidden">{summaryPillCompact}</span>
            <span className="hidden sm:inline">{summaryPillFull}</span>
          </span>
          <ChevronDown
            className={`ml-auto size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 ${
              expanded ? "rotate-180" : ""
            }`}
            aria-hidden
          />
        </button>

        {expanded ? (
          <button
            type="button"
            disabled={isRefreshing || isLoading}
            onClick={(e) => {
              e.stopPropagation();
              onRefresh();
            }}
            aria-label="Rescan repository tree"
            title="Rescan repository tree"
            className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground disabled:opacity-45"
          >
            <RefreshCw
              className={`size-3.5 ${isRefreshing || isLoading ? "animate-spin" : ""}`}
              aria-hidden
            />
          </button>
        ) : null}
      </div>

      {/* Expanded Body */}
      {expanded ? (
        <div className="flex max-h-[min(27rem,calc(100dvh-19rem))] flex-col border-t border-sf-line">
          {/* Repo Dropdown + Workspace Metadata */}
          {repositories.length > 0 ? (
            <div className="border-b border-sf-line bg-sf-inset/45 px-3 py-2.5">
              <Select value={effectiveRepo} onValueChange={setSelectedRepo}>
                <SelectTrigger size="xs" aria-label="Select repository">
                  <SelectValue placeholder="Select repository" />
                </SelectTrigger>
                <SelectContent>
                  {repositories.length > 1 ? (
                    <SelectItem value="__all__">
                      All repositories ({repositories.length})
                    </SelectItem>
                  ) : null}
                  {repositories.map((repo) => (
                    <SelectItem
                      key={repo.repoFullName}
                      value={repo.repoFullName}
                      description={repo.defaultBranch}
                      monoDescription
                    >
                      {repo.repoFullName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {activeRepoMeta ? (
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  {activeRepoMeta.workspaceTool ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-sf-line bg-sf-panel px-1.5 py-0.5 text-xs text-foreground/85">
                      {activeRepoMeta.workspaceTool === "turborepo" ? (
                        <FrameworkMark framework="turborepo" className="size-3" />
                      ) : null}
                      {formatWorkspaceTool(activeRepoMeta.workspaceTool)}
                    </span>
                  ) : null}
                  <span className="inline-flex items-center gap-1 rounded-md border border-sf-line bg-sf-panel px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                    <GitBranch className="size-3 shrink-0" aria-hidden />
                    {activeRepoMeta.defaultBranch}
                  </span>
                  <span className="rounded-md border border-sf-line bg-sf-panel px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                    {activeRepoMeta.packageManager}
                  </span>
                  <span className="ml-auto font-mono text-xs text-muted-foreground">
                    {visibleApps.length}{" "}
                    {visibleApps.length === 1 ? "app" : "apps"}
                  </span>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Scrollable Important Deployable Tree */}
          <div className="flex-1 space-y-3 overflow-y-auto px-2.5 py-2.5">
            {warnings.length > 0 ? (
              <div className="rounded-lg border border-status-warn/30 bg-status-warn/10 px-2.5 py-2 text-xs/relaxed text-foreground/90">
                <div className="flex items-start gap-2">
                  <AlertTriangle
                    className="mt-0.5 size-3.5 shrink-0 text-status-warn"
                    aria-hidden
                  />
                  <div className="min-w-0 space-y-1">
                    {warnings.map((w) => (
                      <p key={w}>{w}</p>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            {isLoading && visibleApps.length === 0 ? (
              <div className="space-y-1.5 py-1">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="flex h-12 items-center gap-2.5 rounded-lg bg-sf-inset/60 px-2.5"
                  >
                    <div className="size-7 animate-pulse rounded-lg bg-sf-hover" />
                    <div className="flex-1 space-y-1.5">
                      <div className="h-3 w-24 animate-pulse rounded bg-sf-hover" />
                      <div className="h-2.5 w-32 animate-pulse rounded bg-sf-hover" />
                    </div>
                  </div>
                ))}
              </div>
            ) : visibleApps.length === 0 && warnings.length === 0 ? (
              <p className="px-1.5 py-3 text-center text-xs text-muted-foreground">
                No deployable apps detected in this repository tree.
              </p>
            ) : (
              groupedByRepo.map((repoBlock) => (
                <div key={repoBlock.repoFullName} className="space-y-2">
                  {effectiveRepo === "__all__" && repositories.length > 1 ? (
                    <div className="flex items-center gap-1.5 px-1.5 text-xs font-medium text-muted-foreground">
                      <BrandMark id="github" className="size-3 shrink-0" />
                      <span className="truncate font-mono">
                        {repoBlock.repoFullName}
                      </span>
                    </div>
                  ) : null}

                  {repoBlock.groups.map((group) => (
                    <div key={`${repoBlock.repoFullName}:${group.folder}`}>
                      {group.folder ? (
                        <div className="mb-1 flex items-center gap-1.5 px-1.5 text-xs font-medium text-muted-foreground">
                          <Folder
                            className="size-3.5 shrink-0 text-muted-foreground/80"
                            aria-hidden
                          />
                          <span className="font-mono">{group.folder}/</span>
                        </div>
                      ) : null}

                      <div
                        className={
                          group.folder
                            ? "ml-3 space-y-1 border-l border-sf-line pl-2.5"
                            : "space-y-1"
                        }
                      >
                        {group.items.map((app) => {
                          const isMapped = Boolean(app.mappedServiceId);
                          const isSelected =
                            Boolean(app.mappedServiceId) &&
                            app.mappedServiceId === selectedNodeId;
                          const label = leafNameOf(app);

                          return (
                            <button
                              key={app.id}
                              type="button"
                              onClick={() => {
                                if (app.mappedServiceId) {
                                  onSelectMappedNode(app.mappedServiceId);
                                } else {
                                  onOpenMapServices();
                                }
                              }}
                              title={
                                isMapped
                                  ? `Mapped to ${app.mappedServiceName} — click to locate on board`
                                  : `Not mapped yet — click to map live service`
                              }
                              className={`group flex w-full cursor-pointer items-center gap-2.5 rounded-lg border px-2 py-2 text-left transition-colors ${
                                isSelected
                                  ? "border-accent/65 bg-sf-elevated"
                                  : "border-transparent bg-sf-inset/40 hover:border-sf-line-strong hover:bg-sf-hover"
                              }`}
                            >
                              {/* Exact Official Framework Icon */}
                              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg border border-sf-line bg-sf-panel text-foreground">
                                <FrameworkMark
                                  framework={app.framework}
                                  className="size-3.5"
                                />
                              </span>

                              {/* Name + Framework + Kind */}
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1.5">
                                  <span className="truncate font-mono text-xs font-semibold text-foreground">
                                    {label}
                                  </span>
                                  <Badge
                                    variant={kindBadgeVariant(app.kind)}
                                    size="sm"
                                  >
                                    {formatServiceKindLabel(app.kind)}
                                  </Badge>
                                </span>
                                <span className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                                  <span className="truncate">
                                    {app.frameworkLabel}
                                  </span>
                                  {isMapped && app.mappedServiceName ? (
                                    <>
                                      <span aria-hidden>·</span>
                                      <span className="truncate font-mono text-foreground/80">
                                        {app.mappedServiceName}
                                      </span>
                                    </>
                                  ) : null}
                                </span>
                              </span>

                              {/* Mapped Provider Badge or Quick Map Cue */}
                              {isMapped ? (
                                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-sf-line bg-sf-panel px-1.5 py-1 text-foreground">
                                  <span
                                    className="size-1.5 rounded-full bg-status-ok"
                                    aria-hidden
                                  />
                                  {app.mappedProvider ? (
                                    <BrandMark
                                      id={app.mappedProvider as BrandMarkId}
                                      className="size-3.5"
                                    />
                                  ) : null}
                                </span>
                              ) : (
                                <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-dashed border-sf-line-strong px-1.5 py-1 text-xs font-medium text-muted-foreground transition-colors group-hover:border-foreground/35 group-hover:text-foreground">
                                  <Plus className="size-3" aria-hidden />
                                  <span>Map</span>
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ))
            )}

            {/* Optional Collapsed Internal Workspace Packages Toggle */}
            {visibleInternal.length > 0 ? (
              <div className="border-t border-sf-line pt-2">
                <button
                  type="button"
                  onClick={() => setShowInternal((v) => !v)}
                  className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                >
                  <ChevronRight
                    className={`size-3.5 shrink-0 transition-transform duration-150 ${
                      showInternal ? "rotate-90" : ""
                    }`}
                    aria-hidden
                  />
                  <span>Shared packages ({visibleInternal.length})</span>
                </button>

                {showInternal ? (
                  <div className="mt-1 space-y-1 pl-2">
                    {visibleInternal.map((pkg) => (
                      <div
                        key={pkg.id}
                        className="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs text-muted-foreground"
                      >
                        <span className="truncate font-mono">
                          {pkg.rootDirectory}
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground/75">
                          Internal
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
