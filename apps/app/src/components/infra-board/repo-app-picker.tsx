import type {
  DeployProviderCapability,
  DetectedRepoAppItem,
  ProjectDetectedAppsResponse,
  ProviderId,
} from "@stepfield/contracts";
import { Badge } from "@stepfield/ui";
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  FolderGit2,
  FolderTree,
  Package,
  RefreshCw,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";

function formatWorkspaceTool(tool: string | null): string | null {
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

export function RepoAppPicker({
  intent,
  data,
  isLoading,
  isFetching,
  onRefresh,
  onBack,
  onClose,
  onSelectApp,
  onConfigureManually,
  capByProvider,
}: {
  intent: "web_app" | "api_worker";
  data: ProjectDetectedAppsResponse | undefined;
  isLoading: boolean;
  isFetching: boolean;
  onRefresh: () => void;
  onBack: () => void;
  onClose: () => void;
  onSelectApp: (app: DetectedRepoAppItem) => void;
  onConfigureManually: () => void;
  capByProvider: Map<ProviderId, DeployProviderCapability>;
}) {
  const [showInternal, setShowInternal] = useState(false);

  const isPreferredKind = (app: DetectedRepoAppItem) =>
    intent === "web_app"
      ? app.kind === "frontend"
      : app.kind === "api" || app.kind === "worker";

  const groupedByRepo = useMemo(() => {
    const repos = data?.repositories ?? [];
    const apps = data?.apps ?? [];
    const internals = data?.internalPackages ?? [];

    return repos.map((repo) => {
      const repoApps = apps.filter(
        (a) => a.repoFullName.toLowerCase() === repo.repoFullName.toLowerCase(),
      );
      const preferred = repoApps.filter(isPreferredKind);
      const secondary = repoApps.filter((a) => !isPreferredKind(a));
      const repoInternals = internals.filter(
        (a) => a.repoFullName.toLowerCase() === repo.repoFullName.toLowerCase(),
      );
      return {
        repo,
        preferred,
        secondary,
        internals: repoInternals,
      };
    });
  }, [data, intent]);

  const totalDeployable = data?.apps.length ?? 0;
  const totalInternal = data?.internalPackages.length ?? 0;

  return (
    <div className="sf-step-forward">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-sf-line px-5 pt-5 pb-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to create menu"
            className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-sf-line bg-sf-control text-muted-foreground transition-colors hover:border-sf-line-strong hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" aria-hidden />
          </button>
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-sf-line bg-sf-elevated text-foreground">
            <FolderTree className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-[15px] font-semibold tracking-[-0.015em] text-foreground">
              {intent === "web_app"
                ? "Select a web app from your repositories"
                : "Select an API or worker from your repositories"}
            </h2>
            <p className="truncate text-xs text-muted-foreground">
              Auto-detected root directories, frameworks, and build presets
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onRefresh}
            disabled={isFetching}
            title="Rescan repositories"
            aria-label="Rescan repositories"
            className="flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground disabled:opacity-50"
          >
            <RefreshCw
              className={`size-3.5 ${isFetching ? "animate-spin" : ""}`}
              aria-hidden
            />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="max-h-[min(28rem,60dvh)] space-y-3 overflow-y-auto px-5 py-4">
        {isLoading ? (
          <div className="space-y-2.5" role="status" aria-label="Scanning repositories">
            <p className="text-xs text-muted-foreground">
              Inspecting repository structure and package manifests…
            </p>
            <div className="h-14 animate-pulse rounded-xl bg-sf-chip" />
            <div className="h-14 animate-pulse rounded-xl bg-sf-chip" />
            <div className="h-14 animate-pulse rounded-xl bg-sf-chip" />
          </div>
        ) : (
          <>
            {data?.warnings && data.warnings.length > 0 ? (
              <div className="rounded-xl border border-status-warn/30 bg-status-warn/10 px-3 py-2 text-xs/relaxed text-foreground">
                {data.warnings[0]}
              </div>
            ) : null}

            {groupedByRepo.length === 0 ? (
              <div className="rounded-xl border border-sf-line bg-sf-inset px-4 py-6 text-center">
                <p className="text-[13px] font-medium text-foreground">
                  No repositories scanned yet
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Attach a GitHub repository in Project Settings or configure a service
                  manually below.
                </p>
              </div>
            ) : (
              groupedByRepo.map(({ repo, preferred, secondary, internals }) => {
                const wsLabel = formatWorkspaceTool(repo.workspaceTool);
                const orderedApps = [...preferred, ...secondary];

                return (
                  <div
                    key={repo.repoFullName}
                    className="overflow-hidden rounded-xl border border-sf-line bg-sf-inset/60"
                  >
                    {/* Repo tree header */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sf-line bg-sf-elevated/60 px-3.5 py-2">
                      <span className="inline-flex min-w-0 items-center gap-2 text-xs">
                        <FolderGit2
                          className="size-3.5 shrink-0 text-muted-foreground"
                          aria-hidden
                        />
                        <span className="truncate font-mono font-medium text-foreground">
                          {repo.repoFullName}
                        </span>
                        <span className="shrink-0 font-mono text-muted-foreground">
                          · {repo.defaultBranch}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {wsLabel ? (
                          <Badge variant="neutral" size="sm">
                            {wsLabel}
                          </Badge>
                        ) : null}
                        <Badge variant="neutral" size="sm">
                          {repo.packageManager}
                        </Badge>
                      </span>
                    </div>

                    {/* Detected deployable apps */}
                    {orderedApps.length === 0 ? (
                      <p className="px-3.5 py-3 text-xs text-muted-foreground">
                        No deployable apps detected in this repository. Use manual setup
                        below to specify a custom root directory.
                      </p>
                    ) : (
                      <div className="divide-y divide-sf-line">
                        {orderedApps.map((app, idx) => {
                          const isOtherSectionStart =
                            preferred.length > 0 &&
                            secondary.length > 0 &&
                            idx === preferred.length;

                          return (
                            <div key={app.id}>
                              {isOtherSectionStart ? (
                                <div className="border-b border-sf-line bg-sf-inset px-3.5 py-1.5 text-xs font-medium text-muted-foreground">
                                  Other detected apps in this repository
                                </div>
                              ) : null}
                              <button
                                type="button"
                                onClick={() => onSelectApp(app)}
                                className="group flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-sf-hover"
                              >
                                <span className="min-w-0 flex-1">
                                  <span className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono text-[13px] font-medium text-foreground">
                                      {app.rootDirectory === "." ? "./" : app.rootDirectory}
                                    </span>
                                    <Badge variant="neutral" size="sm">
                                      {app.frameworkLabel}
                                    </Badge>
                                    {app.suggestedRoute ? (
                                      <span className="rounded-md bg-sf-control px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
                                        {app.suggestedRoute}
                                      </span>
                                    ) : null}
                                  </span>
                                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                                    {app.buildCommand
                                      ? `Build: ${app.buildCommand}`
                                      : app.startCommand
                                        ? `Start: ${app.startCommand}`
                                        : app.packageName ?? app.name}
                                    {app.outputDirectory ? ` · Out: ${app.outputDirectory}` : ""}
                                  </span>
                                </span>

                                <span className="flex shrink-0 items-center gap-2">
                                  <span className="flex items-center -space-x-1.5">
                                    {app.recommendedProviders.slice(0, 3).map((prov) => {
                                      const connected = Boolean(
                                        capByProvider.get(prov)?.connected,
                                      );
                                      return (
                                        <span
                                          key={prov}
                                          className={`flex size-6 items-center justify-center rounded-full border border-sf-line bg-sf-control ring-1 ring-sf-popover ${
                                            connected
                                              ? "text-foreground"
                                              : "text-muted-foreground/80"
                                          }`}
                                        >
                                          <BrandMark
                                            id={prov as BrandMarkId}
                                            className="size-3"
                                          />
                                        </span>
                                      );
                                    })}
                                  </span>
                                  <ChevronRight
                                    className="size-4 text-muted-foreground/70 transition-colors group-hover:text-foreground"
                                    aria-hidden
                                  />
                                </span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Collapsible internal packages (e.g. packages/auth, packages/ui) */}
                    {internals.length > 0 ? (
                      <div className="border-t border-sf-line bg-sf-inset/80">
                        <button
                          type="button"
                          onClick={() => setShowInternal((v) => !v)}
                          className="flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2 text-xs text-muted-foreground transition-colors hover:text-foreground"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <Package className="size-3.5" aria-hidden />
                            <span>
                              Internal packages ({internals.length})
                            </span>
                          </span>
                          <ChevronDown
                            className={`size-3.5 transition-transform ${
                              showInternal ? "rotate-180" : ""
                            }`}
                            aria-hidden
                          />
                        </button>
                        {showInternal ? (
                          <div className="divide-y divide-sf-line border-t border-sf-line">
                            {internals.map((pkg) => (
                              <button
                                key={pkg.id}
                                type="button"
                                onClick={() => onSelectApp(pkg)}
                                className="flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2 text-left text-xs text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                              >
                                <span className="inline-flex min-w-0 items-center gap-2">
                                  <span className="truncate font-mono text-foreground/85">
                                    {pkg.rootDirectory}
                                  </span>
                                  <span>{pkg.frameworkLabel}</span>
                                </span>
                                <Badge variant="neutral" size="sm">
                                  Internal
                                </Badge>
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}

            {totalDeployable > 1 ? (
              <p className="text-xs text-muted-foreground">
                Multiple applications detected ({totalDeployable} deployable
                {totalInternal > 0 ? `, ${totalInternal} internal` : ""}). Add each one as
                its own service on your Infra Board.
              </p>
            ) : null}
          </>
        )}
      </div>

      {/* Footer: Manual override */}
      <div className="flex items-center justify-between gap-2 border-t border-sf-line bg-sf-inset px-5 py-3">
        <button
          type="button"
          onClick={onConfigureManually}
          className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <SlidersHorizontal className="size-3.5" aria-hidden />
          <span>Configure manually (custom root directory)</span>
        </button>
        <kbd className="inline-flex h-5 items-center rounded-md border border-sf-line bg-sf-control px-1.5 font-mono text-xs text-muted-foreground">
          Esc
        </kbd>
      </div>
    </div>
  );
}
