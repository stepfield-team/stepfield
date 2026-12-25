import type { BoardNode, Deployment, LogEntry, ProviderId } from "@stepfield/contracts";
import {
  Badge,
  Button,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ClipboardPaste,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  RefreshCw,
  Rocket,
  Trash2,
  Undo2,
  Unlink,
  Upload,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { StatusPill, formatRelative } from "~/components/ui";
import { api } from "~/lib/api";
import { CONSOLE_CONFIG } from "~/lib/config";
import { parseDotEnvBlock } from "./env-parser";

export type DrawerTab = "deployments" | "variables" | "logs" | "settings";

const PROVIDER_LABELS: Partial<Record<ProviderId, string>> = {
  github: "GitHub",
  vercel: "Vercel",
  render: "Render",
  railway: "Railway",
  fly: "Fly.io",
  netlify: "Netlify",
  neon: "Neon",
  supabase: "Supabase",
  upstash: "Upstash",
  cloudflare_dns: "Cloudflare DNS",
};

interface LiveStreamStatus {
  deploymentId: string | null;
  deploymentStatus: string | null;
  serviceStatus: string;
  provisionState: string;
}

export function ServiceInspectorDrawer({
  orgId,
  projectId,
  node,
  isOpen = true,
  initialTab,
  initialTabNonce = 0,
  allNodes,
  projectDeployments,
  canDestroyRemote = false,
  deployableCount = 0,
  pendingDeployCount = 0,
  onOpenAddService,
  onOpenDeployStack,
  onRequestDestroy,
  onClose,
  onNotice,
}: {
  orgId: string;
  projectId: string;
  node: BoardNode;
  isOpen?: boolean;
  initialTab?: DrawerTab;
  initialTabNonce?: number;
  allNodes: BoardNode[];
  projectDeployments: Deployment[];
  canDestroyRemote?: boolean;
  deployableCount?: number;
  pendingDeployCount?: number;
  onOpenAddService?: () => void;
  onOpenDeployStack?: () => void;
  onRequestDestroy?: (node: BoardNode) => void;
  onClose: () => void;
  onNotice: (notice: { kind: "ok" | "error"; text: string }) => void;
}) {
  const queryClient = useQueryClient();
  const valueInputRef = useRef<HTMLInputElement>(null);
  const envFileInputRef = useRef<HTMLInputElement>(null);
  const logViewportRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);

  const supportsVariables =
    node.kind === "frontend" ||
    node.kind === "api" ||
    node.kind === "worker" ||
    node.kind === "queue";

  const providerLabel = PROVIDER_LABELS[node.provider] ?? node.provider;
  const [tab, setTab] = useState<DrawerTab>("deployments");
  const [envKey, setEnvKey] = useState("");
  const [envSourceType, setEnvSourceType] = useState<"literal" | "service_output">(
    "literal",
  );
  const [envValue, setEnvValue] = useState("");
  const [syncEnvToProvider, setSyncEnvToProvider] = useState(true);
  const [refServiceId, setRefServiceId] = useState("");
  const [refOutputKey, setRefOutputKey] = useState("DATABASE_URL");
  const [showPasteEnv, setShowPasteEnv] = useState(false);
  const [pasteEnvText, setPasteEnvText] = useState("");
  const [bulkImporting, setBulkImporting] = useState(false);

  // Live env variable reveal / copy / inline-edit state
  const [revealedKeys, setRevealedKeys] = useState<Set<string>>(() => new Set());
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState("");
  const [editingReveal, setEditingReveal] = useState(false);

  // Live streaming log state
  const [streamedLogs, setStreamedLogs] = useState<LogEntry[]>([]);
  const [streamState, setStreamState] = useState<"idle" | "connecting" | "live" | "error">(
    "idle",
  );
  const [streamNonce, setStreamNonce] = useState(0);
  const [liveStatus, setLiveStatus] = useState<LiveStreamStatus | null>(null);

  // Reset per-node transient state when switching inspected nodes
  useEffect(() => {
    setStreamedLogs([]);
    setLiveStatus(null);
    setStreamState("idle");
    setShowPasteEnv(false);
    setPasteEnvText("");
    setRevealedKeys(new Set());
    setEditingKey(null);
    setEditingValue("");
    setEditingReveal(false);
    stickToBottomRef.current = true;
  }, [node.id]);

  // Honor explicit tab jumps (e.g., double-click quick menu -> Logs or Variables)
  useEffect(() => {
    if (!initialTab || initialTabNonce <= 0) return;
    if (initialTab === "variables" && !supportsVariables) {
      setTab("deployments");
    } else {
      setTab(initialTab);
    }
  }, [initialTab, initialTabNonce, supportsVariables]);

  // Keep Variables tab closed on databases, caches, DNS, and repo nodes
  useEffect(() => {
    if (!supportsVariables && tab === "variables") {
      setTab("deployments");
    }
  }, [supportsVariables, tab]);

  const envQuery = useQuery({
    queryKey: ["service-env", orgId, projectId, node.id],
    queryFn: () => api.listServiceEnvVars(projectId, node.id, orgId, true),
    enabled: Boolean(
      isOpen && supportsVariables && orgId && projectId && node.id && tab === "variables",
    ),
  });

  // Auto-detected repository apps & expected env var hints (only for compute/hosting services)
  const detectedAppsQuery = useQuery({
    queryKey: ["project-detected-apps", orgId, projectId],
    queryFn: () => api.getProjectDetectedApps(projectId, orgId),
    enabled: Boolean(
      isOpen && supportsVariables && orgId && projectId && tab === "variables",
    ),
    staleTime: 60_000,
    retry: false,
  });

  const isActiveBuild =
    node.provisionState === "provisioning" ||
    node.latestDeploymentStatus === "building" ||
    node.latestDeploymentStatus === "queued";

  const isHostingProvider =
    node.provider === "railway" ||
    node.provider === "vercel" ||
    node.provider === "render";

  const shouldStreamLogs = Boolean(
    isOpen &&
      orgId &&
      projectId &&
      node.id &&
      (tab === "logs" ||
        isActiveBuild ||
        node.provisionState === "failed" ||
        (tab === "deployments" && isHostingProvider && node.provisionState !== "draft")),
  );

  // Live SSE streaming for build, runtime, and deploy step logs + real-time deployment status sync
  useEffect(() => {
    if (!shouldStreamLogs || typeof window === "undefined") {
      setStreamState("idle");
      return;
    }

    setStreamState("connecting");
    const params = new URLSearchParams({
      projectId,
      serviceId: node.id,
      limit: "100",
    });
    const source = new EventSource(
      `${CONSOLE_CONFIG.apiUrl}/api/v1/logs/stream?${params.toString()}`,
      { withCredentials: true },
    );

    const onConnected = () => setStreamState("live");
    const onLogs = (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(String(ev.data)) as { items?: LogEntry[] };
        const incoming = parsed.items ?? [];
        if (incoming.length === 0) return;
        setStreamState("live");
        setStreamedLogs((prev) => {
          const byId = new Map(prev.map((l) => [l.id, l]));
          for (const item of incoming) byId.set(item.id, item);
          const merged = Array.from(byId.values());
          merged.sort((a, b) => (a.timestamp > b.timestamp ? 1 : -1));
          return merged.slice(-200);
        });
      } catch {
        // Ignore malformed SSE frames
      }
    };

    const onStatus = (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(String(ev.data)) as LiveStreamStatus;
        setLiveStatus(parsed);
        void queryClient.invalidateQueries({
          queryKey: ["project-board", orgId, projectId],
        });
        void queryClient.invalidateQueries({ queryKey: ["deployments", orgId] });
      } catch {
        // Ignore malformed status frame
      }
    };

    const onError = () => {
      setStreamState((prev) => (prev === "live" ? "connecting" : "error"));
    };

    source.addEventListener("connected", onConnected);
    source.addEventListener("logs", onLogs);
    source.addEventListener("status", onStatus);
    source.addEventListener("error", onError);

    return () => {
      source.removeEventListener("connected", onConnected);
      source.removeEventListener("logs", onLogs);
      source.removeEventListener("status", onStatus);
      source.removeEventListener("error", onError);
      source.close();
    };
  }, [shouldStreamLogs, projectId, node.id, orgId, queryClient, streamNonce]);

  // Auto-scroll streaming log viewport to bottom unless user scrolled up
  useEffect(() => {
    if (tab !== "logs" || !stickToBottomRef.current) return;
    const el = logViewportRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [streamedLogs, tab]);

  const serviceDeps = projectDeployments.filter((d) => d.serviceId === node.id);
  const latestFailureLog = useMemo(() => {
    for (let i = streamedLogs.length - 1; i >= 0; i--) {
      if (streamedLogs[i]!.level === "error") return streamedLogs[i]!;
    }
    return null;
  }, [streamedLogs]);

  // Match expected env vars from repository detector (.env.example + static code scan)
  const expectedEnvHints = useMemo(() => {
    const data = detectedAppsQuery.data;
    if (!data) return [];
    const cfg = (node.config ?? {}) as Record<string, unknown>;
    const nodeRoot =
      typeof cfg.rootDirectory === "string" && cfg.rootDirectory.trim()
        ? cfg.rootDirectory.trim()
        : ".";
    const nodeRepo =
      typeof cfg.repoFullName === "string" && cfg.repoFullName.trim()
        ? cfg.repoFullName.trim().toLowerCase()
        : null;

    const hints = new Set<string>();
    const matchedApp = data.apps.find((a) => {
      const repoOk = !nodeRepo || a.repoFullName.toLowerCase() === nodeRepo;
      return repoOk && a.rootDirectory === nodeRoot;
    });
    if (matchedApp) {
      for (const k of matchedApp.envHints) hints.add(k);
    } else if (data.apps.length === 1) {
      for (const k of data.apps[0]!.envHints) hints.add(k);
    }

    for (const r of data.repositories) {
      if (!nodeRepo || r.repoFullName.toLowerCase() === nodeRepo) {
        for (const k of r.rootEnvHints) hints.add(k);
      }
    }
    return Array.from(hints);
  }, [detectedAppsQuery.data, node.config]);

  const configuredEnvKeys = useMemo(
    () => new Set((envQuery.data?.items ?? []).map((e) => e.key.toUpperCase())),
    [envQuery.data],
  );

  const deployServiceMutation = useMutation({
    mutationFn: () => api.deploySingleService(projectId, node.id, orgId),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["project-board", orgId, projectId] });
      void queryClient.invalidateQueries({ queryKey: ["deploy-plan", orgId, projectId] });
      void queryClient.invalidateQueries({ queryKey: ["deployments", orgId] });
      setStreamNonce((n) => n + 1);
      onNotice({ kind: res.ok ? "ok" : "error", text: res.summary });
    },
    onError: (err) => {
      void queryClient.invalidateQueries({ queryKey: ["project-board", orgId, projectId] });
      void queryClient.invalidateQueries({ queryKey: ["deploy-plan", orgId, projectId] });
      setStreamNonce((n) => n + 1);
      onNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not deploy service.",
      });
    },
  });

  const removeMutation = useMutation({
    mutationFn: () => api.removeBoardService(projectId, node.id, orgId),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["project-board", orgId, projectId] });
      void queryClient.invalidateQueries({ queryKey: ["services", orgId] });
      onNotice({
        kind: "ok",
        text: res.deleted
          ? `Removed draft "${node.label}" from the Infra Board.`
          : `Unlinked "${node.label}" from this project (your cloud service remains untouched).`,
      });
      onClose();
    },
  });

  const upsertEnvMutation = useMutation({
    mutationFn: (override?: { key: string; value: string; isSecret?: boolean }) => {
      const targetKey = (override?.key ?? envKey).trim().toUpperCase();
      const targetSourceType = override ? "literal" : envSourceType;
      const targetVal = override ? override.value : envValue;
      const targetSecret =
        override?.isSecret ??
        (!targetKey.startsWith("NEXT_PUBLIC_") && !targetKey.startsWith("VITE_"));
      return api.upsertServiceEnvVar(
        projectId,
        node.id,
        {
          key: targetKey,
          sourceType: targetSourceType,
          value: targetSourceType === "literal" ? targetVal : undefined,
          sourceServiceId:
            targetSourceType === "service_output" ? refServiceId || null : null,
          sourceOutputKey:
            targetSourceType === "service_output" ? refOutputKey.trim() : null,
          isSecret: targetSecret,
          syncToProvider: syncEnvToProvider,
        },
        orgId,
      );
    },
    onSuccess: (res) => {
      setEnvKey("");
      setEnvValue("");
      setEditingKey(null);
      setEditingValue("");
      setEditingReveal(false);
      void queryClient.invalidateQueries({
        queryKey: ["service-env", orgId, projectId, node.id],
      });
      void queryClient.invalidateQueries({ queryKey: ["project-board", orgId, projectId] });
      if (res.syncWarning) {
        onNotice({ kind: "error", text: res.syncWarning });
      } else if (res.syncedToProvider) {
        onNotice({
          kind: "ok",
          text: `Saved ${res.key} and pushed live to ${providerLabel}.`,
        });
      } else {
        onNotice({ kind: "ok", text: `Saved ${res.key} in encrypted vault.` });
      }
    },
    onError: (err) => {
      onNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not save env var.",
      });
    },
  });

  const deleteEnvMutation = useMutation({
    mutationFn: (key: string) =>
      api.deleteServiceEnvVar(projectId, node.id, key, orgId, syncEnvToProvider),
    onSuccess: (res, key) => {
      void queryClient.invalidateQueries({
        queryKey: ["service-env", orgId, projectId, node.id],
      });
      void queryClient.invalidateQueries({ queryKey: ["project-board", orgId, projectId] });
      if (res.syncWarning) {
        onNotice({ kind: "error", text: res.syncWarning });
      } else if (res.deletedOnProvider) {
        onNotice({
          kind: "ok",
          text: `Deleted ${key} from ${providerLabel} and vault.`,
        });
      }
    },
    onError: (err) => {
      onNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not delete env var.",
      });
    },
  });

  const proposeRollback = useMutation({
    mutationFn: (dep: Deployment) =>
      api.createApproval(
        {
          projectId,
          action: "deployment:rollback",
          targetSummary: `Rollback ${node.label} (${dep.provider}) to ${dep.externalDeploymentId}`,
          payload: {
            provider: dep.provider,
            projectId: String(dep.metadata.projectName ?? node.label),
            serviceId: node.id,
            targetDeploymentId: dep.externalDeploymentId,
          },
          expiresInMinutes: 60,
        },
        orgId,
      ),
    onSuccess: (created) => {
      onNotice({
        kind: "ok",
        text: `Queued rollback ${created.id.slice(0, 8)} for sign-off in Approvals.`,
      });
    },
  });

  function onAddEnv(e: FormEvent) {
    e.preventDefault();
    if (!envKey.trim()) return;
    upsertEnvMutation.mutate(undefined);
  }

  async function importParsedEnvEntries(
    entries: Array<{ key: string; value: string }>,
    sourceLabel: string,
  ) {
    if (entries.length === 0) {
      onNotice({ kind: "error", text: `No valid KEY=VALUE lines found in ${sourceLabel}.` });
      return;
    }
    setBulkImporting(true);
    try {
      const results = await Promise.all(
        entries.map((entry) =>
          api.upsertServiceEnvVar(
            projectId,
            node.id,
            {
              key: entry.key,
              sourceType: "literal",
              value: entry.value,
              isSecret:
                !entry.key.startsWith("NEXT_PUBLIC_") &&
                !entry.key.startsWith("VITE_"),
              syncToProvider: syncEnvToProvider,
            },
            orgId,
          ),
        ),
      );
      void queryClient.invalidateQueries({
        queryKey: ["service-env", orgId, projectId, node.id],
      });
      void queryClient.invalidateQueries({
        queryKey: ["project-board", orgId, projectId],
      });
      setShowPasteEnv(false);
      setPasteEnvText("");
      const pushedCount = results.filter((r) => r.syncedToProvider).length;
      onNotice({
        kind: "ok",
        text:
          pushedCount > 0
            ? `Imported ${entries.length} ${entries.length === 1 ? "variable" : "variables"} from ${sourceLabel} and pushed ${pushedCount} live to ${providerLabel}.`
            : `Imported ${entries.length} encrypted ${entries.length === 1 ? "variable" : "variables"} from ${sourceLabel}.`,
      });
    } catch (err) {
      onNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not import variables.",
      });
    } finally {
      setBulkImporting(false);
    }
  }

  async function handleDrawerEnvFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      await importParsedEnvEntries(parseDotEnvBlock(text), file.name);
    } catch {
      onNotice({ kind: "error", text: `Could not read ${file.name}.` });
    }
  }

  const otherNodes = allNodes.filter((n) => n.id !== node.id && n.kind !== "repo");
  const canDeployThis =
    node.kind !== "repo" &&
    node.kind !== "observability" &&
    ["vercel", "render", "railway", "neon", "supabase", "upstash", "cloudflare_dns"].includes(
      node.provider,
    );

  // Resolve accurate real-time status badge (never show "Healthy" when failed or building!)
  const effectiveProvisionState = liveStatus?.provisionState ?? node.provisionState;
  const effectiveDepStatus =
    liveStatus?.deploymentStatus ?? node.latestDeploymentStatus;
  const effectiveSvcStatus = liveStatus?.serviceStatus ?? node.status;

  const pillProps = (() => {
    if (effectiveProvisionState === "draft") {
      return { status: "pending", label: "Draft" };
    }
    if (effectiveProvisionState === "provisioning") {
      return { status: "building", label: "Provisioning" };
    }
    if (
      effectiveProvisionState === "failed" ||
      effectiveDepStatus === "error" ||
      effectiveSvcStatus === "down"
    ) {
      return { status: "error", label: "Failed" };
    }
    if (effectiveDepStatus === "building" || effectiveDepStatus === "queued") {
      return { status: "building", label: "Building" };
    }
    return { status: effectiveSvcStatus, label: undefined };
  })();

  const isFailedState =
    effectiveProvisionState === "failed" ||
    effectiveDepStatus === "error" ||
    effectiveSvcStatus === "down";

  return (
    <aside
      aria-label={`Inspect ${node.label}`}
      className="flex h-full w-full flex-col border-l border-sf-line bg-sf-panel sm:w-96"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-sf-line px-4 py-3.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <BrandMark
              id={node.provider as BrandMarkId}
              className="size-4.5 shrink-0 text-foreground"
            />
            <h2 className="truncate text-[15px] font-semibold tracking-[-0.015em] text-foreground">
              {node.label}
            </h2>
          </div>
          <p className="mt-1 truncate text-xs text-muted-foreground">
            {node.accountLabel ? `Runs in ${node.accountLabel}` : node.provider} · {node.kind}
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close inspector"
          className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>

      {/* Primary actions strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sf-line bg-sf-inset/50 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <StatusPill status={pillProps.status} label={pillProps.label} />
          {node.url ? (
            <a
              href={node.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              Open
              <ExternalLink className="size-3" aria-hidden />
            </a>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5">
          {onOpenAddService ? (
            <Button
              variant="secondary"
              size="xs"
              className="sm:hidden"
              onClick={onOpenAddService}
            >
              <Plus className="size-3" aria-hidden />
              Add
            </Button>
          ) : null}
          {onOpenDeployStack && deployableCount > 0 ? (
            <Button
              variant="secondary"
              size="xs"
              className="sm:hidden"
              onClick={onOpenDeployStack}
            >
              <Rocket className="size-3" aria-hidden />
              {pendingDeployCount > 0 ? `Stack (${pendingDeployCount})` : "Stack"}
            </Button>
          ) : null}
          {canDeployThis ? (
            <Button
              variant="accent"
              size="xs"
              disabled={deployServiceMutation.isPending}
              onClick={() => deployServiceMutation.mutate()}
            >
              <Rocket className="size-3" aria-hidden />
              {deployServiceMutation.isPending
                ? "Deploying…"
                : effectiveProvisionState === "draft"
                  ? "Deploy"
                  : isFailedState
                    ? "Retry deploy"
                    : "Redeploy"}
            </Button>
          ) : null}
        </div>
      </div>

      {/* Drawer tabs — Variables tab only appears for compute/hosting nodes */}
      <div
        role="tablist"
        aria-label="Service inspector sections"
        className={`grid border-b border-sf-line px-2 pt-1 ${
          supportsVariables ? "grid-cols-4" : "grid-cols-3"
        }`}
      >
        {(
          [
            { id: "deployments" as const, label: "Deploys" },
            ...(supportsVariables
              ? [{ id: "variables" as const, label: "Variables" }]
              : []),
            { id: "logs" as const, label: "Logs" },
            { id: "settings" as const, label: "Settings" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`cursor-pointer border-b-2 py-2 text-xs font-medium transition-colors ${
              tab === t.id
                ? "border-accent text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Scrollable body */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {tab === "deployments" ? (
          <div className="space-y-3">
            {isFailedState && latestFailureLog ? (
              <div className="rounded-xl border border-status-alert/35 bg-accent-soft p-3 text-xs/relaxed text-accent-ink">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium">Last deployment failed</p>
                  <button
                    type="button"
                    onClick={() => setTab("logs")}
                    className="cursor-pointer font-medium underline underline-offset-2"
                  >
                    View logs
                  </button>
                </div>
                <p className="mt-1 break-words font-mono text-xs text-accent-ink/90">
                  {latestFailureLog.message}
                </p>
              </div>
            ) : null}

            {serviceDeps.length === 0 ? (
              <p className="rounded-xl border border-dashed border-sf-line p-4 text-center text-xs text-muted-foreground">
                {effectiveProvisionState === "draft"
                  ? "Click Deploy above (or Deploy stack) to provision this resource in your account."
                  : isFailedState
                    ? "Inspect the failure detail above or open the Logs tab, then click Retry deploy."
                    : "No deployments tracked for this service yet."}
              </p>
            ) : (
              <ul className="space-y-2">
                {serviceDeps.slice(0, 12).map((dep, idx) => {
                  const displayStatus =
                    idx === 0 && liveStatus?.deploymentStatus
                      ? liveStatus.deploymentStatus
                      : dep.status;
                  return (
                    <li
                      key={dep.id}
                      className="rounded-xl border border-sf-line bg-sf-inset/60 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <StatusPill status={displayStatus} />
                        <span className="font-mono text-muted-foreground tabular-nums">
                          {formatRelative(dep.startedAt)}
                        </span>
                      </div>
                      <p className="mt-1.5 line-clamp-2 text-foreground">
                        {dep.commitMessage ?? dep.externalDeploymentId}
                      </p>
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <Badge variant="neutral" size="sm">
                          {dep.origin === "stepfield" ? "Stepfield" : "GitHub repo"}
                        </Badge>
                        {displayStatus === "ready" &&
                        (dep.provider === "vercel" ||
                          dep.provider === "render" ||
                          dep.provider === "railway") ? (
                          <Button
                            variant="secondary"
                            size="xs"
                            disabled={proposeRollback.isPending}
                            onClick={() => proposeRollback.mutate(dep)}
                          >
                            <Undo2 className="size-3" aria-hidden />
                            Rollback
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : tab === "variables" && supportsVariables ? (
          <div className="space-y-4">
            {/* Live provider variable sync status + local .env import toolbar */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    disabled={bulkImporting}
                    onClick={() => envFileInputRef.current?.click()}
                  >
                    <Upload className="size-3" aria-hidden />
                    {bulkImporting ? "Importing…" : "Upload .env"}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    disabled={bulkImporting}
                    onClick={() => setShowPasteEnv((v) => !v)}
                  >
                    <ClipboardPaste className="size-3" aria-hidden />
                    Paste .env
                  </Button>
                  <input
                    ref={envFileInputRef}
                    type="file"
                    accept=".env,.env.*,text/plain"
                    onChange={(e) => void handleDrawerEnvFile(e)}
                    className="sr-only"
                    aria-label="Upload .env file"
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={envQuery.isFetching}
                  onClick={() => void envQuery.refetch()}
                  title={`Refresh variables from ${providerLabel}`}
                >
                  <RefreshCw
                    className={`size-3 ${envQuery.isFetching ? "animate-spin" : ""}`}
                    aria-hidden
                  />
                  Sync
                </Button>
              </div>

              {envQuery.data?.liveSynced ? (
                <p className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5 text-status-ok">
                    <span className="size-1.5 rounded-full bg-status-ok" />
                    Live variables synced from {providerLabel}
                  </span>
                  <span className="font-mono tabular-nums">
                    {(envQuery.data.items ?? []).length} total
                  </span>
                </p>
              ) : envQuery.data?.liveError ? (
                <p className="rounded-lg border border-status-warn/30 bg-status-warn/10 px-2.5 py-1.5 text-xs text-foreground">
                  Could not read live vars from {providerLabel}: {envQuery.data.liveError}
                </p>
              ) : null}
            </div>

            {showPasteEnv ? (
              <div className="space-y-2 rounded-xl border border-sf-line bg-sf-inset/60 p-3">
                <textarea
                  rows={4}
                  value={pasteEnvText}
                  onChange={(e) => setPasteEnvText(e.target.value)}
                  placeholder={"DATABASE_URL=postgres://...\nSECRET_KEY=..."}
                  aria-label="Paste .env contents"
                  className="w-full resize-y rounded-lg border border-sf-line bg-sf-control p-2 font-mono text-xs text-foreground placeholder:text-muted-foreground/65 focus:border-accent focus:outline-none"
                />
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    onClick={() => setShowPasteEnv(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    disabled={bulkImporting || !pasteEnvText.trim()}
                    onClick={() =>
                      void importParsedEnvEntries(parseDotEnvBlock(pasteEnvText), ".env")
                    }
                  >
                    {bulkImporting ? "Importing…" : "Import variables"}
                  </Button>
                </div>
              </div>
            ) : null}

            {/* Expected env vars auto-detected from .env.example & repo code */}
            {expectedEnvHints.length > 0 ? (
              <div className="space-y-2 rounded-xl border border-sf-line bg-sf-inset/60 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-foreground">
                    Expected by repository
                  </p>
                  <span className="font-mono text-xs tabular-nums text-muted-foreground">
                    {expectedEnvHints.filter((k) => configuredEnvKeys.has(k)).length}/
                    {expectedEnvHints.length} set
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {expectedEnvHints.slice(0, 18).map((hintKey) => {
                    const isSet = configuredEnvKeys.has(hintKey);
                    return (
                      <button
                        key={hintKey}
                        type="button"
                        onClick={() => {
                          setEnvKey(hintKey);
                          setEnvSourceType("literal");
                          window.setTimeout(() => valueInputRef.current?.focus(), 0);
                        }}
                        className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border px-2 font-mono text-xs transition-colors ${
                          isSet
                            ? "border-status-ok/30 bg-status-ok/10 text-status-ok"
                            : "border-sf-line bg-sf-control text-foreground hover:border-sf-line-strong hover:bg-sf-hover"
                        }`}
                      >
                        {isSet ? (
                          <Check className="size-3" aria-hidden />
                        ) : (
                          <Plus className="size-3 text-muted-foreground" aria-hidden />
                        )}
                        <span>{hintKey}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <form
              autoComplete="off"
              onSubmit={onAddEnv}
              className="space-y-2.5 rounded-xl border border-sf-line bg-sf-inset/60 p-3"
            >
              <p className="text-xs font-medium text-foreground">
                Add variable or wire from another node
              </p>
              <Input
                size="sm"
                value={envKey}
                onChange={(e) => setEnvKey(e.target.value.toUpperCase())}
                placeholder="DATABASE_URL"
                className="font-mono text-xs"
              />
              <Select
                value={envSourceType}
                onValueChange={(v) => setEnvSourceType(v as "literal" | "service_output")}
              >
                <SelectTrigger size="sm">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="literal">Encrypted literal secret</SelectItem>
                  <SelectItem value="service_output">
                    Reference another canvas service
                  </SelectItem>
                </SelectContent>
              </Select>

              {envSourceType === "literal" ? (
                <Input
                  ref={valueInputRef}
                  size="sm"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  value={envValue}
                  onChange={(e) => setEnvValue(e.target.value)}
                  placeholder="Encrypted in AES-256-GCM vault"
                  className="sf-secret-input font-mono text-xs"
                />
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <Select value={refServiceId} onValueChange={setRefServiceId}>
                    <SelectTrigger size="sm">
                      <SelectValue placeholder="Source node" />
                    </SelectTrigger>
                    <SelectContent>
                      {otherNodes.map((n) => (
                        <SelectItem key={n.id} value={n.id}>
                          {n.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Select value={refOutputKey} onValueChange={setRefOutputKey}>
                    <SelectTrigger size="sm">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="DATABASE_URL">DATABASE_URL</SelectItem>
                      <SelectItem value="REDIS_URL">REDIS_URL</SelectItem>
                      <SelectItem value="PUBLIC_URL">PUBLIC_URL</SelectItem>
                      <SelectItem value="SUPABASE_URL">SUPABASE_URL</SelectItem>
                      <SelectItem value="SUPABASE_ANON_KEY">SUPABASE_ANON_KEY</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}

              {effectiveProvisionState !== "draft" && envSourceType === "literal" ? (
                <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={syncEnvToProvider}
                    onChange={(e) => setSyncEnvToProvider(e.target.checked)}
                    className="size-3.5 accent-accent"
                  />
                  Push changes directly to {providerLabel}
                </label>
              ) : null}

              <Button
                type="submit"
                variant="secondary"
                size="xs"
                disabled={!envKey.trim() || upsertEnvMutation.isPending}
                className="w-full"
              >
                <Plus className="size-3" aria-hidden />
                {upsertEnvMutation.isPending
                  ? "Saving…"
                  : effectiveProvisionState !== "draft" &&
                      envSourceType === "literal" &&
                      syncEnvToProvider
                    ? `Save & push to ${providerLabel}`
                    : "Save variable"}
              </Button>
            </form>

            <div className="divide-y divide-sf-line rounded-xl border border-sf-line bg-sf-inset/40">
              {envQuery.isLoading ? (
                <div className="space-y-2 p-3">
                  <div className="h-9 animate-pulse rounded-lg bg-sf-chip" />
                  <div className="h-9 animate-pulse rounded-lg bg-sf-chip" />
                </div>
              ) : (envQuery.data?.items ?? []).length === 0 ? (
                <p className="p-4 text-center text-xs text-muted-foreground">
                  No env vars found yet. Connected canvas edges also auto-wire
                  DATABASE_URL, REDIS_URL, and NEXT_PUBLIC_API_URL on deploy.
                </p>
              ) : (
                (envQuery.data?.items ?? []).map((ev) => {
                  const isEditing = editingKey === ev.key;
                  const isRevealed = revealedKeys.has(ev.key);
                  const canReveal =
                    ev.sourceType === "literal" &&
                    typeof ev.value === "string" &&
                    ev.value.length > 0;
                  const displayValue =
                    ev.sourceType === "service_output"
                      ? `← ${ev.preview}`
                      : isRevealed && typeof ev.value === "string"
                        ? ev.value
                        : !ev.isSecret && typeof ev.value === "string"
                          ? ev.value
                          : ev.preview ?? "••••••••";

                  const sourceTag =
                    ev.sourceType === "service_output"
                      ? "Wired"
                      : ev.source === "provider"
                        ? "Live"
                        : ev.source === "synced"
                          ? "Synced"
                          : "Staged";

                  return (
                    <div key={ev.id} className="px-3 py-2.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate font-mono font-medium text-foreground">
                              {ev.key}
                            </p>
                            <span
                              className={`shrink-0 rounded px-1.5 py-0.5 text-xs/none font-medium ${
                                sourceTag === "Live" || sourceTag === "Synced"
                                  ? "bg-status-ok/12 text-status-ok"
                                  : sourceTag === "Wired"
                                    ? "bg-accent-soft text-accent-ink"
                                    : "bg-sf-chip text-muted-foreground"
                              }`}
                            >
                              {sourceTag}
                            </span>
                          </div>
                          {!isEditing ? (
                            <p className="mt-1 truncate font-mono text-muted-foreground">
                              {displayValue}
                            </p>
                          ) : null}
                        </div>

                        {!isEditing ? (
                          <div className="flex shrink-0 items-center gap-0.5">
                            {canReveal ? (
                              <button
                                type="button"
                                aria-label={isRevealed ? `Hide ${ev.key}` : `Reveal ${ev.key}`}
                                onClick={() =>
                                  setRevealedKeys((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(ev.key)) next.delete(ev.key);
                                    else next.add(ev.key);
                                    return next;
                                  })
                                }
                                className="flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                              >
                                {isRevealed ? (
                                  <EyeOff className="size-3.5" aria-hidden />
                                ) : (
                                  <Eye className="size-3.5" aria-hidden />
                                )}
                              </button>
                            ) : null}
                            {canReveal ? (
                              <button
                                type="button"
                                aria-label={`Copy ${ev.key}`}
                                onClick={() => {
                                  if (typeof ev.value !== "string") return;
                                  void navigator.clipboard.writeText(ev.value).then(() => {
                                    setCopiedKey(ev.key);
                                    window.setTimeout(() => setCopiedKey(null), 1500);
                                  });
                                }}
                                className="flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                              >
                                {copiedKey === ev.key ? (
                                  <Check className="size-3.5 text-status-ok" aria-hidden />
                                ) : (
                                  <Copy className="size-3.5" aria-hidden />
                                )}
                              </button>
                            ) : null}
                            {ev.sourceType === "literal" && !ev.readOnly ? (
                              <button
                                type="button"
                                aria-label={`Edit ${ev.key}`}
                                onClick={() => {
                                  setEditingKey(ev.key);
                                  setEditingValue(ev.value ?? "");
                                  setEditingReveal(!ev.isSecret);
                                }}
                                className="flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-sf-hover hover:text-foreground"
                              >
                                <Pencil className="size-3.5" aria-hidden />
                              </button>
                            ) : null}
                            {!ev.readOnly ? (
                              <button
                                type="button"
                                aria-label={`Delete ${ev.key}`}
                                disabled={deleteEnvMutation.isPending}
                                onClick={() => deleteEnvMutation.mutate(ev.key)}
                                className="flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-sf-hover hover:text-status-alert"
                              >
                                <Trash2 className="size-3.5" aria-hidden />
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                      </div>

                      {isEditing ? (
                        <div className="mt-2 space-y-2">
                          <div className="relative flex items-center">
                            <Input
                              size="sm"
                              type="text"
                              autoComplete="off"
                              spellCheck={false}
                              autoCapitalize="off"
                              autoCorrect="off"
                              value={editingValue}
                              onChange={(e) => setEditingValue(e.target.value)}
                              placeholder="Enter new value"
                              className={`pr-8 font-mono text-xs ${
                                editingReveal ? "" : "sf-secret-input"
                              }`}
                            />
                            <button
                              type="button"
                              aria-label={editingReveal ? "Mask value" : "Show value"}
                              onClick={() => setEditingReveal((v) => !v)}
                              className="absolute right-2 flex size-6 cursor-pointer items-center justify-center rounded text-muted-foreground hover:text-foreground"
                            >
                              {editingReveal ? (
                                <EyeOff className="size-3.5" aria-hidden />
                              ) : (
                                <Eye className="size-3.5" aria-hidden />
                              )}
                            </button>
                          </div>
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              type="button"
                              variant="secondary"
                              size="xs"
                              onClick={() => {
                                setEditingKey(null);
                                setEditingValue("");
                              }}
                            >
                              Cancel
                            </Button>
                            <Button
                              type="button"
                              variant="accent"
                              size="xs"
                              disabled={upsertEnvMutation.isPending}
                              onClick={() =>
                                upsertEnvMutation.mutate({
                                  key: ev.key,
                                  value: editingValue,
                                  isSecret: ev.isSecret,
                                })
                              }
                            >
                              {upsertEnvMutation.isPending
                                ? "Saving…"
                                : syncEnvToProvider && effectiveProvisionState !== "draft"
                                  ? `Save & push`
                                  : "Save"}
                            </Button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        ) : tab === "logs" ? (
          <div className="flex h-full flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                <span
                  className={`size-2 rounded-full ${
                    streamState === "live"
                      ? "animate-pulse bg-status-ok"
                      : streamState === "connecting"
                        ? "animate-pulse bg-status-warn"
                        : streamState === "error"
                          ? "bg-status-alert"
                          : "bg-muted-foreground/50"
                  }`}
                />
                <span>
                  {streamState === "live"
                    ? "Streaming live"
                    : streamState === "connecting"
                      ? "Connecting stream…"
                      : streamState === "error"
                        ? "Reconnecting…"
                        : "Build & runtime logs"}
                </span>
              </span>
              <Button
                type="button"
                variant="secondary"
                size="xs"
                onClick={() => setStreamNonce((n) => n + 1)}
              >
                <RefreshCw
                  className={`size-3 ${streamState === "connecting" ? "animate-spin" : ""}`}
                  aria-hidden
                />
                Reconnect
              </Button>
            </div>

            {streamedLogs.length === 0 ? (
              <p className="rounded-xl border border-dashed border-sf-line p-4 text-center text-xs text-muted-foreground">
                {streamState === "connecting"
                  ? "Streaming build and runtime logs…"
                  : "No live runtime or build logs emitted for this service yet."}
              </p>
            ) : (
              <div
                ref={logViewportRef}
                onScroll={(e) => {
                  const el = e.currentTarget;
                  const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 36;
                  stickToBottomRef.current = nearBottom;
                }}
                className="min-h-60 flex-1 space-y-1.5 overflow-y-auto rounded-xl border border-sf-line bg-sf-inset p-3 font-mono text-xs"
              >
                {streamedLogs.map((log) => (
                  <p key={log.id} className="break-words text-foreground/90">
                    <span className="text-muted-foreground">
                      {log.timestamp.slice(11, 19)}{" "}
                    </span>
                    <span
                      className={
                        log.level === "error"
                          ? "text-status-alert"
                          : log.level === "warn"
                            ? "text-status-warn"
                            : ""
                      }
                    >
                      {log.message}
                    </span>
                  </p>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            <dl className="space-y-2 rounded-xl border border-sf-line bg-sf-inset/60 p-3">
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Provider</dt>
                <dd className="font-mono text-foreground">{node.provider}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Ownership</dt>
                <dd className="text-foreground">Your cloud account (zero lock-in)</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Region</dt>
                <dd className="font-mono text-foreground">{node.region ?? "auto"}</dd>
              </div>
              {node.attachedLabel ? (
                <div className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">Attached</dt>
                  <dd className="truncate font-mono text-foreground">
                    {node.attachedLabel}
                  </dd>
                </div>
              ) : null}
            </dl>

            {effectiveProvisionState === "draft" ? (
              <div className="rounded-xl border border-status-alert/25 bg-sf-inset/40 p-3">
                <Label className="text-accent-ink">Delete draft node</Label>
                <p className="mt-1 text-muted-foreground">
                  Removes this staged node from the canvas before provisioning.
                </p>
                <Button
                  variant="danger"
                  size="xs"
                  className="mt-3"
                  disabled={removeMutation.isPending}
                  onClick={() =>
                    onRequestDestroy ? onRequestDestroy(node) : removeMutation.mutate()
                  }
                >
                  <Trash2 className="size-3.5" aria-hidden />
                  Delete draft
                </Button>
              </div>
            ) : (
              <>
                <div className="rounded-xl border border-sf-line bg-sf-inset/40 p-3">
                  <Label className="text-foreground">Unlink from project</Label>
                  <p className="mt-1 text-muted-foreground">
                    Detaches this service from the Infra Board without stopping or deleting it
                    inside {providerLabel}.
                  </p>
                  <Button
                    variant="secondary"
                    size="xs"
                    className="mt-3"
                    disabled={removeMutation.isPending}
                    onClick={() => removeMutation.mutate()}
                  >
                    <Unlink className="size-3.5" aria-hidden />
                    {removeMutation.isPending ? "Unlinking…" : "Unlink from board"}
                  </Button>
                </div>

                {node.kind !== "repo" && canDestroyRemote && onRequestDestroy ? (
                  <div className="rounded-xl border border-status-alert/30 bg-status-alert/5 p-3">
                    <Label className="text-status-alert">
                      Delete from {providerLabel}
                    </Label>
                    <p className="mt-1 text-muted-foreground">
                      Permanently deletes this deployment and its cloud resources inside your{" "}
                      {providerLabel} account, and removes it from Stepfield.
                    </p>
                    <Button
                      variant="danger"
                      size="xs"
                      className="mt-3"
                      onClick={() => onRequestDestroy(node)}
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                      Delete deployment…
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
