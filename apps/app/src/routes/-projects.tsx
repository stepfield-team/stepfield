import { GitBranch } from "@stepfield/icons/GitBranch";
import { Badge, Button, Card } from "@stepfield/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import ArrowRight from "reicon-react/icons/ArrowRight";
import Folder from "reicon-react/icons/Folder";
import FolderAdd from "reicon-react/icons/FolderAdd";
import Key from "reicon-react/icons/Key";
import Search from "reicon-react/icons/Search";
import Warning from "reicon-react/icons/Warning";
import { ConnectProviderDialog } from "~/components/connect-provider-dialog";
import { CreateProjectDialog } from "~/components/create-project-dialog";
import { BrandMark } from "~/components/provider-marks";
import { ProjectsGridSkeleton } from "~/components/section-skeletons";
import {
  EmptyState,
  StatusPill,
  formatRelative,
} from "~/components/ui";
import { WorkspaceLink } from "~/components/workspace-link";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";
import { buildWorkspacePath } from "~/lib/workspace-routes";

type EnvFilter = "all" | "production" | "staging" | "preview" | "development";

export function ProjectsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: session } = authClient.useSession();
  const { data: orgs } = authClient.useListOrganizations();
  const orgId = session?.session?.activeOrganizationId ?? undefined;
  const activeSlug = orgs?.find((o) => o.id === orgId)?.slug ?? "";

  const [createOpen, setCreateOpen] = useState(false);
  const [githubConnectStep, setGithubConnectStep] = useState<"entry" | "token" | null>(
    null,
  );
  const [startingGitHubOAuth, setStartingGitHubOAuth] = useState(false);
  const [oauthFeedback, setOauthFeedback] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [envFilter, setEnvFilter] = useState<EnvFilter>("all");

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("connected");
    const oauthError = params.get("oauth_error");
    if (connected === "github") {
      void queryClient.invalidateQueries({ queryKey: ["connections"] });
      void queryClient.invalidateQueries({ queryKey: ["github-repos"] });
      setCreateOpen(true);
    } else if (oauthError) {
      setOauthFeedback(oauthError);
    }
    if (connected || oauthError) {
      params.delete("connected");
      params.delete("name");
      params.delete("oauth_error");
      const qs = params.toString();
      window.history.replaceState(
        {},
        "",
        `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`,
      );
    }
  }, [queryClient]);

  function startGitHubOAuth() {
    if (!orgId) return;
    setOauthFeedback(null);
    setStartingGitHubOAuth(false);
    setGithubConnectStep("entry");
  }

  const projects = useQuery({
    queryKey: ["projects", orgId],
    queryFn: () => api.listProjects(orgId),
    enabled: Boolean(session?.user && orgId),
  });

  const billing = useQuery({
    queryKey: ["billing", orgId],
    queryFn: () => api.getBilling(orgId),
    enabled: Boolean(session?.user && orgId),
  });

  const connections = useQuery({
    queryKey: ["connections", orgId],
    queryFn: () => api.listConnections(orgId),
    enabled: Boolean(session?.user && orgId),
  });

  const oauthStatus = useQuery({
    queryKey: ["oauth-status", orgId],
    queryFn: () => api.getOAuthStatus(orgId),
    enabled: Boolean(session?.user && orgId),
  });

  const hasGitHub = (connections.data?.items ?? []).some(
    (c) => c.provider === "github" && c.status === "active",
  );
  const githubOAuthConfigured = Boolean(oauthStatus.data?.configured.github);

  const allItems = projects.data?.items ?? [];
  const used = billing.data?.usage.projects.used ?? allItems.length;
  const limit = billing.data?.usage.projects.limit ?? 2;
  const planName = billing.data?.planName ?? "Starter";
  const atLimit = limit !== null && used >= limit;
  const nearLimit = limit !== null && !atLimit && used / Math.max(1, limit) >= 0.8;
  const quotaPct =
    limit === null || limit === 0
      ? 16
      : Math.min(100, Math.max(used > 0 ? 8 : 0, Math.round((used / limit) * 100)));

  const q = searchQuery.trim().toLowerCase();
  const searchMatched = useMemo(() => {
    if (!q) return allItems;
    return allItems.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        (p.repoFullName ?? "").toLowerCase().includes(q) ||
        (p.description ?? "").toLowerCase().includes(q),
    );
  }, [allItems, q]);

  const counts = useMemo(
    () => ({
      all: searchMatched.length,
      production: searchMatched.filter((p) => p.environment === "production").length,
      staging: searchMatched.filter((p) => p.environment === "staging").length,
      preview: searchMatched.filter((p) => p.environment === "preview").length,
    }),
    [searchMatched],
  );

  const visibleItems = useMemo(() => {
    if (envFilter === "all") return searchMatched;
    return searchMatched.filter((p) => p.environment === envFilter);
  }, [searchMatched, envFilter]);

  return (
    <div className="space-y-5">
      {/* Header matching Connections layout */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sf-line pb-4">
        <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
          Projects
        </h1>

        <div className="flex items-center gap-3">
          {billing.data ? (
            <div className="hidden flex-col items-end gap-1 sm:flex">
              <div className="flex items-center gap-2 text-xs">
                <span className="text-muted-foreground">{planName} limit</span>
                <span
                  className={`font-mono tabular-nums ${
                    atLimit
                      ? "text-accent-ink"
                      : nearLimit
                        ? "text-status-warn"
                        : "text-foreground"
                  }`}
                >
                  {limit === null ? `${used} / Unlimited` : `${used} / ${limit}`}
                </span>
              </div>
              <div className="h-1 w-24 overflow-hidden rounded-full bg-sf-chip">
                <div
                  className={`h-full rounded-full transition-[width] duration-300 ${
                    atLimit
                      ? "bg-accent"
                      : nearLimit
                        ? "bg-status-warn"
                        : "bg-foreground/75"
                  }`}
                  style={{ width: `${quotaPct}%` }}
                />
              </div>
            </div>
          ) : null}

          <Button
            variant={atLimit ? "secondary" : "primary"}
            size="sm"
            onClick={() => setCreateOpen(true)}
          >
            <FolderAdd size={15} aria-hidden />
            New project
          </Button>
        </div>
      </div>

      {/* Toolbar: Search + Environment filter pills */}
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
            placeholder="Search projects"
            aria-label="Search projects"
            className="h-8 w-full rounded-lg border border-sf-line bg-sf-control pr-3 pl-8 text-xs text-foreground placeholder:text-muted-foreground/80 transition-colors focus:border-sf-line-strong focus:bg-sf-panel focus:outline-none"
          />
        </div>

        <div
          role="group"
          aria-label="Filter by environment"
          className="flex flex-wrap items-center gap-1.5"
        >
          {(
            [
              { id: "all" as const, label: "All", count: counts.all },
              { id: "production" as const, label: "Production", count: counts.production },
              { id: "staging" as const, label: "Staging", count: counts.staging },
              { id: "preview" as const, label: "Preview", count: counts.preview },
            ] as const
          ).map((pill) => {
            const active = envFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                aria-pressed={active}
                onClick={() => setEnvFilter(pill.id)}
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
        Isolated apps and environments inside this organization. Each project tracks its
        own linked services, Infra Board topology, deployments, incidents, and logs.
      </p>

      {projects.isLoading || connections.isLoading ? (
        <ProjectsGridSkeleton count={6} />
      ) : allItems.length === 0 && !hasGitHub ? (
        <div className="flex flex-1 items-center justify-center py-8 sm:py-12">
          <Card variant="modal" padding="default" className="w-full max-w-96 text-center">
            <div className="mx-auto mb-3.5 flex size-9 items-center justify-center rounded-lg border border-sf-line-strong bg-sf-chip text-foreground">
              <BrandMark id="github" className="size-4.5" />
            </div>
            <h2 className="text-[17px]/6 font-medium tracking-[-0.02em] text-foreground">
              Connect GitHub to create your first project
            </h2>
            <p className="mt-1 text-xs/relaxed text-muted-foreground">
              A project groups the services, deployments, and logs for one product.
              Stepfield reads your repositories through GitHub.
            </p>
            <div className="mt-4 flex flex-col gap-2">
              {oauthFeedback ? (
                <p
                  role="alert"
                  className="rounded-lg border border-status-alert/35 bg-accent-soft px-3 py-2 text-left text-xs/relaxed text-accent-ink"
                >
                  {oauthFeedback}
                </p>
              ) : null}
              <Button
                variant="primary"
                size="md"
                disabled={!githubOAuthConfigured || startingGitHubOAuth}
                title={
                  githubOAuthConfigured
                    ? "Connect GitHub"
                    : "OAuth credentials (GITHUB_APP_ID, GITHUB_APP_SLUG & GITHUB_APP_PRIVATE_KEY) not configured yet"
                }
                onClick={() => void startGitHubOAuth()}
                className="w-full"
              >
                <BrandMark id="github" className="size-3.5" />
                <span>
                  {startingGitHubOAuth
                    ? "Redirecting to GitHub…"
                    : githubOAuthConfigured
                      ? "Connect GitHub"
                      : "Connect GitHub (OAuth pending)"}
                </span>
              </Button>
              <Button
                variant="secondary"
                size="md"
                onClick={() => setGithubConnectStep("token")}
                className="w-full"
              >
                <Key size={14} aria-hidden />
                <span>Use a personal access token</span>
              </Button>
            </div>
            {!githubOAuthConfigured ? (
              <p className="mt-3 text-xs/relaxed text-muted-foreground">
                Use a fine-grained token while GitHub App credentials are being added.
              </p>
            ) : null}
          </Card>
        </div>
      ) : visibleItems.length === 0 ? (
        <EmptyState
          title={allItems.length === 0 ? "No projects in this workspace yet" : "No matching projects"}
          description={
            allItems.length === 0
              ? "Create your first project to organize synced GitHub/Vercel services and inspect project-level deployments."
              : "Try clearing your search or environment filter."
          }
          action={
            allItems.length === 0 ? (
              <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
                <FolderAdd size={15} aria-hidden />
                Create first project
              </Button>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSearchQuery("");
                  setEnvFilter("all");
                }}
              >
                Clear filters
              </Button>
            )
          }
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {visibleItems.map((proj) => {
            const openInc = proj.counts?.openIncidents ?? 0;
            const depCount = proj.counts?.deployments ?? 0;
            const svcCount = proj.counts?.services ?? 0;
            return (
              <WorkspaceLink
                key={proj.id}
                href={buildWorkspacePath(activeSlug, `projects/${proj.slug}`)}
                className="group flex flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-4 transition-colors hover:border-sf-line-strong hover:bg-sf-panel-hover"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-sf-line bg-sf-control text-foreground">
                        <Folder size={16} aria-hidden />
                      </span>
                      <div className="min-w-0">
                        <h2 className="truncate text-[14px] font-medium text-foreground">
                          {proj.name}
                        </h2>
                        <p className="truncate font-mono text-xs text-muted-foreground">
                          {proj.slug}
                        </p>
                      </div>
                    </div>
                    <Badge variant="neutral" size="sm">
                      {proj.environment}
                    </Badge>
                  </div>

                  {proj.description ? (
                    <p className="mt-2.5 line-clamp-2 text-[12.5px]/snug text-muted-foreground">
                      {proj.description}
                    </p>
                  ) : null}

                  {proj.repoFullName ? (
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 font-mono text-xs text-muted-foreground">
                      <GitBranch size={13} className="shrink-0" aria-hidden />
                      <span className="truncate">{proj.repoFullName}</span>
                      {(proj.repositories?.length ?? 0) > 1 ? (
                        <Badge variant="neutral" size="sm">
                          +{(proj.repositories?.length ?? 1) - 1}
                        </Badge>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div className="mt-4 space-y-2.5 border-t border-sf-line pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    {proj.latestDeploymentStatus ? (
                      <StatusPill status={proj.latestDeploymentStatus} />
                    ) : (
                      <span className="text-muted-foreground">No deployments yet</span>
                    )}
                    <span className="font-mono tabular-nums text-muted-foreground">
                      {formatRelative(proj.latestDeploymentAt)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <div className="flex items-center gap-3 font-mono tabular-nums">
                      <span>{svcCount} svc</span>
                      <span>{depCount} dep</span>
                      {openInc > 0 ? (
                        <span className="inline-flex items-center gap-1 text-accent-ink">
                          <Warning size={13} weight="Filled" aria-hidden />
                          {openInc}
                        </span>
                      ) : null}
                    </div>
                    <ArrowRight
                      size={14}
                      className="transition-transform group-hover:translate-x-0.5"
                      aria-hidden
                    />
                  </div>
                </div>
              </WorkspaceLink>
            );
          })}
        </div>
      )}

      {orgId ? (
        <>
          <ConnectProviderDialog
            open={githubConnectStep !== null}
            onOpenChange={(open) => {
              if (!open) setGithubConnectStep(null);
            }}
            providerId="github"
            orgId={orgId}
            orgSlug={activeSlug}
            returnTo="projects"
            startOnToken={githubConnectStep === "token"}
            showSuccessScreen={false}
            gateTitle="Connect GitHub to create your first project"
            gateDescription="A project groups the services, deployments, and logs for one product. Stepfield reads your repositories through GitHub."
            onConnected={() => {
              setGithubConnectStep(null);
              setCreateOpen(true);
            }}
            onOAuthComplete={() => {
              setGithubConnectStep(null);
              setCreateOpen(true);
            }}
          />
          <CreateProjectDialog
            open={createOpen}
            onOpenChange={setCreateOpen}
            orgId={orgId}
            orgSlug={activeSlug}
            onCreated={(slug) =>
              void navigate({ href: buildWorkspacePath(activeSlug, `projects/${slug}`) })
            }
          />
        </>
      ) : null}
    </div>
  );
}
