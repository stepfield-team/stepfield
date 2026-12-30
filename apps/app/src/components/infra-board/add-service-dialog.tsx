import { PROVIDER_CATALOG } from "@stepfield/connectors/catalog";
import type { BoardConnectedProvider, ProviderId, Service } from "@stepfield/contracts";
import { Badge, Button, Skeleton } from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Layers,
  Plug,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ConnectProviderDialog } from "~/components/connect-provider-dialog";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { StatusPill } from "~/components/ui";
import { api } from "~/lib/api";

const POPULAR_CONNECT_ORDER: readonly ProviderId[] = [
  "vercel",
  "coolify",
  "railway",
  "render",
  "fly",
  "netlify",
  "neon",
  "supabase",
  "upstash",
  "cloudflare_dns",
  "sentry",
  "posthog",
  "better_stack",
  "resend",
  "inngest",
  "trigger_dev",
  "google_analytics",
];

const PROVIDER_NAME_BY_ID = new Map(PROVIDER_CATALOG.map((p) => [p.id, p.name]));

export function AddServiceDialog({
  open,
  onOpenChange,
  orgId,
  orgSlug,
  projectId,
  connectedProviders,
  initialProvider = null,
  initialQuery = "",
  onActionNotice,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgId: string;
  orgSlug: string;
  projectId: string;
  connectedProviders: BoardConnectedProvider[];
  initialProvider?: ProviderId | null;
  initialQuery?: string;
  onActionNotice: (notice: { kind: "ok" | "error"; text: string }) => void;
}) {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState("");
  const [providerFilter, setProviderFilter] = useState<ProviderId | "all">("all");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showConnectPicker, setShowConnectPicker] = useState(false);
  const [connectingProvider, setConnectingProvider] = useState<ProviderId | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);

  const linkableQuery = useQuery({
    queryKey: ["linkable-resources", orgId, projectId],
    queryFn: () => api.listLinkableResources(projectId, orgId),
    enabled: open && Boolean(orgId && projectId),
  });

  useEffect(() => {
    if (!open) return;
    setQuery(initialQuery);
    const providerConnected =
      initialProvider &&
      connectedProviders.some((c) => c.provider === initialProvider && c.connected);
    setProviderFilter(providerConnected && initialProvider ? initialProvider : "all");
    setSelectedIds([]);
    setShowConnectPicker(Boolean(initialProvider && !providerConnected));
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open, initialProvider, initialQuery, connectedProviders]);

  useEffect(() => {
    if (!open || connectingProvider !== null) return;
    const onGlobalKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (showConnectPicker) setShowConnectPicker(false);
        else onOpenChange(false);
      }
    };
    window.addEventListener("keydown", onGlobalKey);
    return () => window.removeEventListener("keydown", onGlobalKey);
  }, [open, connectingProvider, showConnectPicker, onOpenChange]);

  const activeNonGitHubConns = useMemo(
    () => connectedProviders.filter((c) => c.connected && c.connectionId && c.provider !== "github"),
    [connectedProviders],
  );

  const allLinkable = useMemo<Service[]>(
    () => linkableQuery.data?.items ?? [],
    [linkableQuery.data],
  );

  const providerCounts = useMemo(() => {
    const map = new Map<ProviderId, number>();
    for (const svc of allLinkable) {
      map.set(svc.provider, (map.get(svc.provider) ?? 0) + 1);
    }
    return map;
  }, [allLinkable]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allLinkable.filter((svc) => {
      if (providerFilter !== "all" && svc.provider !== providerFilter) return false;
      if (!q) return true;
      const provName = PROVIDER_NAME_BY_ID.get(svc.provider) ?? svc.provider;
      return (
        svc.name.toLowerCase().includes(q) ||
        svc.provider.toLowerCase().includes(q) ||
        provName.toLowerCase().includes(q) ||
        svc.kind.toLowerCase().includes(q) ||
        (svc.region ?? "").toLowerCase().includes(q) ||
        (svc.url ?? "").toLowerCase().includes(q)
      );
    });
  }, [allLinkable, providerFilter, query]);

  const connectedSet = useMemo(
    () => new Set(connectedProviders.filter((c) => c.connected).map((c) => c.provider)),
    [connectedProviders],
  );

  function invalidateAll() {
    void queryClient.invalidateQueries({ queryKey: ["project-board", orgId] });
    void queryClient.invalidateQueries({ queryKey: ["project-detected-apps", orgId, projectId] });
    void queryClient.invalidateQueries({ queryKey: ["linkable-resources", orgId, projectId] });
    void queryClient.invalidateQueries({ queryKey: ["services", orgId] });
    void queryClient.invalidateQueries({ queryKey: ["deployments", orgId] });
    void queryClient.invalidateQueries({ queryKey: ["analytics", orgId] });
  }

  const linkMutation = useMutation({
    mutationFn: (ids: string[]) => api.linkBoardServices(projectId, { serviceIds: ids }, orgId),
    onSuccess: (res) => {
      invalidateAll();
      onOpenChange(false);
      onActionNotice({
        kind: "ok",
        text: `Mapped ${res.linkedCount} live ${res.linkedCount === 1 ? "service" : "services"} onto your Infra Board.`,
      });
    },
    onError: (err) => {
      onActionNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not map selected services.",
      });
    },
  });

  async function handleSyncProviders() {
    if (syncingAll || activeNonGitHubConns.length === 0) return;
    setSyncingAll(true);
    try {
      await Promise.allSettled(
        activeNonGitHubConns.map((c) => api.syncConnection(c.connectionId!, orgId)),
      );
      await queryClient.invalidateQueries({ queryKey: ["linkable-resources", orgId, projectId] });
      await queryClient.invalidateQueries({ queryKey: ["project-board", orgId, projectId] });
      onActionNotice({
        kind: "ok",
        text: `Synced ${activeNonGitHubConns.length} connected ${activeNonGitHubConns.length === 1 ? "provider" : "providers"}.`,
      });
    } finally {
      setSyncingAll(false);
    }
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && selectedIds.length > 0) {
      e.preventDefault();
      linkMutation.mutate(selectedIds);
    }
  }

  if (!open) {
    return (
      <ConnectProviderDialog
        open={connectingProvider !== null}
        onOpenChange={(next) => {
          if (!next) setConnectingProvider(null);
        }}
        providerId={connectingProvider}
        orgId={orgId}
        orgSlug={orgSlug}
        returnTo="projects"
        showSuccessScreen={false}
        onConnected={() => {
          setConnectingProvider(null);
          invalidateAll();
        }}
        onOAuthComplete={() => {
          setConnectingProvider(null);
          invalidateAll();
        }}
      />
    );
  }

  const showingProvidersGrid =
    showConnectPicker || (activeNonGitHubConns.length === 0 && allLinkable.length === 0);

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 px-3 pt-[8vh] backdrop-blur-xs sm:px-4"
        onClick={() => onOpenChange(false)}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Map live infrastructure"
          onKeyDown={handleKeyDown}
          onClick={(e) => e.stopPropagation()}
          className="sf-scene-in w-full max-w-lg overflow-hidden rounded-2xl border border-sf-line-strong bg-sf-popover shadow-[0_28px_72px_-20px_rgba(0,0,0,0.58)]"
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-3 border-b border-sf-line px-5 py-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-[16px]/6 font-semibold tracking-[-0.02em] text-foreground">
                  {showingProvidersGrid ? "Connect a read-only provider" : "Map live infrastructure"}
                </h2>
                <Badge variant="neutral" size="sm">
                  Read-only
                </Badge>
              </div>
              <p className="mt-1 text-xs/relaxed text-muted-foreground">
                {showingProvidersGrid
                  ? "Authorize read-only access to pull deployed services, databases, domains, and telemetry onto this board."
                  : "Pick live services synced from your connected accounts to visualize and monitor on this project board."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label="Close modal"
              className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>

          {showingProvidersGrid ? (
            /* Connect Provider Grid */
            <div className="p-5">
              <div className="grid max-h-88 grid-cols-2 gap-2 overflow-y-auto pr-0.5 sm:grid-cols-3">
                {POPULAR_CONNECT_ORDER.map((pid) => {
                  const name = PROVIDER_NAME_BY_ID.get(pid) ?? pid;
                  const isConnected = connectedSet.has(pid);
                  return (
                    <button
                      key={pid}
                      type="button"
                      onClick={() => setConnectingProvider(pid)}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-sf-line bg-sf-panel px-3 py-2.5 text-left transition-colors hover:border-sf-line-strong hover:bg-sf-hover"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <BrandMark id={pid as BrandMarkId} className="size-4 shrink-0 text-foreground" />
                        <span className="truncate text-xs font-medium text-foreground">
                          {name}
                        </span>
                      </span>
                      {isConnected ? (
                        <span
                          className="size-1.5 shrink-0 rounded-full bg-status-ok"
                          title="Connected"
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>

              <div className="mt-4 flex items-center justify-between gap-2 border-t border-sf-line pt-3.5">
                {allLinkable.length > 0 || activeNonGitHubConns.length > 0 ? (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setShowConnectPicker(false)}
                  >
                    Back to live services
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    Zero write scopes required
                  </span>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => onOpenChange(false)}
                >
                  Close
                </Button>
              </div>
            </div>
          ) : (
            /* Live Synced Services Picker */
            <div className="p-5">
              {/* Search + Sync row */}
              <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground"
                    aria-hidden
                  />
                  <input
                    ref={inputRef}
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search live services, databases, domains…"
                    aria-label="Search live services"
                    className="h-9 w-full rounded-lg border border-sf-line bg-sf-control pr-3 pl-9 text-[13px] text-foreground placeholder:text-muted-foreground/80 transition-colors focus:border-sf-line-strong focus:bg-sf-panel focus:outline-none"
                  />
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  disabled={syncingAll || activeNonGitHubConns.length === 0}
                  onClick={() => void handleSyncProviders()}
                  title="Sync connected providers for newly deployed services"
                >
                  <RefreshCw
                    className={`size-3.5 ${syncingAll ? "animate-spin" : ""}`}
                    aria-hidden
                  />
                  <span>{syncingAll ? "Syncing…" : "Sync"}</span>
                </Button>
              </div>

              {/* Provider filter pills */}
              {providerCounts.size > 1 ? (
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setProviderFilter("all")}
                    className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors ${
                      providerFilter === "all"
                        ? "bg-foreground text-background"
                        : "border border-sf-line bg-sf-control text-muted-foreground hover:border-sf-line-strong hover:text-foreground"
                    }`}
                  >
                    <span>All</span>
                    <span className="font-mono tabular-nums opacity-75">
                      {allLinkable.length}
                    </span>
                  </button>
                  {Array.from(providerCounts.entries()).map(([pid, cnt]) => {
                    const active = providerFilter === pid;
                    return (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => setProviderFilter(pid)}
                        className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition-colors ${
                          active
                            ? "bg-foreground text-background"
                            : "border border-sf-line bg-sf-control text-muted-foreground hover:border-sf-line-strong hover:text-foreground"
                        }`}
                      >
                        <BrandMark id={pid as BrandMarkId} className="size-3" />
                        <span>{PROVIDER_NAME_BY_ID.get(pid) ?? pid}</span>
                        <span className="font-mono tabular-nums opacity-75">{cnt}</span>
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {/* Scrollable results list */}
              <div className="mt-3 max-h-76 overflow-y-auto rounded-xl border border-sf-line bg-sf-inset/45 p-1.5">
                {linkableQuery.isLoading ? (
                  <div className="space-y-1.5 p-2">
                    {Array.from({ length: 4 }).map((_, idx) => (
                      <div
                        key={idx}
                        className="flex h-12 items-center justify-between gap-3 rounded-lg bg-sf-panel px-3"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Skeleton className="size-7 shrink-0 rounded-lg" delayMs={idx * 65} />
                          <div className="space-y-1.5">
                            <Skeleton className="h-3.5 w-32 rounded-full" delayMs={idx * 65 + 25} />
                            <Skeleton className="h-2.5 w-24 rounded-full" delayMs={idx * 65 + 50} />
                          </div>
                        </div>
                        <Skeleton className="h-5 w-16 shrink-0 rounded-full" delayMs={idx * 65 + 75} />
                      </div>
                    ))}
                  </div>
                ) : filtered.length === 0 ? (
                  <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
                    <span className="flex size-9 items-center justify-center rounded-xl border border-sf-line bg-sf-panel text-muted-foreground">
                      <Layers className="size-4" aria-hidden />
                    </span>
                    <p className="mt-3 text-[13px] font-medium text-foreground">
                      {allLinkable.length === 0
                        ? "All discovered services are already mapped"
                        : "No matching services found"}
                    </p>
                    <p className="mt-1 max-w-xs text-xs/relaxed text-muted-foreground">
                      {allLinkable.length === 0
                        ? "Click Sync above after deploying on a provider, or connect another read-only provider."
                        : "Try a different search query or clear the provider filter."}
                    </p>
                  </div>
                ) : (
                  <ul className="space-y-1">
                    {filtered.map((svc) => {
                      const checked = selectedIds.includes(svc.id);
                      const provLabel = PROVIDER_NAME_BY_ID.get(svc.provider) ?? svc.provider;
                      return (
                        <li key={svc.id}>
                          <button
                            type="button"
                            onClick={() => toggleSelect(svc.id)}
                            className={`flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                              checked
                                ? "bg-sf-elevated ring-1 ring-accent/60"
                                : "hover:bg-sf-hover"
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span
                                className={`flex size-4.5 shrink-0 items-center justify-center rounded border transition-colors ${
                                  checked
                                    ? "border-accent bg-accent text-accent-foreground"
                                    : "border-sf-line-strong bg-sf-panel"
                                }`}
                              >
                                {checked ? <Check className="size-3" strokeWidth={2.5} /> : null}
                              </span>
                              <BrandMark
                                id={svc.provider as BrandMarkId}
                                className="size-4 shrink-0 text-foreground"
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <p className="truncate text-[13px] font-medium text-foreground">
                                    {svc.name}
                                  </p>
                                  {svc.sharedProjectNames && svc.sharedProjectNames.length > 0 ? (
                                    <span
                                      className="inline-flex shrink-0 items-center rounded-md border border-sf-line bg-sf-panel px-1.5 py-0.5 text-xs/none font-medium text-muted-foreground"
                                      title={`Also mapped on ${svc.sharedProjectNames.join(", ")} — adding shares it without removing it`}
                                    >
                                      Shared · {svc.sharedProjectNames[0]}
                                      {svc.sharedProjectNames.length > 1
                                        ? ` +${svc.sharedProjectNames.length - 1}`
                                        : ""}
                                    </span>
                                  ) : null}
                                </div>
                                <p className="truncate font-mono text-xs text-muted-foreground">
                                  {provLabel} · {svc.kind}
                                  {svc.region ? ` · ${svc.region}` : ""}
                                </p>
                              </div>
                            </div>
                            <StatusPill status={svc.status} />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {/* Footer */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-sf-line pt-3.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowConnectPicker(true)}
                >
                  <Plug className="size-3.5" aria-hidden />
                  Connect provider
                </Button>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => onOpenChange(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={selectedIds.length === 0 || linkMutation.isPending}
                    onClick={() => linkMutation.mutate(selectedIds)}
                  >
                    {linkMutation.isPending
                      ? "Mapping…"
                      : selectedIds.length > 0
                        ? `Map ${selectedIds.length} ${selectedIds.length === 1 ? "service" : "services"}`
                        : "Map to board"}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <ConnectProviderDialog
        open={connectingProvider !== null}
        onOpenChange={(next) => {
          if (!next) setConnectingProvider(null);
        }}
        providerId={connectingProvider}
        orgId={orgId}
        orgSlug={orgSlug}
        returnTo="projects"
        showSuccessScreen={false}
        onConnected={() => {
          setConnectingProvider(null);
          setShowConnectPicker(false);
          invalidateAll();
        }}
        onOAuthComplete={() => {
          setConnectingProvider(null);
          setShowConnectPicker(false);
          invalidateAll();
        }}
      />
    </>
  );
}
