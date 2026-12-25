import { PROVIDER_CATALOG, type ProviderCatalogEntry } from "@stepfield/connectors/catalog";
import type { ConnectionSummary, ProviderCategory, ProviderId } from "@stepfield/contracts";
import { Badge, Button, Card } from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import ArrowRight from "reicon-react/icons/ArrowRight";
import Check from "reicon-react/icons/Check";
import ChevronRight from "reicon-react/icons/ChevronRight";
import Copy from "reicon-react/icons/Copy";
import Search from "reicon-react/icons/Search";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { ConnectionsGridSkeleton, CardListSkeleton } from "~/components/section-skeletons";
import {
  EmptyState,
  StatusPill,
} from "~/components/ui";
import { WorkspaceLink } from "~/components/workspace-link";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";
import { CONSOLE_CONFIG } from "~/lib/config";
import { MCP_CONNECTORS } from "~/lib/mcp-connectors";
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

export function ConnectionsPage() {
  const navigate = useNavigate();
  const searchStr = useRouterState({ select: (s) => s.location.searchStr });
  const { data: session } = authClient.useSession();
  const { data: orgs } = authClient.useListOrganizations();
  const orgId = session?.session?.activeOrganizationId ?? undefined;
  const activeSlug = orgs?.find((o) => o.id === orgId)?.slug ?? "";
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<MainTab>(() =>
    new URLSearchParams(searchStr).get("tab") === "mcp" ? "mcp" : "providers",
  );
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    const requested = new URLSearchParams(searchStr).get("tab");
    if (requested === "mcp") setTab("mcp");
    else if (requested === "providers") setTab("providers");
  }, [searchStr]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const connected = params.get("connected");
    const action = params.get("action");
    const name = params.get("name");
    const oauthError = params.get("oauth_error");
    if (connected) {
      setFeedback({
        kind: "ok",
        text:
          action === "updated"
            ? name
              ? `Updated ${name}. Sync started.`
              : `Updated ${connected} connection. Sync started.`
            : name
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
      params.delete("action");
      params.delete("name");
      params.delete("oauth_error");
      params.delete("oauth_code");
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

  const toggleReadTools = useMutation({
    mutationFn: (args: { id: string; allowReadTools: boolean }) =>
      api.updatePolicy(args.id, { allowReadTools: args.allowReadTools }, orgId),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["policies"] }),
  });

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

  const detailHrefForProvider = (providerId: ProviderId) =>
    activeSlug
      ? buildWorkspacePath(activeSlug, `connections/${providerId}`)
      : `/connections/${providerId}`;

  const detailHrefForMcp = (agentId: string) =>
    activeSlug
      ? buildWorkspacePath(activeSlug, `connections/mcp/${agentId}`)
      : `/connections/mcp/${agentId}`;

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
                <WorkspaceLink
                  href={
                    activeSlug ? buildWorkspacePath(activeSlug, "billing") : "/billing"
                  }
                >
                  Upgrade
                  <ArrowRight size={12} aria-hidden />
                </WorkspaceLink>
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
          <ConnectionsGridSkeleton />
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
                    const hasError = existing.some((c) => c.status === "error");
                    const hasRevoked = existing.some((c) => c.status === "revoked");
                    const isLive = provider.status === "live";
                    const href = detailHrefForProvider(provider.id);

                    return (
                      <a
                        key={provider.id}
                        href={href}
                        onClick={(e) => {
                          e.preventDefault();
                          void navigate({ href });
                        }}
                        className="group flex items-center justify-between gap-4 rounded-xl border border-sf-line bg-sf-panel px-4 py-4 transition-colors hover:border-sf-line-strong hover:bg-sf-panel-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <BrandMark
                              id={provider.id as BrandMarkId}
                              className="size-5 shrink-0 text-foreground"
                            />
                            <span className="truncate text-[15px] font-semibold tracking-[-0.015em] text-foreground">
                              {provider.name}
                            </span>
                            {isConnected ? (
                              hasError || hasRevoked ? (
                                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-status-warn/15 px-2.5 py-0.5 text-xs font-medium text-status-warn">
                                  <span
                                    className="size-1.5 rounded-full bg-status-warn"
                                    aria-hidden="true"
                                  />
                                  {hasError ? "Attention" : "Revoked"}
                                </span>
                              ) : (
                                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-status-ok/15 px-2.5 py-0.5 text-xs font-medium text-status-ok">
                                  <span
                                    className="size-1.5 rounded-full bg-status-ok"
                                    aria-hidden="true"
                                  />
                                  {existing.length > 1
                                    ? `${existing.length} connected`
                                    : "Connected"}
                                </span>
                              )
                            ) : !isLive ? (
                              <Badge variant="neutral" size="sm" className="shrink-0">
                                Planned
                              </Badge>
                            ) : null}
                          </div>
                          <p className="mt-2 line-clamp-2 text-[13px]/snug text-muted-foreground">
                            {provider.note}
                          </p>
                        </div>

                        <ChevronRight
                          size={16}
                          weight="Outline"
                          className="shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                          aria-hidden
                        />
                      </a>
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
                {visibleMcpConnectors.map((agent) => {
                  const href = detailHrefForMcp(agent.id);
                  return (
                    <a
                      key={agent.id}
                      href={href}
                      onClick={(e) => {
                        e.preventDefault();
                        void navigate({ href });
                      }}
                      className="group flex items-center justify-between gap-4 rounded-xl border border-sf-line bg-sf-panel px-4 py-4 transition-colors hover:border-sf-line-strong hover:bg-sf-panel-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <BrandMark id={agent.id} className="size-5 shrink-0 text-foreground" />
                          <span className="truncate text-[15px] font-semibold tracking-[-0.015em] text-foreground">
                            {agent.name}
                          </span>
                        </div>
                        <p className="mt-2 line-clamp-2 text-[13px]/snug text-muted-foreground">
                          {agent.description}
                        </p>
                      </div>
                      <ChevronRight
                        size={16}
                        weight="Outline"
                        className="shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                        aria-hidden
                      />
                    </a>
                  );
                })}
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
              <CardListSkeleton rows={2} />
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
    </div>
  );
}
