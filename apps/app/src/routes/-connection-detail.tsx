import { getProviderCatalogEntry } from "@stepfield/connectors/catalog";
import { getConnectManifest } from "@stepfield/connectors/manifests";
import { PROVIDER_IDS, type ConnectionSummary, type ProviderId } from "@stepfield/contracts";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { useState } from "react";
import Add from "reicon-react/icons/Add";
import ArrowLeft from "reicon-react/icons/ArrowLeft";
import ArrowRight from "reicon-react/icons/ArrowRight";
import Check from "reicon-react/icons/Check";
import Clock from "reicon-react/icons/Clock";
import Copy from "reicon-react/icons/Copy";
import Folder from "reicon-react/icons/Folder";
import InfoCircle from "reicon-react/icons/InfoCircle";
import Layers from "reicon-react/icons/Layers";
import LinkIcon from "reicon-react/icons/Link";
import Lock from "reicon-react/icons/Lock";
import Refresh from "reicon-react/icons/Refresh";
import ShieldCheck from "reicon-react/icons/ShieldCheck";
import Trash from "reicon-react/icons/Trash";
import User from "reicon-react/icons/User";
import { ConnectProviderDialog } from "~/components/connect-provider-dialog";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import {
  CardListSkeleton,
  ConnectionDetailSkeleton,
  DataTableSkeleton,
} from "~/components/section-skeletons";
import {
  EmptyState,
  StatusPill,
  formatRelative,
} from "~/components/ui";
import { WorkspaceLink } from "~/components/workspace-link";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";
import { CONSOLE_CONFIG } from "~/lib/config";
import { getMcpConnector } from "~/lib/mcp-connectors";
import { buildWorkspacePath } from "~/lib/workspace-routes";

function isProviderId(value: string): value is ProviderId {
  return (PROVIDER_IDS as readonly string[]).includes(value);
}

function authMethodLabel(method: ConnectionSummary["authMethod"]): string {
  if (method === "github_app") return "GitHub App";
  if (method === "oauth") return "OAuth 2.0";
  return "API Token";
}

function inferProfile(scopes: readonly string[]): "Deploy" | "Monitor" {
  return scopes.includes("profile:deploy") ? "Deploy" : "Monitor";
}

function ConnectionsTabStrip({
  orgSlug,
  active,
}: {
  orgSlug: string;
  active: "providers" | "mcp";
}) {
  const navigate = useNavigate();
  const baseHref = buildWorkspacePath(orgSlug, "connections");

  return (
    <div
      role="tablist"
      aria-label="Connection type"
      className="inline-flex items-center rounded-xl border border-sf-line bg-sf-inset p-0.5"
    >
      {(
        [
          { id: "providers" as const, label: "Providers", href: baseHref },
          { id: "mcp" as const, label: "MCP connectors", href: `${baseHref}?tab=mcp` },
        ] as const
      ).map((t) => {
        const isSelected = active === t.id;
        return (
          <a
            key={t.id}
            role="tab"
            aria-selected={isSelected}
            href={t.href}
            onClick={(e) => {
              e.preventDefault();
              void navigate({ href: t.href });
            }}
            className={`inline-flex h-8 items-center rounded-[10px] px-3 text-xs font-medium transition-colors ${
              isSelected
                ? "bg-sf-elevated text-foreground ring-1 ring-sf-line-strong"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.label}
          </a>
        );
      })}
    </div>
  );
}

export function ConnectionDetailPage({
  orgSlug,
  providerId,
}: {
  orgSlug: string;
  providerId: string;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: session } = authClient.useSession();
  const orgId = session?.session?.activeOrganizationId ?? undefined;

  const [selectedConnId, setSelectedConnId] = useState<string | null>(null);
  const [connectOpen, setConnectOpen] = useState(false);
  const [replaceConnId, setReplaceConnId] = useState<string | undefined>(undefined);
  const [disconnectTarget, setDisconnectTarget] = useState<ConnectionSummary | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  const validProvider = isProviderId(providerId) ? providerId : null;

  const connectionsQuery = useQuery({
    queryKey: ["connections", orgId],
    queryFn: () => api.listConnections(orgId),
    enabled: Boolean(session?.user && orgId && validProvider),
  });

  const billingQuery = useQuery({
    queryKey: ["billing", orgId],
    queryFn: () => api.getBilling(orgId),
    enabled: Boolean(session?.user && orgId && validProvider),
  });

  const projectsQuery = useQuery({
    queryKey: ["projects", orgId],
    queryFn: () => api.listProjects(orgId),
    enabled: Boolean(session?.user && orgId && validProvider),
  });

  const providerConnections = (connectionsQuery.data?.items ?? []).filter(
    (c) => c.provider === validProvider,
  );
  const isConnected = providerConnections.length > 0;
  const activeConn =
    providerConnections.find((c) => c.id === selectedConnId) ??
    providerConnections[0] ??
    null;

  const isGitHub = validProvider === "github";

  const reposQuery = useQuery({
    queryKey: ["github-repos", orgId],
    queryFn: () => api.listGitHubRepos(orgId),
    enabled: Boolean(session?.user && orgId && isGitHub && isConnected),
  });

  const servicesQuery = useQuery({
    queryKey: ["services", orgId, "all"],
    queryFn: () => api.listServices(orgId, null),
    enabled: Boolean(session?.user && orgId && validProvider && !isGitHub && isConnected),
  });

  const syncMutation = useMutation({
    mutationFn: (id: string) => api.syncConnection(id, orgId),
    onSuccess: (res) => {
      setFeedback({
        kind: res.status === "error" ? "error" : "ok",
        text:
          res.message ??
          `Synced ${res.servicesSynced} service${res.servicesSynced === 1 ? "" : "s"} and ${res.deploymentsSynced} deployment${res.deploymentsSynced === 1 ? "" : "s"}.`,
      });
      void queryClient.invalidateQueries({ queryKey: ["connections"] });
      void queryClient.invalidateQueries({ queryKey: ["overview"] });
      void queryClient.invalidateQueries({ queryKey: ["deployments"] });
      void queryClient.invalidateQueries({ queryKey: ["services"] });
      void queryClient.invalidateQueries({ queryKey: ["topology"] });
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
      if (isGitHub) {
        void queryClient.invalidateQueries({ queryKey: ["github-repos", orgId] });
      }
    },
    onError: (err) => {
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not sync connection.",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteConnection(id, orgId),
    onSuccess: (_data, deletedId) => {
      setDisconnectTarget(null);
      if (selectedConnId === deletedId) setSelectedConnId(null);
      setFeedback({
        kind: "ok",
        text: "Connection removed from this organization vault.",
      });
      void queryClient.invalidateQueries({ queryKey: ["connections"] });
      void queryClient.invalidateQueries({ queryKey: ["billing"] });
      void queryClient.invalidateQueries({ queryKey: ["overview"] });
      void queryClient.invalidateQueries({ queryKey: ["services"] });
      if (isGitHub) {
        void queryClient.invalidateQueries({ queryKey: ["github-repos", orgId] });
      }
    },
    onError: (err) => {
      setDisconnectTarget(null);
      setFeedback({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not disconnect provider.",
      });
    },
  });

  const backHref = buildWorkspacePath(orgSlug, "connections");

  if (!validProvider) {
    return (
      <div className="py-12">
        <EmptyState
          title="Connection not found"
          description={`There is no provider named "${providerId}" in the Stepfield catalog.`}
          action={
            <Button asChild variant="secondary" size="sm">
              <a
                href={backHref}
                onClick={(e) => {
                  e.preventDefault();
                  void navigate({ href: backHref });
                }}
              >
                <ArrowLeft size={14} aria-hidden />
                Back to connections
              </a>
            </Button>
          }
        />
      </div>
    );
  }

  const catalog = getProviderCatalogEntry(validProvider);
  const manifest = getConnectManifest(validProvider);
  const planName = billingQuery.data?.planName ?? "Starter";
  const usedCount = billingQuery.data?.usage.connections.used ?? 0;
  const limitCount = billingQuery.data?.usage.connections.limit ?? null;
  const atLimit = limitCount !== null && usedCount >= limitCount;

  const projectById = new Map((projectsQuery.data?.items ?? []).map((p) => [p.id, p]));
  const projectByRepo = new Map(
    (projectsQuery.data?.items ?? [])
      .filter((p) => Boolean(p.repoFullName))
      .map((p) => [p.repoFullName!.toLowerCase(), p]),
  );

  const repos = reposQuery.data?.items ?? [];
  const providerServices = (servicesQuery.data?.items ?? []).filter(
    (s) => s.provider === validProvider && (!activeConn || !s.providerConnectionId || s.providerConnectionId === activeConn.id),
  );

  const hasError = providerConnections.some((c) => c.status === "error");
  const hasRevoked = providerConnections.some((c) => c.status === "revoked");

  const statusPill = !isConnected ? (
    catalog.status === "planned" ? (
      <Badge variant="neutral" size="sm">
        Planned
      </Badge>
    ) : (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-sf-line bg-sf-chip px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
        Not connected
      </span>
    )
  ) : hasError || hasRevoked ? (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-status-warn/15 px-2.5 py-0.5 text-xs font-medium text-status-warn">
      <span className="size-1.5 rounded-full bg-status-warn" aria-hidden="true" />
      {hasError ? "Attention" : "Revoked"}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-status-ok/15 px-2.5 py-0.5 text-xs font-medium text-status-ok">
      <span className="size-1.5 rounded-full bg-status-ok" aria-hidden="true" />
      Connected
    </span>
  );

  const resourceCount = isGitHub ? repos.length : providerServices.length;

  return (
    <div className="space-y-5">
      {/* Top tab strip matching Connections index */}
      <div>
        <ConnectionsTabStrip orgSlug={orgSlug} active="providers" />
      </div>

      {/* Back link */}
      <div>
        <a
          href={backHref}
          onClick={(e) => {
            e.preventDefault();
            void navigate({ href: backHref });
          }}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft size={14} weight="Outline" aria-hidden />
          <span>Back to connections</span>
        </a>
      </div>

      {/* Hero header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-sf-line pb-5">
        <div className="flex min-w-0 items-start gap-3.5">
          <div className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-sf-line-strong bg-sf-elevated text-foreground">
            <BrandMark id={validProvider as BrandMarkId} className="size-6" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-semibold tracking-[-0.02em] text-foreground">
                {catalog.name}
              </h1>
              {statusPill}
            </div>
            <p className="mt-1 max-w-[66ch] text-[13px]/relaxed text-muted-foreground">
              {catalog.note}
            </p>
            <p className="mt-1.5 text-xs text-muted-foreground">
              Need help?{" "}
              <a
                href={manifest.tokenForm.portalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-accent-ink underline decoration-accent-ink/35 underline-offset-2 hover:decoration-accent-ink"
              >
                <span>Check the documentation</span>
                <ExternalLink className="size-3" strokeWidth={1.8} aria-hidden="true" />
              </a>
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isConnected && activeConn ? (
            <>
              <Button
                variant="secondary"
                size="sm"
                disabled={syncMutation.isPending}
                onClick={() => syncMutation.mutate(activeConn.id)}
              >
                <Refresh size={14} aria-hidden />
                {syncMutation.isPending ? "Syncing…" : "Sync now"}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setReplaceConnId(activeConn.id);
                  setConnectOpen(true);
                }}
              >
                Update credentials
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={atLimit}
                title={atLimit ? `${planName} plan limit reached` : `Add another ${catalog.name} account`}
                onClick={() => {
                  setReplaceConnId(undefined);
                  setConnectOpen(true);
                }}
              >
                <Add size={14} aria-hidden />
                Add account
              </Button>
            </>
          ) : connectionsQuery.isLoading || billingQuery.isLoading ? (
            <div className="h-8 w-32 animate-pulse rounded-lg bg-sf-chip" aria-hidden="true" />
          ) : atLimit ? (
            <Button asChild variant="secondary" size="sm">
              <WorkspaceLink href={buildWorkspacePath(orgSlug, "billing")}>
                View plans
                <ArrowRight size={13} aria-hidden />
              </WorkspaceLink>
            </Button>
          ) : (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setReplaceConnId(undefined);
                setConnectOpen(true);
              }}
            >
              <Add size={14} aria-hidden />
              Connect {catalog.name}
            </Button>
          )}
        </div>
      </div>

      {feedback ? (
        <div
          role={feedback.kind === "error" ? "alert" : "status"}
          className={`flex max-w-3xl items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs ${
            feedback.kind === "error"
              ? "border-status-alert/35 bg-accent-soft text-accent-ink"
              : "border-status-ok/30 bg-status-ok/10 text-status-ok"
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="shrink-0 cursor-pointer text-xs opacity-75 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {/* Main stacked detail column */}
      {connectionsQuery.isLoading ? (
        <ConnectionDetailSkeleton />
      ) : isConnected && activeConn ? (
        <div className="max-w-3xl space-y-6">
          {/* Switcher when multiple connections exist for this provider */}
          {providerConnections.length > 1 ? (
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Connected accounts">
              {providerConnections.map((conn) => {
                const selected = conn.id === activeConn.id;
                return (
                  <button
                    key={conn.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setSelectedConnId(conn.id)}
                    className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors ${
                      selected
                        ? "bg-foreground text-background"
                        : "border border-sf-line bg-transparent text-muted-foreground hover:border-sf-line-strong hover:text-foreground"
                    }`}
                  >
                    <span>{conn.displayName}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {/* Account and access card */}
          <section className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
            <div className="flex items-center justify-between gap-2 border-b border-sf-line px-4 py-3.5">
              <h2 className="text-[14px] font-semibold text-foreground">
                Account and access
              </h2>
              <StatusPill status={activeConn.status} />
            </div>

            <dl className="divide-y divide-sf-line text-[13px]">
              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <dt className="inline-flex items-center gap-2.5 text-muted-foreground">
                  <LinkIcon size={15} weight="Outline" aria-hidden />
                  <span>Connection type</span>
                </dt>
                <dd className="text-right font-medium text-foreground">
                  {authMethodLabel(activeConn.authMethod)}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <dt className="inline-flex items-center gap-2.5 text-muted-foreground">
                  <User size={15} weight="Outline" aria-hidden />
                  <span>Connected account</span>
                </dt>
                <dd className="min-w-0 truncate text-right font-medium text-foreground">
                  {activeConn.displayName}
                  {activeConn.externalAccountId ? (
                    <span className="ml-1.5 font-mono text-xs font-normal text-muted-foreground">
                      ({activeConn.externalAccountId})
                    </span>
                  ) : null}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <dt className="inline-flex items-center gap-2.5 text-muted-foreground">
                  <ShieldCheck size={15} weight="Outline" aria-hidden />
                  <span>Permission profile</span>
                </dt>
                <dd className="text-right font-medium text-foreground">
                  {inferProfile(activeConn.scopes)}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <dt className="inline-flex items-center gap-2.5 text-muted-foreground">
                  <Lock size={15} weight="Outline" aria-hidden />
                  <span>Vault encryption</span>
                </dt>
                <dd className="text-right font-mono text-xs tabular-nums text-foreground">
                  AES-256-GCM · KEK v{activeConn.kmsKeyVersion}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <dt className="inline-flex items-center gap-2.5 text-muted-foreground">
                  <Clock size={15} weight="Outline" aria-hidden />
                  <span>Last synced</span>
                </dt>
                <dd className="text-right font-mono text-xs tabular-nums text-foreground">
                  {formatRelative(activeConn.lastSyncedAt)}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <dt className="inline-flex items-center gap-2.5 text-muted-foreground">
                  {isGitHub ? (
                    <Folder size={15} weight="Outline" aria-hidden />
                  ) : (
                    <Layers size={15} weight="Outline" aria-hidden />
                  )}
                  <span>{isGitHub ? "Repositories" : "Synced services"}</span>
                </dt>
                <dd className="text-right font-mono text-xs tabular-nums text-foreground">
                  {isGitHub
                    ? reposQuery.isLoading
                      ? "Loading…"
                      : `${resourceCount} ${resourceCount === 1 ? "repository" : "repositories"}`
                    : servicesQuery.isLoading
                      ? "Loading…"
                      : `${resourceCount} ${resourceCount === 1 ? "service" : "services"}`}
                </dd>
              </div>
            </dl>
          </section>

          {/* Subtle info note matching reference */}
          <p className="flex items-start gap-2 text-xs/relaxed text-muted-foreground">
            <InfoCircle size={14} weight="Outline" className="mt-0.5 shrink-0" aria-hidden />
            <span>
              {validProvider === "cloudflare_dns"
                ? "Cloudflare is strictly scoped to DNS management only (Zone:DNS:Read). Credentials are encrypted in the vault and never returned to browsers or MCP clients."
                : "Credentials are encrypted at rest with AES-256-GCM using a per-connection data key and are never returned to browsers or MCP clients."}
            </span>
          </p>

          {/* Connected repositories (GitHub) or Synced services (other providers) */}
          {isGitHub ? (
            <section className="space-y-3">
              <div>
                <h2 className="text-[14px] font-semibold text-foreground">
                  Connected repositories
                </h2>
                <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                  {reposQuery.isLoading
                    ? "Loading repositories…"
                    : `${repos.length} ${repos.length === 1 ? "repository" : "repositories"}`}
                </p>
              </div>

              {reposQuery.isLoading ? (
                <DataTableSkeleton rows={3} cols={4} />
              ) : reposQuery.isError ? (
                <div className="rounded-xl border border-sf-line bg-sf-panel px-4 py-5 text-xs text-muted-foreground">
                  Could not load repositories from GitHub. Try clicking{" "}
                  <span className="font-medium text-foreground">Sync now</span> or verify token
                  permissions.
                </div>
              ) : repos.length === 0 ? (
                <div className="rounded-xl border border-dashed border-sf-line-strong bg-sf-panel/60 px-4 py-8 text-center text-xs text-muted-foreground">
                  No repositories accessible to this GitHub connection yet.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-sf-line bg-sf-panel">
                  <table className="w-full text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-sf-line text-xs text-muted-foreground">
                        <th className="px-4 py-2.5 font-medium">Repository</th>
                        <th className="px-4 py-2.5 font-medium">Default branch</th>
                        <th className="px-4 py-2.5 font-medium">Visibility</th>
                        <th className="px-4 py-2.5 font-medium">Application</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-sf-line">
                      {repos.map((repo) => {
                        const linkedProject = projectByRepo.get(repo.fullName.toLowerCase());
                        return (
                          <tr key={repo.id} className="transition-colors hover:bg-sf-hover">
                            <td className="px-4 py-3">
                              <a
                                href={repo.htmlUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-2 font-medium text-foreground hover:text-accent-ink"
                              >
                                <BrandMark id="github" className="size-4 shrink-0 text-foreground" />
                                <span className="truncate">{repo.fullName}</span>
                              </a>
                            </td>
                            <td className="px-4 py-3 font-mono text-xs text-muted-foreground">
                              {repo.defaultBranch}
                            </td>
                            <td className="px-4 py-3 text-xs text-muted-foreground">
                              {repo.isPrivate ? "Private" : "Public"}
                            </td>
                            <td className="px-4 py-3 text-xs">
                              {linkedProject ? (
                                <a
                                  href={buildWorkspacePath(orgSlug, `projects/${linkedProject.slug}`)}
                                  onClick={(e) => {
                                    e.preventDefault();
                                    void navigate({
                                      href: buildWorkspacePath(
                                        orgSlug,
                                        `projects/${linkedProject.slug}`,
                                      ),
                                    });
                                  }}
                                  className="font-medium text-foreground hover:text-accent-ink"
                                >
                                  {linkedProject.name}
                                </a>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ) : (
            <section className="space-y-3">
              <div>
                <h2 className="text-[14px] font-semibold text-foreground">
                  Synced services
                </h2>
                <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                  {servicesQuery.isLoading
                    ? "Loading services…"
                    : `${providerServices.length} ${providerServices.length === 1 ? "service" : "services"}`}
                </p>
              </div>

              {servicesQuery.isLoading ? (
                <DataTableSkeleton rows={3} cols={4} />
              ) : providerServices.length === 0 ? (
                <div className="rounded-xl border border-dashed border-sf-line-strong bg-sf-panel/60 px-4 py-8 text-center text-xs text-muted-foreground">
                  No services synced yet. Click{" "}
                  <span className="font-medium text-foreground">Sync now</span> to pull resources
                  from {catalog.name}.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-sf-line bg-sf-panel">
                  <table className="w-full text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-sf-line text-xs text-muted-foreground">
                        <th className="px-4 py-2.5 font-medium">Service</th>
                        <th className="px-4 py-2.5 font-medium">Type</th>
                        <th className="px-4 py-2.5 font-medium">Status</th>
                        <th className="px-4 py-2.5 font-medium">Application</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-sf-line">
                      {providerServices.map((svc) => {
                        const linkedProject = svc.projectId ? projectById.get(svc.projectId) : null;
                        return (
                          <tr key={svc.id} className="transition-colors hover:bg-sf-hover">
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-2">
                                <BrandMark
                                  id={validProvider as BrandMarkId}
                                  className="size-4 shrink-0 text-foreground"
                                />
                                {svc.url ? (
                                  <a
                                    href={svc.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="truncate font-medium text-foreground hover:text-accent-ink"
                                  >
                                    {svc.name}
                                  </a>
                                ) : (
                                  <span className="truncate font-medium text-foreground">
                                    {svc.name}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-xs capitalize text-muted-foreground">
                              {svc.kind}
                            </td>
                            <td className="px-4 py-3">
                              <StatusPill status={svc.status} />
                            </td>
                            <td className="px-4 py-3 text-xs">
                              {linkedProject ? (
                                <a
                                  href={buildWorkspacePath(orgSlug, `projects/${linkedProject.slug}`)}
                                  onClick={(e) => {
                                    e.preventDefault();
                                    void navigate({
                                      href: buildWorkspacePath(
                                        orgSlug,
                                        `projects/${linkedProject.slug}`,
                                      ),
                                    });
                                  }}
                                  className="font-medium text-foreground hover:text-accent-ink"
                                >
                                  {linkedProject.name}
                                </a>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* Granted scopes */}
          {activeConn.scopes.length > 0 ? (
            <section className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
              <div className="border-b border-sf-line px-4 py-3">
                <h2 className="text-[13px] font-semibold text-foreground">Granted scopes</h2>
              </div>
              <div className="flex flex-wrap gap-1.5 px-4 py-3.5">
                {activeConn.scopes
                  .filter((s) => !s.startsWith("profile:"))
                  .map((scope) => (
                    <span
                      key={scope}
                      className="rounded-md border border-sf-line bg-sf-inset px-2 py-1 font-mono text-xs text-muted-foreground"
                    >
                      {scope}
                    </span>
                  ))}
              </div>
            </section>
          ) : null}

          {/* Bottom action card matching reference footer card */}
          <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-sf-line bg-sf-panel px-4 py-4">
            <div className="min-w-0">
              <h2 className="text-[14px] font-semibold text-foreground">
                Disconnect {catalog.name}
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Remove encrypted credentials for {activeConn.displayName} from this organization
                vault. Audit history is preserved.
              </p>
            </div>
            <Button
              variant="danger"
              size="sm"
              onClick={() => setDisconnectTarget(activeConn)}
            >
              <Trash size={14} aria-hidden />
              Disconnect
            </Button>
          </section>
        </div>
      ) : (
        /* Not connected state */
        <div className="max-w-3xl space-y-6">
          <section className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
            <div className="border-b border-sf-line px-4 py-3.5">
              <h2 className="text-[14px] font-semibold text-foreground">
                Permissions and access
              </h2>
            </div>

            <dl className="divide-y divide-sf-line text-[13px]">
              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <dt className="inline-flex items-center gap-2.5 text-muted-foreground">
                  <LinkIcon size={15} weight="Outline" aria-hidden />
                  <span>Authentication</span>
                </dt>
                <dd className="text-right font-medium text-foreground">
                  {manifest.primaryAuth === "github_app"
                    ? "GitHub App or fine-grained token"
                    : manifest.oauthSupported
                      ? "OAuth 2.0 or scoped API token"
                      : "Scoped API token"}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <dt className="inline-flex items-center gap-2.5 text-muted-foreground">
                  <ShieldCheck size={15} weight="Outline" aria-hidden />
                  <span>Permission profiles</span>
                </dt>
                <dd className="text-right font-medium text-foreground">
                  {manifest.supportsDeployProfile
                    ? "Monitor (default) · Deploy (approval-gated)"
                    : "Monitor (read-only)"}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <dt className="inline-flex items-center gap-2.5 text-muted-foreground">
                  <Lock size={15} weight="Outline" aria-hidden />
                  <span>Vault encryption</span>
                </dt>
                <dd className="text-right font-mono text-xs text-foreground">
                  AES-256-GCM envelope vault
                </dd>
              </div>
            </dl>
          </section>

          <section className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
            <div className="border-b border-sf-line px-4 py-3">
              <h2 className="text-[13px] font-semibold text-foreground">
                Least-privilege scopes
              </h2>
            </div>
            <div className="flex flex-wrap gap-1.5 px-4 py-3.5">
              {catalog.leastPrivilegeScopes.map((scope) => (
                <span
                  key={scope}
                  className="rounded-md border border-sf-line bg-sf-inset px-2 py-1 font-mono text-xs text-muted-foreground"
                >
                  {scope}
                </span>
              ))}
            </div>
          </section>

          <p className="flex items-start gap-2 text-xs/relaxed text-muted-foreground">
            <InfoCircle size={14} weight="Outline" className="mt-0.5 shrink-0" aria-hidden />
            <span>{manifest.tokenForm.dataUsageSummary[0]}</span>
          </p>

          <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-sf-line bg-sf-panel px-4 py-4">
            <div className="min-w-0">
              <h2 className="text-[14px] font-semibold text-foreground">
                Connect {catalog.name}
              </h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {atLimit
                  ? `Your ${planName} plan limit (${usedCount} / ${limitCount}) is reached. Upgrade to add another provider.`
                  : manifest.tokenForm.description}
              </p>
            </div>
            {atLimit ? (
              <Button asChild variant="secondary" size="sm">
                <a
                  href={buildWorkspacePath(orgSlug, "billing")}
                  onClick={(e) => {
                    e.preventDefault();
                    void navigate({ href: buildWorkspacePath(orgSlug, "billing") });
                  }}
                >
                  View plans
                  <ArrowRight size={13} aria-hidden />
                </a>
              </Button>
            ) : (
              <Button variant="primary" size="sm" onClick={() => setConnectOpen(true)}>
                <Add size={14} aria-hidden />
                Connect {catalog.name}
              </Button>
            )}
          </section>
        </div>
      )}

      {/* Connect / Add / Update credentials modal (with popup handshake bridge) */}
      <ConnectProviderDialog
        open={connectOpen}
        onOpenChange={(next) => {
          setConnectOpen(next);
          if (!next) setReplaceConnId(undefined);
        }}
        providerId={validProvider}
        orgId={orgId}
        orgSlug={orgSlug}
        replaceConnectionId={replaceConnId}
        onConnected={(created) => {
          setSelectedConnId(created.id);
          setFeedback({
            kind: "ok",
            text:
              created.action === "updated"
                ? `Updated credentials for ${created.displayName} (KEK v${created.kmsKeyVersion}). Sync started.`
                : `Verified and encrypted ${created.displayName} (KEK v${created.kmsKeyVersion}). Initial sync started.`,
          });
        }}
        onOAuthComplete={(info) => {
          if (info.connectionId) setSelectedConnId(info.connectionId);
          setFeedback({
            kind: "ok",
            text:
              info.action === "updated"
                ? `Updated credentials for ${info.displayName ?? catalog.name}. Sync started.`
                : `Connected ${info.displayName ?? catalog.name}. Initial sync started.`,
          });
        }}
      />

      {/* Confirm disconnect dialog */}
      <Dialog
        open={Boolean(disconnectTarget)}
        onOpenChange={(open) => {
          if (!open) setDisconnectTarget(null);
        }}
      >
        <DialogContent className="max-w-96">
          <DialogHeader>
            <DialogTitle>Disconnect {catalog.name}?</DialogTitle>
            <DialogDescription>
              This permanently removes encrypted credentials for{" "}
              <span className="font-medium text-foreground">
                {disconnectTarget?.displayName}
              </span>{" "}
              from your organization vault. Historical audit events remain intact.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="secondary"
              size="sm"
              disabled={deleteMutation.isPending}
              onClick={() => setDisconnectTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={deleteMutation.isPending || !disconnectTarget}
              onClick={() => {
                if (disconnectTarget) deleteMutation.mutate(disconnectTarget.id);
              }}
            >
              {deleteMutation.isPending ? "Disconnecting…" : "Disconnect"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function McpConnectorDetailPage({
  orgSlug,
  agentId,
}: {
  orgSlug: string;
  agentId: string;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: session } = authClient.useSession();
  const orgId = session?.session?.activeOrganizationId ?? undefined;
  const [copied, setCopied] = useState(false);

  const agent = getMcpConnector(agentId);
  const backHref = `${buildWorkspacePath(orgSlug, "connections")}?tab=mcp`;

  const policiesQuery = useQuery({
    queryKey: ["policies", orgId],
    queryFn: () => api.listPolicies(orgId),
    enabled: Boolean(session?.user && orgId && agent),
  });

  const toggleReadTools = useMutation({
    mutationFn: (args: { id: string; allowReadTools: boolean }) =>
      api.updatePolicy(args.id, { allowReadTools: args.allowReadTools }, orgId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["policies"] }),
  });

  if (!agent) {
    return (
      <div className="py-12">
        <EmptyState
          title="MCP connector not found"
          description={`There is no MCP connector named "${agentId}".`}
          action={
            <Button asChild variant="secondary" size="sm">
              <a
                href={backHref}
                onClick={(e) => {
                  e.preventDefault();
                  void navigate({ href: backHref });
                }}
              >
                <ArrowLeft size={14} aria-hidden />
                Back to connections
              </a>
            </Button>
          }
        />
      </div>
    );
  }

  async function copySnippet() {
    if (!agent) return;
    await navigator.clipboard.writeText(agent.snippet);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  return (
    <div className="space-y-5">
      <div>
        <ConnectionsTabStrip orgSlug={orgSlug} active="mcp" />
      </div>

      <div>
        <a
          href={backHref}
          onClick={(e) => {
            e.preventDefault();
            void navigate({ href: backHref });
          }}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft size={14} weight="Outline" aria-hidden />
          <span>Back to connections</span>
        </a>
      </div>

      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-sf-line pb-5">
        <div className="flex min-w-0 items-start gap-3.5">
          <div className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-sf-line-strong bg-sf-elevated text-foreground">
            <BrandMark id={agent.id} className="size-6" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-semibold tracking-[-0.02em] text-foreground">
                {agent.name}
              </h1>
              <Badge variant="neutral" size="sm">
                OAuth 2.1
              </Badge>
            </div>
            <p className="mt-1 max-w-[66ch] text-[13px]/relaxed text-muted-foreground">
              {agent.description}
            </p>
            <p className="mt-1.5 text-xs text-muted-foreground">
              Need help?{" "}
              <a
                href={agent.docsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-accent-ink underline decoration-accent-ink/35 underline-offset-2 hover:decoration-accent-ink"
              >
                <span>Check the documentation</span>
                <ExternalLink className="size-3" strokeWidth={1.8} aria-hidden="true" />
              </a>
            </p>
          </div>
        </div>

        <Button variant="primary" size="sm" onClick={() => void copySnippet()}>
          {copied ? (
            <Check size={14} className="text-current" aria-hidden />
          ) : (
            <Copy size={14} aria-hidden />
          )}
          {copied ? "Copied config" : "Copy config"}
        </Button>
      </div>

      <div className="max-w-3xl space-y-6">
        <section className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
          <div className="border-b border-sf-line px-4 py-3.5">
            <h2 className="text-[14px] font-semibold text-foreground">Connection details</h2>
          </div>
          <dl className="divide-y divide-sf-line text-[13px]">
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <dt className="inline-flex items-center gap-2.5 text-muted-foreground">
                <LinkIcon size={15} weight="Outline" aria-hidden />
                <span>Transport</span>
              </dt>
              <dd className="text-right font-medium text-foreground">{agent.transport}</dd>
            </div>
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <dt className="inline-flex items-center gap-2.5 text-muted-foreground">
                <ShieldCheck size={15} weight="Outline" aria-hidden />
                <span>Authentication</span>
              </dt>
              <dd className="text-right font-medium text-foreground">{agent.authScheme}</dd>
            </div>
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <dt className="inline-flex items-center gap-2.5 text-muted-foreground">
                <Lock size={15} weight="Outline" aria-hidden />
                <span>Endpoint</span>
              </dt>
              <dd className="min-w-0 truncate text-right font-mono text-xs text-accent-ink">
                {CONSOLE_CONFIG.mcpUrl}
              </dd>
            </div>
          </dl>
        </section>

        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-[14px] font-semibold text-foreground">Setup snippet</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">{agent.snippetLabel}</p>
            </div>
            <Button variant="secondary" size="xs" onClick={() => void copySnippet()}>
              {copied ? (
                <Check size={13} className="text-status-ok" aria-hidden />
              ) : (
                <Copy size={13} aria-hidden />
              )}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
          <pre className="overflow-x-auto rounded-xl border border-sf-line bg-sf-inset p-4 font-mono text-xs text-foreground">
            {agent.snippet}
          </pre>
          <ol className="list-decimal space-y-1 pl-5 text-xs/relaxed text-muted-foreground">
            {agent.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </section>

        <section className="space-y-2.5">
          <h2 className="text-[14px] font-semibold text-foreground">Workspace agent policies</h2>
          {policiesQuery.isLoading ? (
            <CardListSkeleton rows={2} />
          ) : (policiesQuery.data?.items ?? []).length === 0 ? (
            <div className="rounded-xl border border-dashed border-sf-line-strong bg-sf-panel/60 px-4 py-6 text-center text-xs text-muted-foreground">
              Every newly created workspace automatically seeds a read-first agent policy.
            </div>
          ) : (
            <div className="divide-y divide-sf-line overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
              {(policiesQuery.data?.items ?? []).map((policy) => (
                <div
                  key={policy.id}
                  className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-medium text-foreground">
                        {policy.name}
                      </span>
                      {policy.isDefault ? <StatusPill status="active" label="default" /> : null}
                    </div>
                    <p className="mt-1 font-mono text-xs text-muted-foreground">
                      Scopes: {policy.allowedScopes.join(", ") || "none"}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() =>
                      toggleReadTools.mutate({
                        id: policy.id,
                        allowReadTools: !policy.allowReadTools,
                      })
                    }
                  >
                    Read tools: {policy.allowReadTools ? "Enabled" : "Paused"}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
