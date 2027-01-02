import { PROVIDER_CATALOG } from "@stepfield/connectors/catalog";
import { GitBranch } from "@stepfield/icons/GitBranch";
import { Badge, Button, Card, Input, SegmentedTabs } from "@stepfield/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import ArrowRight from "reicon-react/icons/ArrowRight";
import FolderAdd from "reicon-react/icons/FolderAdd";
import Key from "reicon-react/icons/Key";
import Search from "reicon-react/icons/Search";
import Warning from "reicon-react/icons/Warning";
import { ConnectProviderDialog } from "~/components/connect-provider-dialog";
import { CreateProjectDialog } from "~/components/create-project-dialog";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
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

const PROVIDER_NAMES = new Map<string, string>(
  PROVIDER_CATALOG.map((entry) => [entry.id, entry.name]),
);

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
  const limit = billing.data ? billing.data.usage.projects.limit : null;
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

      {/* Toolbar: Search + Environment filter tabs */}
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
            placeholder="Search projects"
            aria-label="Search projects"
            className="pl-8"
          />
        </div>

        <SegmentedTabs
          ariaLabel="Filter by environment"
          size="sm"
          value={envFilter}
          onValueChange={setEnvFilter}
          items={[
            { id: "all", label: "All", count: counts.all },
            { id: "production", label: "Production", count: counts.production },
            { id: "staging", label: "Staging", count: counts.staging },
            { id: "preview", label: "Preview", count: counts.preview },
          ]}
        />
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
            const onlineCount = proj.counts?.onlineServices;
            const projectProviders =
              proj.providers && proj.providers.length > 0
                ? proj.providers
                : proj.repoFullName
                  ? (["github"] as const)
                  : [];
            const shownProviders = projectProviders.slice(0, 6);
            const extraProviders = projectProviders.length - shownProviders.length;
            const hasHealthRatio =
              typeof onlineCount === "number" && svcCount > 0;
            const allOnline = hasHealthRatio && onlineCount === svcCount;

            return (
              <WorkspaceLink
                key={proj.id}
                href={buildWorkspacePath(activeSlug, `projects/${proj.slug}`)}
                className="group flex flex-col justify-between rounded-xl border border-sf-line bg-sf-panel p-4 transition-[border-color,background-color,transform] duration-150 ease-sf hover:-translate-y-px hover:border-sf-line-strong hover:bg-sf-panel-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <div className="space-y-3">
                  {/* Top identity row */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="truncate text-[15px]/5 font-semibold tracking-[-0.015em] text-foreground">
                        {proj.name}
                      </h2>
                      {proj.repoFullName ? (
                        <div className="mt-1 flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
                          <GitBranch size={12} className="shrink-0 opacity-80" aria-hidden />
                          <span className="truncate">{proj.repoFullName}</span>
                          {(proj.repositories?.length ?? 0) > 1 ? (
                            <span className="shrink-0 rounded border border-sf-line bg-sf-control px-1 py-0.5 text-xs/none text-muted-foreground">
                              +{(proj.repositories?.length ?? 1) - 1}
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        <p className="mt-1 truncate font-mono text-xs text-muted-foreground">
                          {proj.slug}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {openInc > 0 ? (
                        <Badge variant="alert" size="sm" radius="md">
                          <Warning size={12} weight="Filled" aria-hidden />
                          <span className="font-mono tabular-nums">{openInc}</span>
                        </Badge>
                      ) : null}
                      <Badge variant="neutral" size="sm" radius="md" className="capitalize">
                        {proj.environment}
                      </Badge>
                    </div>
                  </div>

                  {proj.description ? (
                    <p className="line-clamp-1 text-xs/relaxed text-muted-foreground">
                      {proj.description}
                    </p>
                  ) : null}

                  {/* Connected stack provider icons + online ratio */}
                  <div className="flex items-center justify-between gap-3 pt-0.5">
                    {shownProviders.length > 0 ? (
                      <div
                        className="flex flex-wrap items-center gap-1.5"
                        aria-label="Connected service providers"
                      >
                        {shownProviders.map((providerId) => {
                          const label = PROVIDER_NAMES.get(providerId) ?? providerId;
                          return (
                            <span
                              key={providerId}
                              title={label}
                              className="inline-flex size-7 items-center justify-center rounded-lg border border-sf-line bg-sf-control text-foreground transition-colors group-hover:border-sf-line-strong"
                            >
                              <BrandMark
                                id={providerId as BrandMarkId}
                                className="size-3.5 shrink-0"
                              />
                              <span className="sr-only">{label}</span>
                            </span>
                          );
                        })}
                        {extraProviders > 0 ? (
                          <span
                            title={`${extraProviders} more provider${extraProviders === 1 ? "" : "s"}`}
                            className="inline-flex h-7 items-center justify-center rounded-lg border border-sf-line bg-sf-inset px-2 font-mono text-xs tabular-nums text-muted-foreground"
                          >
                            +{extraProviders}
                          </span>
                        ) : null}
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">No services mapped</span>
                    )}

                    <span
                      className={`shrink-0 font-mono text-xs tabular-nums ${
                        hasHealthRatio
                          ? allOnline
                            ? "text-status-ok"
                            : "text-status-warn"
                          : "text-muted-foreground"
                      }`}
                    >
                      {hasHealthRatio
                        ? `${onlineCount}/${svcCount} online`
                        : `${svcCount} ${svcCount === 1 ? "service" : "services"}`}
                    </span>
                  </div>
                </div>

                {/* Footer: latest deploy status, deploy count, and arrow */}
                <div className="mt-4 flex items-center justify-between gap-2 border-t border-sf-line pt-3 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    {proj.latestDeploymentStatus ? (
                      <StatusPill status={proj.latestDeploymentStatus} />
                    ) : (
                      <span className="text-muted-foreground">No deploys yet</span>
                    )}
                    {proj.latestDeploymentAt ? (
                      <span className="truncate font-mono tabular-nums text-muted-foreground">
                        {formatRelative(proj.latestDeploymentAt)}
                      </span>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-2 text-muted-foreground">
                    {depCount > 0 ? (
                      <span className="font-mono tabular-nums">
                        {depCount} {depCount === 1 ? "deploy" : "deploys"}
                      </span>
                    ) : null}
                    <ArrowRight
                      size={14}
                      className="transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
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
