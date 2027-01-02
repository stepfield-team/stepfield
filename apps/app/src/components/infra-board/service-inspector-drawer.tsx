import type {
  BoardNode,
  Deployment,
  DetectedRepoAppItem,
  LogEntry,
  ProviderId,
} from "@stepfield/contracts";
import {
  Badge,
  Button,
  Input,
  SegmentedTabs,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
} from "@stepfield/ui";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Database,
  ExternalLink,
  GitBranch,
  Globe,
  HardDrive,
  Layers,
  Network,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Unlink,
  Workflow,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import Search from "reicon-react/icons/Search";
import {
  MiniGlowSparkline,
  QuotaRunwayBar,
  formatBps,
  formatBytes,
  formatMs,
} from "~/components/charts/telemetry-charts";
import {
  FrameworkMark,
  ServiceKindBadge,
  formatServiceKindLabel,
  resolveFrameworkIconKey,
} from "~/components/framework-marks";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { StatusPill, formatRelative } from "~/components/ui";
import { WorkspaceLink } from "~/components/workspace-link";
import { api } from "~/lib/api";
import { CONSOLE_CONFIG } from "~/lib/config";
import {
  formatLogMessagePreview,
  formatTimestampCompact,
  levelBadgeTone,
  prettyFormatLog,
  statusBadgeTone,
} from "~/lib/log-format";
import { buildProjectPath } from "~/lib/workspace-routes";

export type DrawerTab = "metrics" | "deployments" | "logs" | "details";

const PROVIDER_LABELS: Partial<Record<ProviderId, string>> = {
  github: "GitHub",
  vercel: "Vercel",
  render: "Render",
  railway: "Railway",
  fly: "Fly.io",
  netlify: "Netlify",
  coolify: "Coolify",
  neon: "Neon",
  supabase: "Supabase",
  upstash: "Upstash",
  cloudflare_dns: "Cloudflare DNS",
  sentry: "Sentry",
  better_stack: "Better Stack",
  posthog: "PostHog",
  google_analytics: "Google Analytics",
  resend: "Resend",
  inngest: "Inngest",
  trigger_dev: "Trigger.dev",
};

interface LiveStreamStatus {
  deploymentId: string | null;
  deploymentStatus: string | null;
  serviceStatus: string;
}

type LogLevelFilter = "all" | "info" | "warn" | "error";
type LogRangeFilter = "1h" | "6h" | "24h" | "7d";

const LOG_RANGE_OPTIONS: ReadonlyArray<{ id: LogRangeFilter; label: string }> = [
  { id: "1h", label: "1h" },
  { id: "6h", label: "6h" },
  { id: "24h", label: "24h" },
  { id: "7d", label: "7d" },
];

export function ServiceInspectorDrawer({
  orgId,
  orgSlug,
  projectId,
  projectSlug,
  node,
  isOpen = true,
  initialTab,
  initialTabNonce = 0,
  projectDeployments,
  detectedApps = [],
  mappingPending = false,
  onChangeMapping,
  onOpenMapServices,
  onClose,
  onNotice,
}: {
  orgId: string;
  orgSlug?: string;
  projectId: string;
  projectSlug?: string;
  node: BoardNode;
  isOpen?: boolean;
  initialTab?: DrawerTab;
  initialTabNonce?: number;
  projectDeployments: Deployment[];
  detectedApps?: DetectedRepoAppItem[];
  mappingPending?: boolean;
  onChangeMapping?: (node: BoardNode, appId: string | null) => void;
  onOpenMapServices?: () => void;
  onClose: () => void;
  onNotice: (notice: { kind: "ok" | "error"; text: string }) => void;
}) {
  const queryClient = useQueryClient();

  const providerLabel = PROVIDER_LABELS[node.provider] ?? node.provider;
  const [tab, setTab] = useState<DrawerTab>("metrics");

  const serviceMetricsQuery = useQuery({
    queryKey: ["service-metrics", orgId, node.id, "24h"],
    queryFn: () => api.getServiceMetrics(node.id, "24h", orgId),
    enabled: Boolean(isOpen && orgId && node.id && tab === "metrics"),
    staleTime: 30_000,
  });

  const [streamedLogs, setStreamedLogs] = useState<LogEntry[]>([]);
  const [streamState, setStreamState] = useState<"idle" | "connecting" | "live" | "error">(
    "idle",
  );
  const [streamPaused, setStreamPaused] = useState(false);
  const [streamNonce, setStreamNonce] = useState(0);
  const [liveStatus, setLiveStatus] = useState<LiveStreamStatus | null>(null);
  const [logSearch, setLogSearch] = useState("");
  const [debouncedLogSearch, setDebouncedLogSearch] = useState("");
  const [logLevel, setLogLevel] = useState<LogLevelFilter>("all");
  const [logRange, setLogRange] = useState<LogRangeFilter>("24h");
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [copiedLogId, setCopiedLogId] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedLogSearch(logSearch.trim());
    }, 220);
    return () => window.clearTimeout(timer);
  }, [logSearch]);

  useEffect(() => {
    setStreamedLogs([]);
    setLiveStatus(null);
    setStreamState("idle");
    setStreamPaused(false);
    setExpandedLogId(null);
    setLogSearch("");
    setDebouncedLogSearch("");
    setLogLevel("all");
  }, [node.id]);

  useEffect(() => {
    if (!initialTab || initialTabNonce <= 0) return;
    setTab(initialTab);
  }, [initialTab, initialTabNonce]);

  const logsHistoryQuery = useQuery({
    queryKey: [
      "service-drawer-logs",
      orgId,
      projectId,
      node.id,
      logRange,
      logLevel,
      debouncedLogSearch,
    ],
    queryFn: () =>
      api.listLogs(orgId, projectId, {
        serviceId: node.id,
        range: logRange,
        level: logLevel === "all" ? null : logLevel,
        search: debouncedLogSearch || null,
        pageSize: 100,
      }),
    enabled: Boolean(isOpen && orgId && node.id && tab === "logs"),
    placeholderData: keepPreviousData,
    staleTime: 10_000,
  });

  const isActiveBuild =
    node.latestDeploymentStatus === "building" ||
    node.latestDeploymentStatus === "queued";

  const isHostingProvider =
    node.provider === "railway" ||
    node.provider === "vercel" ||
    node.provider === "render" ||
    node.provider === "coolify";

  const shouldStreamLogs = Boolean(
    isOpen &&
      !streamPaused &&
      orgId &&
      projectId &&
      node.id &&
      (tab === "logs" ||
        isActiveBuild ||
        node.latestDeploymentStatus === "error" ||
        (tab === "deployments" && isHostingProvider)),
  );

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

  const serviceDeps = projectDeployments.filter((d) => d.serviceId === node.id);

  // Merge indexed/retained logs from `/logs` with live SSE stream updates (newest-first, deduped).
  const mergedLogs = useMemo(() => {
    const historyItems = logsHistoryQuery.data?.items ?? [];
    const byKey = new Map<string, LogEntry>();
    const seenFp = new Set<string>();

    const pushItem = (entry: LogEntry) => {
      const fp = `${entry.timestamp.slice(0, 19)}|${entry.message.slice(0, 160)}`;
      if (byKey.has(entry.id) || seenFp.has(fp)) return;
      byKey.set(entry.id, entry);
      seenFp.add(fp);
    };

    // Prefer ClickHouse / `/logs` records first for richer HTTP route/status metadata,
    // then layer newer live-streamed entries on top.
    for (const entry of historyItems) pushItem(entry);
    for (const entry of streamedLogs) pushItem(entry);

    const needle = debouncedLogSearch.toLowerCase();
    return Array.from(byKey.values())
      .filter((entry) => {
        if (logLevel !== "all" && entry.level !== logLevel) return false;
        if (needle) {
          const hay = [
            entry.message,
            entry.routePattern ?? "",
            entry.method ?? "",
            entry.statusCode != null ? String(entry.statusCode) : "",
          ]
            .join(" ")
            .toLowerCase();
          if (!hay.includes(needle)) return false;
        }
        return true;
      })
      .sort((a, b) => (a.timestamp < b.timestamp ? 1 : a.timestamp > b.timestamp ? -1 : 0))
      .slice(0, 150);
  }, [logsHistoryQuery.data?.items, streamedLogs, logLevel, debouncedLogSearch]);

  const logCounts = logsHistoryQuery.data?.countsByLevel ?? {
    all: mergedLogs.length,
    info: mergedLogs.filter((l) => l.level === "info").length,
    warn: mergedLogs.filter((l) => l.level === "warn").length,
    error: mergedLogs.filter((l) => l.level === "error").length,
  };

  const latestFailureLog = useMemo(() => {
    for (let i = streamedLogs.length - 1; i >= 0; i--) {
      if (streamedLogs[i]!.level === "error") return streamedLogs[i]!;
    }
    const hist = logsHistoryQuery.data?.items ?? [];
    for (let i = 0; i < hist.length; i++) {
      if (hist[i]!.level === "error") return hist[i]!;
    }
    return null;
  }, [streamedLogs, logsHistoryQuery.data?.items]);

  const hasLogFilters = Boolean(logSearch.trim() || logLevel !== "all" || logRange !== "24h");
  const fullLogsHref =
    orgSlug && projectSlug
      ? `${buildProjectPath(orgSlug, projectSlug, "logs")}?service=${encodeURIComponent(node.id)}`
      : null;

  async function copyLogEntry(entry: LogEntry) {
    await navigator.clipboard.writeText(prettyFormatLog(entry.message));
    setCopiedLogId(entry.id);
    window.setTimeout(() => setCopiedLogId(null), 1500);
  }

  const unlinkMutation = useMutation({
    mutationFn: () => api.removeBoardService(projectId, node.id, orgId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["project-board", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["project-detected-apps", orgId, projectId] });
      void queryClient.invalidateQueries({ queryKey: ["services", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["linkable-resources", orgId, projectId] });
      onNotice({
        kind: "ok",
        text: `Unlinked "${node.label}" from this project board (your cloud resource remains untouched).`,
      });
      onClose();
    },
    onError: (err) => {
      onNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not unlink service.",
      });
    },
  });

  const effectiveDepStatus = liveStatus?.deploymentStatus ?? node.latestDeploymentStatus;
  const effectiveSvcStatus = liveStatus?.serviceStatus ?? node.status;

  const pillProps = (() => {
    const code = node.statusCode ?? null;
    if (effectiveSvcStatus === "down") {
      const label =
        code === "quota_exceeded"
          ? "Quota limit"
          : code === "budget_exceeded"
            ? "Budget cap"
            : code === "paused" || code === "soft_blocked"
              ? "Paused"
              : code === "suspended"
                ? "Suspended"
                : code === "disabled"
                  ? "Disabled"
                  : code === "crashed"
                    ? "Crashed"
                    : code === "stopped"
                      ? "Stopped"
                      : code === "verification_failed"
                        ? "Unverified"
                        : effectiveDepStatus === "error"
                          ? "Failed"
                          : "Offline";
      return { status: "error", label };
    }
    if (effectiveDepStatus === "error") {
      return { status: "error", label: "Failed" };
    }
    if (effectiveDepStatus === "building" || effectiveDepStatus === "queued") {
      return { status: "building", label: "Building" };
    }
    if (effectiveSvcStatus === "degraded") {
      const label =
        code === "near_limit"
          ? "Near limit"
          : code === "paused"
            ? "Paused"
            : "Degraded";
      return { status: "degraded", label };
    }
    return { status: effectiveSvcStatus, label: undefined };
  })();

  const isFailedState = effectiveDepStatus === "error" || effectiveSvcStatus === "down";

  const isCompute =
    node.kind === "frontend" ||
    node.kind === "fullstack" ||
    node.kind === "api" ||
    node.kind === "worker";

  const currentMappedApp =
    detectedApps.find(
      (a) => a.mappedServiceId === node.id || (node.mappedAppId && a.id === node.mappedAppId),
    ) ?? null;

  return (
    <aside
      aria-label={`Inspect ${node.label}`}
      className="flex h-full w-full flex-col border-l border-sf-line bg-sf-panel sm:w-108"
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
            {node.accountLabel ? `${node.accountLabel}` : providerLabel} ·{" "}
            {formatServiceKindLabel(node.kind)}
          </p>
          {node.repoFullName ? (
            <p className="mt-1 flex items-center gap-1.5 truncate font-mono text-xs text-muted-foreground">
              <BrandMark id="github" className="size-3 shrink-0 text-foreground/75" />
              <span className="truncate">{node.repoFullName}</span>
              {node.rootDirectory && node.rootDirectory !== "." ? (
                <span className="shrink-0 text-foreground/80">/{node.rootDirectory}</span>
              ) : null}
            </p>
          ) : null}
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

      {/* Status & live link bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sf-line bg-sf-inset/50 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <StatusPill status={pillProps.status} label={pillProps.label} />
          <Badge variant="neutral" size="sm">
            Read-only
          </Badge>
        </div>

        <div className="flex items-center gap-2">
          {onOpenMapServices ? (
            <Button
              variant="secondary"
              size="xs"
              className="sm:hidden"
              onClick={onOpenMapServices}
            >
              <Plus className="size-3" aria-hidden />
              Map
            </Button>
          ) : null}
          {node.url ? (
            <a
              href={node.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              Open live
              <ExternalLink className="size-3" aria-hidden />
            </a>
          ) : null}
        </div>
      </div>

      {/* Live Service Health / Quota Alert Banner */}
      {node.statusReason && (effectiveSvcStatus === "down" || effectiveSvcStatus === "degraded") ? (
        <div
          className={`flex items-start gap-2 border-b px-4 py-2.5 text-xs/relaxed ${
            effectiveSvcStatus === "down"
              ? "border-status-alert/25 bg-status-alert/10 text-status-alert"
              : "border-status-warn/25 bg-status-warn/10 text-status-warn"
          }`}
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <p className="min-w-0 font-medium">{node.statusReason}</p>
        </div>
      ) : null}

      {/* Tabs — full end-to-end width */}
      <div className="border-b border-sf-line px-4 py-2.5">
        <SegmentedTabs
          ariaLabel="Service inspector sections"
          size="xs"
          fullWidth
          value={tab}
          onValueChange={setTab}
          items={[
            { id: "metrics", label: "Metrics" },
            { id: "deployments", label: "Deploys" },
            { id: "logs", label: "Logs" },
            { id: "details", label: "Details" },
          ]}
        />
      </div>

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {tab === "metrics" ? (
          <div className="space-y-3.5">
            {serviceMetricsQuery.isLoading ? (
              <div className="space-y-2.5">
                <div className="flex h-20 flex-col justify-between rounded-xl border border-sf-line bg-sf-inset/40 p-3.5">
                  <div className="flex items-center justify-between">
                    <Skeleton className="h-3 w-24 rounded-full" />
                    <Skeleton className="h-4 w-12 rounded-md" delayMs={40} />
                  </div>
                  <Skeleton className="h-5 w-20 rounded-md" delayMs={75} />
                </div>
                <div className="flex h-24 flex-col justify-between rounded-xl border border-sf-line bg-sf-inset/40 p-3.5">
                  <Skeleton className="h-3 w-28 rounded-full" delayMs={90} />
                  <Skeleton className="h-10 w-full rounded-lg" delayMs={135} />
                </div>
              </div>
            ) : serviceMetricsQuery.data ? (
              (() => {
                const detail = serviceMetricsQuery.data;
                const latest = detail.latest;
                const domain = detail.domainSummary;
                const CategoryIcon = (() => {
                  switch (domain?.category) {
                    case "dns":
                    case "frontend":
                      return Globe;
                    case "repo":
                      return GitBranch;
                    case "database":
                      return Database;
                    case "cache":
                      return HardDrive;
                    case "jobs":
                      return Workflow;
                    case "observability":
                      return Activity;
                    case "api":
                      return Layers;
                    default:
                      return Cpu;
                  }
                })();
                const tileToneClass = (tone?: "default" | "ok" | "warn" | "alert") =>
                  tone === "ok"
                    ? "text-status-ok"
                    : tone === "warn"
                      ? "text-status-warn"
                      : tone === "alert"
                        ? "text-status-alert"
                        : "text-foreground";
                const sparkColor = (tone?: "default" | "ok" | "warn" | "alert", idx = 0) =>
                  tone === "ok"
                    ? "var(--status-ok)"
                    : tone === "warn"
                      ? "var(--status-warn)"
                      : tone === "alert"
                        ? "var(--status-alert)"
                        : idx % 2 === 1
                          ? "var(--status-ok)"
                          : "var(--accent)";

                return (
                  <>
                    {detail.spikes.length > 0 ? (
                      <div className="space-y-2">
                        {detail.spikes.map((sp) => (
                          <div
                            key={sp.id}
                            className="rounded-xl border border-status-alert/35 bg-status-alert/8 p-3 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-status-alert">{sp.title}</span>
                              <span className="font-mono font-medium text-status-alert">
                                {sp.metricBadge}
                              </span>
                            </div>
                            <p className="mt-1 text-xs/relaxed text-muted-foreground">
                              {sp.summary}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {domain ? (
                      <>
                        <div className="flex items-center justify-between gap-2 px-0.5 text-xs">
                          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                            <CategoryIcon className="size-3.5 text-muted-foreground" aria-hidden />
                            {domain.headline}
                          </span>
                          <span className="font-mono tabular-nums text-muted-foreground">
                            {detail.range}
                          </span>
                        </div>

                        {domain.tiles.length > 0 ? (
                          <div className="grid grid-cols-2 gap-2.5">
                            {domain.tiles.map((tile, idx) => (
                              <div
                                key={tile.id}
                                className="flex flex-col justify-between rounded-xl border border-sf-line bg-sf-inset/50 p-2.5"
                              >
                                <div className="flex items-baseline justify-between gap-2 text-xs">
                                  <span className="truncate text-muted-foreground">
                                    {tile.label}
                                  </span>
                                  <span
                                    className={`shrink-0 font-mono font-semibold tabular-nums ${tileToneClass(tile.tone)}`}
                                  >
                                    {tile.value}
                                  </span>
                                </div>
                                {tile.sublabel ? (
                                  <p className="mt-1 truncate text-xs text-muted-foreground/85">
                                    {tile.sublabel}
                                  </p>
                                ) : null}
                                {tile.sparkline && tile.sparkline.length >= 2 ? (
                                  <div className="mt-2">
                                    <MiniGlowSparkline
                                      values={tile.sparkline}
                                      color={sparkColor(tile.tone, idx)}
                                      label={`${tile.label} trend`}
                                    />
                                  </div>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        ) : null}

                        {domain.quotas.length > 0 ? (
                          <div className="space-y-2.5 rounded-xl border border-sf-line bg-sf-inset/50 p-3">
                            {domain.quotas.map((q) => (
                              <QuotaRunwayBar
                                key={q.label}
                                label={q.label}
                                usedLabel={q.usedLabel}
                                limitLabel={q.limitLabel}
                                pct={q.pct}
                              />
                            ))}
                          </div>
                        ) : null}

                        {domain.highlights.length > 0 ? (
                          <div className="rounded-xl border border-sf-line bg-sf-inset/50 p-3">
                            <dl className="divide-y divide-sf-line text-xs">
                              {domain.highlights.map((hl) => (
                                <div
                                  key={hl.label}
                                  className="flex items-center justify-between gap-3 py-1.5 first:pt-0 last:pb-0"
                                >
                                  <dt className="shrink-0 text-muted-foreground">{hl.label}</dt>
                                  <dd
                                    title={hl.value}
                                    className={`min-w-0 truncate text-right text-foreground ${hl.mono ? "font-mono" : "font-medium"}`}
                                  >
                                    {hl.value}
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          </div>
                        ) : null}

                        {domain.emptyHint ? (
                          <p className="rounded-xl border border-dashed border-sf-line bg-sf-inset/35 px-3 py-2.5 text-xs/relaxed text-muted-foreground">
                            {domain.emptyHint}
                          </p>
                        ) : null}
                      </>
                    ) : (
                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="rounded-xl border border-sf-line bg-sf-inset/50 p-2.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="inline-flex items-center gap-1 text-muted-foreground">
                              <Cpu className="size-3" aria-hidden />
                              CPU
                            </span>
                            <span className="font-mono font-medium tabular-nums text-foreground">
                              {latest.cpuPct !== null ? `${latest.cpuPct}%` : "—"}
                            </span>
                          </div>
                          <div className="mt-2">
                            <MiniGlowSparkline
                              values={latest.cpuSparkline}
                              color="var(--accent)"
                              label="Service CPU trend"
                            />
                          </div>
                        </div>

                        <div className="rounded-xl border border-sf-line bg-sf-inset/50 p-2.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="inline-flex items-center gap-1 text-muted-foreground">
                              <HardDrive className="size-3" aria-hidden />
                              RAM
                            </span>
                            <span className="font-mono font-medium tabular-nums text-foreground">
                              {latest.memoryPct !== null
                                ? `${latest.memoryPct}%`
                                : latest.memoryBytes !== null
                                  ? formatBytes(latest.memoryBytes)
                                  : "—"}
                            </span>
                          </div>
                          <div className="mt-2">
                            <MiniGlowSparkline
                              values={latest.memorySparkline}
                              color="var(--status-ok)"
                              label="Service memory trend"
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {detail.endpoints.length > 0 ? (
                      <div className="rounded-xl border border-sf-line bg-sf-inset/50 p-3">
                        <p className="text-xs font-medium text-foreground">
                          Top routes (last 24h)
                        </p>
                        <ul className="mt-2 divide-y divide-sf-line text-xs">
                          {detail.endpoints.slice(0, 5).map((ep) => (
                            <li
                              key={`${ep.method}:${ep.routePattern}`}
                              className="flex items-center justify-between gap-2 py-1.5"
                            >
                              <span className="truncate font-mono text-foreground">
                                {ep.method} {ep.routePattern}
                              </span>
                              <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                                {formatMs(ep.p95Ms)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    <div className="flex items-center justify-between rounded-lg border border-sf-line/70 bg-sf-inset/35 px-3 py-2 font-mono text-xs tabular-nums text-muted-foreground">
                      {latest.networkTxBps !== null &&
                      (!domain || domain.category === "api" || domain.category === "compute") ? (
                        <span className="inline-flex items-center gap-1">
                          <Network className="size-3" aria-hidden />
                          TX {formatBps(latest.networkTxBps)}
                        </span>
                      ) : (
                        <span>
                          {detail.telemetryEngine.metricsOnline ? "Telemetry active" : "Synced"}
                        </span>
                      )}
                      <span>
                        {detail.telemetryEngine.metricRetentionDays}d ·{" "}
                        {detail.telemetryEngine.pollIntervalMinutes}m
                      </span>
                    </div>
                  </>
                );
              })()
            ) : (
              <p className="rounded-xl border border-dashed border-sf-line p-4 text-center text-xs text-muted-foreground">
                No telemetry samples stored for this service yet. Trigger a sync to refresh metrics.
              </p>
            )}
          </div>
        ) : tab === "deployments" ? (
          <div className="space-y-3">
            {isFailedState && latestFailureLog ? (
              <div className="rounded-xl border border-status-alert/35 bg-accent-soft p-3 text-xs/relaxed text-accent-ink">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium">Latest deployment failed</p>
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
                No deployments synced for this resource yet. Push a release to your provider
                or trigger a sync to refresh.
              </p>
            ) : (
              <ul className="space-y-2">
                {serviceDeps.slice(0, 15).map((dep, idx) => {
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
                        <span className="font-mono text-muted-foreground">
                          {dep.commitSha?.slice(0, 7) ?? dep.externalDeploymentId.slice(0, 10)}
                        </span>
                        {dep.url ? (
                          <a
                            href={dep.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-muted-foreground hover:text-foreground"
                          >
                            Visit
                            <ExternalLink className="size-3" aria-hidden />
                          </a>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : tab === "logs" ? (
          <div className="flex h-full min-h-0 flex-col gap-2.5">
            {/* Live status bar & quick actions */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span
                  className={`size-2 shrink-0 rounded-full ${
                    streamPaused
                      ? "bg-muted-foreground/45"
                      : streamState === "live"
                        ? "bg-status-ok"
                        : streamState === "connecting"
                          ? "bg-status-warn"
                          : "bg-muted-foreground/50"
                  }`}
                />
                <span>
                  {streamPaused
                    ? "Paused"
                    : streamState === "live"
                      ? "Streaming live"
                      : streamState === "connecting"
                        ? "Connecting…"
                        : logsHistoryQuery.data?.source === "clickhouse"
                          ? "Indexed logs"
                          : "Ready"}
                </span>
                {mergedLogs.length > 0 ? (
                  <span className="font-mono tabular-nums text-muted-foreground/80">
                    · {mergedLogs.length}
                  </span>
                ) : null}
              </div>

              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => setStreamPaused((p) => !p)}
                  aria-label={streamPaused ? "Resume live stream" : "Pause live stream"}
                >
                  {streamPaused ? (
                    <Play className="size-3" aria-hidden />
                  ) : (
                    <Pause className="size-3" aria-hidden />
                  )}
                  <span>{streamPaused ? "Resume" : "Pause"}</span>
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    void logsHistoryQuery.refetch();
                    if (streamPaused) setStreamPaused(false);
                    setStreamNonce((n) => n + 1);
                  }}
                  aria-label="Refresh logs"
                >
                  <RefreshCw
                    className={`size-3 ${logsHistoryQuery.isFetching ? "animate-spin" : ""}`}
                    aria-hidden
                  />
                </Button>
                {fullLogsHref ? (
                  <Button asChild variant="secondary" size="xs">
                    <WorkspaceLink href={fullLogsHref}>
                      <span>Full logs</span>
                      <ArrowUpRight className="size-3" aria-hidden />
                    </WorkspaceLink>
                  </Button>
                ) : null}
              </div>
            </div>

            {/* Search + Range + Level Filter */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <div className="relative min-w-0 flex-1">
                  <Search
                    size={13}
                    weight="Outline"
                    className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
                    aria-hidden
                  />
                  <Input
                    type="search"
                    size="sm"
                    value={logSearch}
                    onChange={(e) => setLogSearch(e.target.value)}
                    placeholder="Search logs, routes, errors…"
                    className="pl-7"
                    aria-label="Search service logs"
                  />
                </div>
                <Select
                  value={logRange}
                  onValueChange={(v) => setLogRange(v as LogRangeFilter)}
                >
                  <SelectTrigger size="sm" className="w-20 shrink-0" aria-label="Log time range">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LOG_RANGE_OPTIONS.map((opt) => (
                      <SelectItem key={opt.id} value={opt.id}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <SegmentedTabs
                ariaLabel="Filter logs by severity"
                size="xs"
                fullWidth
                value={logLevel}
                onValueChange={setLogLevel}
                items={[
                  { id: "all", label: "All", count: logCounts.all },
                  { id: "info", label: "Info", count: logCounts.info },
                  { id: "warn", label: "Warn", count: logCounts.warn },
                  { id: "error", label: "Error", count: logCounts.error },
                ]}
              />
            </div>

            {/* Log Entries Stream */}
            <div className="min-h-64 flex-1 overflow-y-auto rounded-xl border border-sf-line bg-sf-inset">
              {logsHistoryQuery.isLoading && mergedLogs.length === 0 ? (
                <div className="divide-y divide-sf-line p-2">
                  {[0, 1, 2, 3, 4].map((i) => (
                    <div key={i} className="space-y-1.5 px-2 py-2.5">
                      <div className="flex items-center gap-2">
                        <Skeleton className="h-3 w-14 rounded" delayMs={i * 45} />
                        <Skeleton className="h-4 w-10 rounded" delayMs={i * 45 + 20} />
                        <Skeleton className="h-3 w-24 rounded" delayMs={i * 45 + 35} />
                      </div>
                      <Skeleton className="h-3 w-full rounded" delayMs={i * 45 + 50} />
                    </div>
                  ))}
                </div>
              ) : mergedLogs.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
                  <p className="text-[13px] font-medium text-foreground">
                    {hasLogFilters
                      ? "No matching logs"
                      : streamState === "connecting"
                        ? `Fetching ${providerLabel} logs…`
                        : "No logs collected yet"}
                  </p>
                  <p className="mt-1 max-w-[32ch] text-xs text-muted-foreground">
                    {hasLogFilters
                      ? "Try widening the time window or clearing your search and level filters."
                      : `No runtime or build logs have been indexed for ${node.label} in the last ${logRange}.`}
                  </p>
                  {hasLogFilters ? (
                    <Button
                      variant="secondary"
                      size="xs"
                      className="mt-3"
                      onClick={() => {
                        setLogSearch("");
                        setDebouncedLogSearch("");
                        setLogLevel("all");
                        setLogRange("24h");
                      }}
                    >
                      <RotateCcw className="size-3" aria-hidden />
                      Reset filters
                    </Button>
                  ) : null}
                </div>
              ) : (
                <ul className="divide-y divide-sf-line font-mono text-xs">
                  {mergedLogs.map((log) => {
                    const isExpanded = expandedLogId === log.id;
                    const { time, date } = formatTimestampCompact(log.timestamp);
                    const preview = formatLogMessagePreview(log.message);
                    const levelShort =
                      log.level === "error" ? "ERR" : log.level === "warn" ? "WRN" : "INF";

                    return (
                      <li key={log.id} className={isExpanded ? "bg-sf-panel/75" : ""}>
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() => setExpandedLogId(isExpanded ? null : log.id)}
                          className="flex w-full cursor-pointer flex-col gap-1.5 px-3 py-2.5 text-left transition-colors hover:bg-sf-hover/70 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <div className="flex min-w-0 items-center gap-1.5">
                              {isExpanded ? (
                                <ChevronDown
                                  className="size-3 shrink-0 text-muted-foreground"
                                  aria-hidden
                                />
                              ) : (
                                <ChevronRight
                                  className="size-3 shrink-0 text-muted-foreground"
                                  aria-hidden
                                />
                              )}
                              <span
                                title={log.timestamp}
                                className="shrink-0 tabular-nums text-muted-foreground"
                              >
                                {time}
                              </span>
                              <span
                                className={`shrink-0 rounded border px-1.5 py-0.5 font-sans text-xs/none font-medium ${levelBadgeTone(
                                  log.level,
                                )}`}
                              >
                                {levelShort}
                              </span>
                              {typeof log.statusCode === "number" ? (
                                <span
                                  className={`shrink-0 rounded border px-1.5 py-0.5 text-xs/none tabular-nums ${statusBadgeTone(
                                    log.statusCode,
                                  )}`}
                                >
                                  {log.statusCode}
                                </span>
                              ) : null}
                            </div>

                            {typeof log.durationMs === "number" ? (
                              <span className="shrink-0 tabular-nums text-muted-foreground">
                                {Math.round(log.durationMs)}ms
                              </span>
                            ) : date ? (
                              <span className="shrink-0 text-muted-foreground/75">{date}</span>
                            ) : null}
                          </div>

                          {log.routePattern ? (
                            <p className="truncate pl-4.5 text-xs text-accent-ink">
                              {log.method ? `${log.method} ` : ""}
                              {log.routePattern}
                            </p>
                          ) : null}

                          <p
                            className={`pl-4.5 break-words text-xs/relaxed ${
                              isExpanded ? "" : "line-clamp-2"
                            } ${
                              log.level === "error"
                                ? "text-status-alert"
                                : log.level === "warn"
                                  ? "text-status-warn"
                                  : "text-foreground/90"
                            }`}
                          >
                            {preview}
                          </p>
                        </button>

                        {isExpanded ? (
                          <div className="border-t border-sf-line bg-background/70 px-3 py-2.5 font-sans">
                            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                              <span className="truncate font-mono">
                                {date} · {time} UTC
                              </span>
                              <Button
                                variant="secondary"
                                size="xs"
                                onClick={() => void copyLogEntry(log)}
                              >
                                {copiedLogId === log.id ? (
                                  <Check className="size-3 text-status-ok" aria-hidden />
                                ) : (
                                  <Copy className="size-3" aria-hidden />
                                )}
                                <span>{copiedLogId === log.id ? "Copied" : "Copy"}</span>
                              </Button>
                            </div>
                            <pre className="max-h-56 overflow-auto rounded-lg border border-sf-line bg-sf-inset p-2.5 font-mono text-xs/relaxed whitespace-pre-wrap break-all text-foreground">
                              {prettyFormatLog(log.message)}
                            </pre>
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {isCompute && detectedApps.length > 0 && onChangeMapping ? (
              <div className="rounded-xl border border-sf-line bg-sf-inset/50 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-foreground">Project tree mapping</p>
                  {currentMappedApp ? (
                    <ServiceKindBadge kind={currentMappedApp.kind} />
                  ) : null}
                </div>
                <p className="mt-1 text-xs/relaxed text-muted-foreground">
                  Links this deployed service to its source directory for framework and fullstack
                  detection.
                </p>
                <div className="mt-2.5">
                  <Select
                    value={currentMappedApp?.id ?? "__none__"}
                    disabled={mappingPending}
                    onValueChange={(val) =>
                      onChangeMapping(node, val === "__none__" ? null : val)
                    }
                  >
                    <SelectTrigger size="xs" aria-label="Mapped project tree app">
                      <SelectValue placeholder="Select project tree app" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__none__">Not mapped to project tree</SelectItem>
                      {detectedApps.map((app) => (
                        <SelectItem
                          key={app.id}
                          value={app.id}
                          description={`${app.frameworkLabel} · ${formatServiceKindLabel(app.kind)}`}
                        >
                          {app.rootDirectory === "."
                            ? `${app.repoFullName} (root)`
                            : app.rootDirectory}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            ) : null}

            <dl className="divide-y divide-sf-line rounded-xl border border-sf-line bg-sf-inset/50 text-xs">
              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <dt className="text-muted-foreground">Provider</dt>
                <dd className="font-medium text-foreground">{providerLabel}</dd>
              </div>
              {node.repoFullName ? (
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <dt className="text-muted-foreground">Repository</dt>
                  <dd className="inline-flex min-w-0 items-center gap-1.5 truncate font-mono text-foreground">
                    <BrandMark id="github" className="size-3 shrink-0" />
                    <span className="truncate">{node.repoFullName}</span>
                  </dd>
                </div>
              ) : null}
              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <dt className="text-muted-foreground">Type</dt>
                <dd className="font-mono text-foreground">
                  {formatServiceKindLabel(node.kind)}
                </dd>
              </div>
              {node.frameworkLabel ? (
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <dt className="text-muted-foreground">Framework</dt>
                  <dd className="inline-flex items-center gap-1.5 font-medium text-foreground">
                    {resolveFrameworkIconKey(node.framework) ? (
                      <FrameworkMark framework={node.framework} className="size-3.5" />
                    ) : null}
                    <span>{node.frameworkLabel}</span>
                  </dd>
                </div>
              ) : null}
              {node.rootDirectory ? (
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <dt className="text-muted-foreground">Root directory</dt>
                  <dd className="truncate font-mono text-foreground">{node.rootDirectory}</dd>
                </div>
              ) : null}
              {node.region ? (
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <dt className="text-muted-foreground">Region</dt>
                  <dd className="font-mono text-foreground">{node.region}</dd>
                </div>
              ) : null}
              {node.accountLabel ? (
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <dt className="text-muted-foreground">Connected account</dt>
                  <dd className="truncate font-medium text-foreground">{node.accountLabel}</dd>
                </div>
              ) : null}
              {node.attachedLabel ? (
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <dt className="text-muted-foreground">Endpoint</dt>
                  <dd className="truncate font-mono text-foreground">{node.attachedLabel}</dd>
                </div>
              ) : null}
              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <dt className="text-muted-foreground">Access level</dt>
                <dd className="font-medium text-status-ok">Read-only telemetry</dd>
              </div>
            </dl>

            {node.kind !== "repo" ? (
              <div className="rounded-xl border border-sf-line bg-sf-inset/50 p-3.5">
                <p className="text-xs font-medium text-foreground">Unlink from project board</p>
                <p className="mt-1 text-xs/relaxed text-muted-foreground">
                  Removes this card from this project&apos;s Infra Board. Your live resource on{" "}
                  {providerLabel} is never modified or deleted.
                </p>
                <Button
                  variant="secondary"
                  size="xs"
                  className="mt-3"
                  disabled={unlinkMutation.isPending}
                  onClick={() => unlinkMutation.mutate()}
                >
                  <Unlink className="size-3" aria-hidden />
                  {unlinkMutation.isPending ? "Unlinking…" : "Unlink from board"}
                </Button>
              </div>
            ) : (
              <p className="rounded-xl border border-sf-line bg-sf-inset/50 p-3.5 text-xs/relaxed text-muted-foreground">
                GitHub repository nodes are managed from Project Settings.
              </p>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
