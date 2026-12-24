import { PROVIDER_CATALOG, type ProviderCatalogEntry } from "@stepfield/connectors/catalog";
import type { ConnectionSummary, ProviderCategory, ProviderId } from "@stepfield/contracts";
import {
  Badge,
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import Add from "reicon-react/icons/Add";
import ArrowRight from "reicon-react/icons/ArrowRight";
import Check from "reicon-react/icons/Check";
import Copy from "reicon-react/icons/Copy";
import Refresh from "reicon-react/icons/Refresh";
import Search from "reicon-react/icons/Search";
import Settings from "reicon-react/icons/Settings";
import Trash from "reicon-react/icons/Trash";
import { ConnectProviderDialog } from "~/components/connect-provider-dialog";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import {
  EmptyState,
  StatusPill,
  TableSkeleton,
  formatRelative,
} from "~/components/ui";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";
import { CONSOLE_CONFIG } from "~/lib/config";
import { buildWorkspacePath } from "~/lib/workspace-routes";

export const Route = createFileRoute("/connections")({
  component: ConnectionsPage,
});

type MainTab = "providers" | "mcp";
type StatusFilter = "all" | "connected" | "not_connected";

const CATEGORY_META: ReadonlyArray<{ id: ProviderCategory; label: string }> = [
  { id: "source", label: "Source control" },
  { id: "hosting", label: "Hosting and deployments" },
  { id: "dns", label: "DNS" },
  { id: "data", label: "Databases and cache" },
  { id: "jobs", label: "Background jobs" },
  { id: "observability", label: "Observability" },
  { id: "analytics", label: "Analytics" },
  { id: "email", label: "Email" },
];

interface McpConnectorItem {
  id: "claude" | "codex" | "cursor";
  name: string;
  description: string;
  snippetLabel: string;
  snippet: string;
  hint: string;
}

const MCP_CONNECTORS: readonly McpConnectorItem[] = [
  {
    id: "claude",
    name: "Claude Code",
    description:
      "Read live logs, correlate releases, and draft rollbacks behind human approval gates.",
    snippetLabel: "Terminal command",
    snippet: `claude mcp add --transport http stepfield ${CONSOLE_CONFIG.mcpUrl}`,
    hint: "Run in your terminal, then complete OAuth 2.1 consent to scope access to this organization.",
  },
  {
    id: "codex",
    name: "OpenAI Codex",
    description:
      "Inspect live topology and validate dry-run fixes without holding raw provider tokens.",
    snippetLabel: "MCP server config (~/.codex/config.toml)",
    snippet: `[mcp_servers.stepfield]\nurl = "${CONSOLE_CONFIG.mcpUrl}"`,
    hint: "Add this block to your Codex config and authorize Stepfield on first tool call.",
  },
  {
    id: "cursor",
    name: "Cursor",
    description:
      "Stream production status and deployment context straight into the editor over policy-scoped tools.",
    snippetLabel: "Cursor MCP JSON (.cursor/mcp.json)",
    snippet: JSON.stringify(
      {
        mcpServers: {
          stepfield: {
            type: "http",
            url: CONSOLE_CONFIG.mcpUrl,
          },
        },
      },
      null,
      2,
    ),
    hint: "Paste into .cursor/mcp.json and sign in via OAuth 2.1 when prompted.",
  },
];

export function ConnectionsPage() {
  const { data: session } = authClient.useSession();
  const { data: orgs } = authClient.useListOrganizations();
  const orgId = session?.session?.activeOrganizationId ?? undefined;
  const activeSlug = orgs?.find((o) => o.id === orgId)?.slug ?? "";
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<MainTab>("providers");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  // Connect & Manage dialogs
  const [connectProviderId, setConnectProviderId] = useState<ProviderId | null>(null);
  const [manageProviderId, setManageProviderId] = useState<ProviderId | null>(null);
  const [selectedMcp, setSelectedMcp] = useState<McpConnectorItem | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("connected");
    const name = params.get("name");
    const oauthError = params.get("oauth_error");
    if (connected) {
      setFeedback({
        kind: "ok",
        text: name
          ? `Connected ${name}. Initial sync started.`
          : `Connected ${connected}. Initial sync started.`,
      });
      void queryClient.invalidateQueries({ queryKey: ["connections"] });
      void queryClient.invalidateQueries({ queryKey: ["billing"] });
      void queryClient.invalidateQueries({ queryKey: ["overview"] });
    } else if (oauthError) {
      setFeedback({ kind: "error", text: oauthError });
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

  const connectionsQuery = useQuery({
    queryKey: ["connections", orgId],
    queryFn: () => api.listConnections(orgId),
    enabled: Boolean(session?.user && orgId),
  });

  const billingQuery = useQuery({
    queryKey: ["billing", orgId],
    queryFn: () => api.getBilling(orgId),
    enabled: Boolean(session?.user && orgId),
  });

  const policiesQuery = useQuery({
    queryKey: ["policies", orgId],
    queryFn: () => api.listPolicies(orgId),
    enabled: Boolean(session?.user && orgId && tab === "mcp"),
  });

  const activeConnections = connectionsQuery.data?.items ?? [];
  const connectionsByProvider = useMemo(() => {
    const map = new Map<ProviderId, ConnectionSummary[]>();
    for (const conn of activeConnections) {
      const list = map.get(conn.provider) ?? [];
      list.push(conn);
      map.set(conn.provider, list);
    }
    return map;
  }, [activeConnections]);

  const planName = billingQuery.data?.planName ?? "Starter";
  const usedCount = billingQuery.data?.usage.connections.used ?? activeConnections.length;
  const limitCount = billingQuery.data?.usage.connections.limit ?? null;
  const atLimit = limitCount !== null && usedCount >= limitCount;
  const nearLimit = limitCount !== null && !atLimit && usedCount / Math.max(1, limitCount) >= 0.8;
  const quotaPct =
    limitCount === null || limitCount === 0
      ? 16
      : Math.min(100, Math.max(usedCount > 0 ? 8 : 0, Math.round((usedCount / limitCount) * 100)));

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const searchMatchedProviders = useMemo(() => {
    if (!normalizedQuery) return [...PROVIDER_CATALOG];
    return PROVIDER_CATALOG.filter(
      (p) =>
        p.name.toLowerCase().includes(normalizedQuery) ||
        p.category.toLowerCase().includes(normalizedQuery) ||
        p.note.toLowerCase().includes(normalizedQuery) ||
        p.id.toLowerCase().includes(normalizedQuery),
    );
  }, [normalizedQuery]);

  const providerCounts = useMemo(() => {
    const all = searchMatchedProviders.length;
    const connected = searchMatchedProviders.filter(
      (p) => (connectionsByProvider.get(p.id)?.length ?? 0) > 0,
    ).length;
    return {
      all,
      connected,
      notConnected: all - connected,
    };
  }, [searchMatchedProviders, connectionsByProvider]);

  const visibleProviders = useMemo(() => {
    if (statusFilter === "connected") {
      return searchMatchedProviders.filter(
        (p) => (connectionsByProvider.get(p.id)?.length ?? 0) > 0,
      );
    }
    if (statusFilter === "not_connected") {
      return searchMatchedProviders.filter(
        (p) => (connectionsByProvider.get(p.id)?.length ?? 0) === 0,
      );
    }
    return searchMatchedProviders;
  }, [searchMatchedProviders, statusFilter, connectionsByProvider]);

  const groupedProviders = useMemo(() => {
    const groups: Array<{ id: ProviderCategory; label: string; items: ProviderCatalogEntry[] }> =
      [];
    for (const meta of CATEGORY_META) {
      const items = visibleProviders.filter((p) => p.category === meta.id);
      if (items.length > 0) {
        groups.push({ id: meta.id, label: meta.label, items });
      }
    }
    return groups;
  }, [visibleProviders]);

  const visibleMcpConnectors = useMemo(() => {
    if (!normalizedQuery) return [...MCP_CONNECTORS];
    return MCP_CONNECTORS.filter(
      (item) =>
        item.name.toLowerCase().includes(normalizedQuery) ||
        item.description.toLowerCase().includes(normalizedQuery),
    );
  }, [normalizedQuery]);

  const manageEntry = manageProviderId
    ? PROVIDER_CATALOG.find((p) => p.id === manageProviderId) ?? null
    : null;
  const managedConnections = manageProviderId
    ? connectionsByProvider.get(manageProviderId) ?? []
    : [];

  const syncMutation = useMutation({
    mutationFn: (id: string) => api.syncConnection(id, orgId),
    onSuccess: (res) => {
      setFeedback({
        kind: res.status === "error" ? "error" : "ok",
        text:
          res.message ??
          `Synced ${res.servicesSynced} services and ${res.deploymentsSynced} deployments.`,
      });
      void queryClient.invalidateQueries({ queryKey: ["connections"] });
      void queryClient.invalidateQueries({ queryKey: ["overview"] });
      void queryClient.invalidateQueries({ queryKey: ["deployments"] });
      void queryClient.invalidateQueries({ queryKey: ["topology"] });
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteConnection(id, orgId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["connections"] });
      void queryClient.invalidateQueries({ queryKey: ["billing"] });
      void queryClient.invalidateQueries({ queryKey: ["overview"] });
    },
  });

  const toggleReadTools = useMutation({
    mutationFn: (args: { id: string; allowReadTools: boolean }) =>
      api.updatePolicy(args.id, { allowReadTools: args.allowReadTools }, orgId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["policies"] }),
  });

  function openConnectDialog(providerId: ProviderId) {
    setConnectProviderId(providerId);
  }

  async function copyText(key: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  }

  const endpointConfig = JSON.stringify(
    {
      mcpServers: {
        stepfield: {
          type: "http",
          url: CONSOLE_CONFIG.mcpUrl,
        },
      },
    },
    null,
    2,
  );

  return (
    <div className="space-y-5">
      {/* Header with subtle inline plan quota limit */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sf-line pb-4">
        <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
          Connections
        </h1>

        {billingQuery.data ? (
          <div className="flex items-center gap-3">
            <div className="flex flex-col items-end gap-1">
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
                  {limitCount === null ? `${usedCount} / Unlimited` : `${usedCount} / ${limitCount}`}
                </span>
              </div>
              <div className="h-1 w-28 overflow-hidden rounded-full bg-sf-chip">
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
            {atLimit ? (
              <Button asChild variant="secondary" size="xs">
                <a
                  href={
                    activeSlug ? buildWorkspacePath(activeSlug, "billing") : "/billing"
                  }
                >
                  Upgrade
                  <ArrowRight size={12} aria-hidden />
                </a>
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Toolbar: Segmented tabs on left, Search + count filter pills on right */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Connection type"
          className="inline-flex items-center rounded-xl border border-sf-line bg-sf-inset p-0.5"
        >
          {(
            [
              { id: "providers" as const, label: "Providers" },
              { id: "mcp" as const, label: "MCP connectors" },
            ] as const
          ).map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setTab(t.id);
                  setSearchQuery("");
                }}
                className={`h-8 cursor-pointer rounded-[10px] px-3 text-xs font-medium transition-colors ${
                  active
                    ? "bg-sf-elevated text-foreground ring-1 ring-sf-line-strong"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <div className="relative min-w-44 flex-1 sm:w-56 sm:flex-none">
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
              placeholder={
                tab === "providers" ? "Search connections" : "Search MCP connectors"
              }
              aria-label={
                tab === "providers" ? "Search connections" : "Search MCP connectors"
              }
              className="h-8 w-full rounded-lg border border-sf-line bg-sf-control pr-3 pl-8 text-xs text-foreground placeholder:text-muted-foreground/80 transition-colors focus:border-sf-line-strong focus:bg-sf-panel focus:outline-none"
            />
          </div>

          {tab === "providers" ? (
            <div
              role="group"
              aria-label="Filter by connection status"
              className="flex flex-wrap items-center gap-1.5"
            >
              {(
                [
                  { id: "all" as const, label: "All", count: providerCounts.all },
                  {
                    id: "connected" as const,
                    label: "Connected",
                    count: providerCounts.connected,
                  },
                  {
                    id: "not_connected" as const,
                    label: "Not connected",
                    count: providerCounts.notConnected,
                  },
                ] as const
              ).map((pill) => {
                const active = statusFilter === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setStatusFilter(pill.id)}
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
          ) : null}
        </div>
      </div>

      {/* Plain-English helper sentence */}
      <p className="max-w-[78ch] text-[13px]/relaxed text-muted-foreground">
        {tab === "providers"
          ? "Organization-level provider credentials encrypted with AES-256-GCM. Secrets stay in the vault and are never returned to browsers or MCP clients."
          : "Connect AI coding agents over OAuth 2.1 + CIMD to api.stepfield.dev/mcp. Read tools run within policy; mutations wait in your Approval Queue."}
      </p>

      {feedback ? (
        <div
          role={feedback.kind === "error" ? "alert" : "status"}
          className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs ${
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

      {/* Providers tab body */}
      {tab === "providers" ? (
        connectionsQuery.isLoading ? (
          <TableSkeleton rows={6} />
        ) : groupedProviders.length === 0 ? (
          <EmptyState
            title="No matching connections"
            description={
              statusFilter === "connected"
                ? "No connected providers match your current search. Switch to All to connect a provider."
                : "Try adjusting your search or filter to view available providers."
            }
            action={
              statusFilter !== "all" || searchQuery ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setStatusFilter("all");
                    setSearchQuery("");
                  }}
                >
                  Clear filters
                </Button>
              ) : null
            }
          />
        ) : (
          <div className="space-y-6 pt-1">
            {groupedProviders.map((group) => (
              <section key={group.id} aria-labelledby={`cat-${group.id}`}>
                <h2
                  id={`cat-${group.id}`}
                  className="mb-2.5 text-[13px] font-medium text-foreground/90"
                >
                  {group.label}
                </h2>
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {group.items.map((provider) => {
                    const existing = connectionsByProvider.get(provider.id) ?? [];
                    const isConnected = existing.length > 0;
                    const isLive = provider.status === "live";

                    return (
                      <div
                        key={provider.id}
                        className={`flex items-center justify-between gap-3.5 rounded-xl border px-4 py-3.5 transition-colors ${
                          isConnected
                            ? "border-status-ok/30 bg-sf-panel hover:border-status-ok/45 hover:bg-sf-panel-hover"
                            : "border-sf-line bg-sf-panel hover:border-sf-line-strong hover:bg-sf-panel-hover"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <BrandMark
                              id={provider.id as BrandMarkId}
                              className="size-4 shrink-0 text-foreground"
                            />
                            <span className="truncate text-[14px] font-medium text-foreground">
                              {provider.name}
                            </span>
                            {isConnected ? (
                              <span
                                className="inline-flex shrink-0 items-center gap-1 text-xs text-status-ok"
                                title={`${existing.length} active connection${existing.length === 1 ? "" : "s"}`}
                              >
                                <span className="size-1.5 rounded-full bg-status-ok" />
                                {existing.length > 1 ? (
                                  <span className="font-mono tabular-nums">
                                    {existing.length}
                                  </span>
                                ) : null}
                              </span>
                            ) : !isLive ? (
                              <Badge variant="neutral" size="sm" className="shrink-0">
                                Planned
                              </Badge>
                            ) : null}
                          </div>
                          <p className="mt-1.5 line-clamp-2 text-[12.5px]/snug text-muted-foreground">
                            {provider.note}
                          </p>
                        </div>

                        {isConnected ? (
                          <button
                            type="button"
                            onClick={() => setManageProviderId(provider.id)}
                            aria-label={`Manage ${provider.name}`}
                            title={`Manage ${provider.name}`}
                            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-status-ok/30 bg-status-ok/10 text-status-ok transition-colors hover:bg-status-ok/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                          >
                            <Settings size={15} weight="Outline" aria-hidden />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openConnectDialog(provider.id)}
                            aria-label={`Connect ${provider.name}`}
                            title={
                              atLimit
                                ? `${planName} plan limit reached — click to view options`
                                : `Connect ${provider.name}`
                            }
                            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-sf-line bg-sf-control text-muted-foreground transition-colors hover:border-sf-line-strong hover:bg-sf-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                          >
                            <Add size={16} weight="Outline" aria-hidden />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )
      ) : (
        /* MCP connectors tab body */
        <div className="space-y-6 pt-1">
          <section aria-labelledby="mcp-agents-heading">
            <h2
              id="mcp-agents-heading"
              className="mb-2.5 text-[13px] font-medium text-foreground/90"
            >
              Coding agents
            </h2>
            {visibleMcpConnectors.length === 0 ? (
              <EmptyState
                title="No matching MCP connectors"
                description="Try clearing the search query to see supported coding agents."
                action={
                  <Button variant="secondary" size="sm" onClick={() => setSearchQuery("")}>
                    Clear search
                  </Button>
                }
              />
            ) : (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {visibleMcpConnectors.map((agent) => (
                  <div
                    key={agent.id}
                    className="flex items-center justify-between gap-3.5 rounded-xl border border-sf-line bg-sf-panel px-4 py-3.5 transition-colors hover:border-sf-line-strong hover:bg-sf-panel-hover"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <BrandMark id={agent.id} className="size-4 shrink-0 text-foreground" />
                        <span className="truncate text-[14px] font-medium text-foreground">
                          {agent.name}
                        </span>
                      </div>
                      <p className="mt-1.5 line-clamp-2 text-[12.5px]/snug text-muted-foreground">
                        {agent.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedMcp(agent)}
                      aria-label={`Set up ${agent.name}`}
                      title={`Set up ${agent.name}`}
                      className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-sf-line bg-sf-control text-muted-foreground transition-colors hover:border-sf-line-strong hover:bg-sf-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      <Add size={16} weight="Outline" aria-hidden />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <Card padding="default" className="border-sf-line bg-sf-panel">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[13px] font-medium text-foreground">Remote MCP endpoint</h2>
                <p className="mt-1 font-mono text-xs text-accent-ink">{CONSOLE_CONFIG.mcpUrl}</p>
              </div>
              <Button
                variant="secondary"
                size="xs"
                onClick={() => void copyText("endpoint", endpointConfig)}
              >
                {copiedKey === "endpoint" ? (
                  <Check size={14} className="text-status-ok" aria-hidden />
                ) : (
                  <Copy size={14} aria-hidden />
                )}
                {copiedKey === "endpoint" ? "Copied" : "Copy config"}
              </Button>
            </div>
            <pre className="mt-3.5 overflow-x-auto rounded-lg border border-sf-line bg-sf-inset p-3.5 font-mono text-xs text-foreground">
              {endpointConfig}
            </pre>
          </Card>

          <section aria-labelledby="mcp-policies-heading">
            <h2
              id="mcp-policies-heading"
              className="mb-2.5 text-[13px] font-medium text-foreground/90"
            >
              Workspace agent policies
            </h2>
            {policiesQuery.isLoading ? (
              <TableSkeleton rows={2} />
            ) : (policiesQuery.data?.items ?? []).length === 0 ? (
              <EmptyState
                title="No agent policy found"
                description="Every newly created workspace automatically seeds a read-first agent policy."
              />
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
                    <div className="flex items-center gap-3 text-xs">
                      <span className="text-muted-foreground">
                        Mutations require approval:{" "}
                        {policy.requireApprovalForMutations ? "On" : "Off"}
                      </span>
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
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Unified Connect Provider Dialog (OAuth entry -> Scoped Token guide) */}
      <ConnectProviderDialog
        open={Boolean(connectProviderId)}
        onOpenChange={(open) => {
          if (!open) setConnectProviderId(null);
        }}
        providerId={connectProviderId}
        orgId={orgId}
        orgSlug={activeSlug}
        onConnected={(created) => {
          setConnectProviderId(null);
          setFeedback({
            kind: "ok",
            text: `Verified and encrypted ${created.displayName} (KEK v${created.kmsKeyVersion}). Initial sync started.`,
          });
        }}
      />

      {/* Manage Connected Provider Dialog */}
      <Dialog
        open={Boolean(manageEntry)}
        onOpenChange={(open) => {
          if (!open) setManageProviderId(null);
        }}
      >
        <DialogContent className="max-w-md">
          {manageEntry ? (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <BrandMark
                    id={manageEntry.id as BrandMarkId}
                    className="size-4.5 shrink-0 text-foreground"
                  />
                  <span>{manageEntry.name}</span>
                </DialogTitle>
                <DialogDescription>
                  {managedConnections.length} active connection
                  {managedConnections.length === 1 ? "" : "s"} in this organization.
                </DialogDescription>
              </DialogHeader>

              <div className="mt-4 divide-y divide-sf-line overflow-hidden rounded-xl border border-sf-line bg-sf-inset">
                {managedConnections.map((conn) => (
                  <div
                    key={conn.id}
                    className="flex flex-wrap items-center justify-between gap-3 p-3.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13px] font-medium text-foreground">
                          {conn.displayName}
                        </span>
                        <StatusPill status={conn.status} />
                      </div>
                      <p className="mt-1 font-mono text-xs text-muted-foreground">
                        {conn.authMethod === "github_app"
                          ? "GitHub App"
                          : conn.authMethod === "oauth"
                            ? "OAuth 2.0"
                            : "Token"}{" "}
                        · KEK v{conn.kmsKeyVersion} · synced {formatRelative(conn.lastSyncedAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="secondary"
                        size="xs"
                        disabled={syncMutation.isPending}
                        onClick={() => syncMutation.mutate(conn.id)}
                      >
                        <Refresh size={13} aria-hidden />
                        Sync
                      </Button>
                      <Button
                        variant="danger"
                        size="xs"
                        aria-label={`Remove ${conn.displayName}`}
                        onClick={() => deleteMutation.mutate(conn.id)}
                      >
                        <Trash size={13} aria-hidden />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>

              <DialogFooter>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setManageProviderId(null)}
                >
                  Done
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    const id = manageEntry.id;
                    setManageProviderId(null);
                    openConnectDialog(id);
                  }}
                >
                  <Add size={14} aria-hidden />
                  Add another
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* MCP Agent Setup Dialog */}
      <Dialog
        open={Boolean(selectedMcp)}
        onOpenChange={(open) => {
          if (!open) setSelectedMcp(null);
        }}
      >
        <DialogContent className="max-w-md">
          {selectedMcp ? (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <BrandMark id={selectedMcp.id} className="size-4.5 shrink-0 text-foreground" />
                  <span>Connect {selectedMcp.name}</span>
                </DialogTitle>
                <DialogDescription>{selectedMcp.hint}</DialogDescription>
              </DialogHeader>

              <div className="mt-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-muted-foreground">
                    {selectedMcp.snippetLabel}
                  </span>
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={() => void copyText(selectedMcp.id, selectedMcp.snippet)}
                  >
                    {copiedKey === selectedMcp.id ? (
                      <Check size={13} className="text-status-ok" aria-hidden />
                    ) : (
                      <Copy size={13} aria-hidden />
                    )}
                    {copiedKey === selectedMcp.id ? "Copied" : "Copy"}
                  </Button>
                </div>
                <pre className="overflow-x-auto rounded-lg border border-sf-line bg-sf-inset p-3.5 font-mono text-xs text-foreground">
                  {selectedMcp.snippet}
                </pre>
              </div>

              <DialogFooter>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setSelectedMcp(null)}
                >
                  Close
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
