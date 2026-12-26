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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@stepfield/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ExternalLink,
  Plus,
  RefreshCw,
  Trash2,
  Unlink,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  FrameworkMark,
  ServiceKindBadge,
  formatServiceKindLabel,
  resolveFrameworkIconKey,
} from "~/components/framework-marks";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { StatusPill, formatRelative } from "~/components/ui";
import { api } from "~/lib/api";
import { CONSOLE_CONFIG } from "~/lib/config";

export type DrawerTab = "deployments" | "logs" | "details";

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

export function ServiceInspectorDrawer({
  orgId,
  projectId,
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
  projectId: string;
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
  const logViewportRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);

  const providerLabel = PROVIDER_LABELS[node.provider] ?? node.provider;
  const [tab, setTab] = useState<DrawerTab>("deployments");

  const [streamedLogs, setStreamedLogs] = useState<LogEntry[]>([]);
  const [streamState, setStreamState] = useState<"idle" | "connecting" | "live" | "error">(
    "idle",
  );
  const [streamNonce, setStreamNonce] = useState(0);
  const [liveStatus, setLiveStatus] = useState<LiveStreamStatus | null>(null);

  useEffect(() => {
    setStreamedLogs([]);
    setLiveStatus(null);
    setStreamState("idle");
    stickToBottomRef.current = true;
  }, [node.id]);

  useEffect(() => {
    if (!initialTab || initialTabNonce <= 0) return;
    setTab(initialTab);
  }, [initialTab, initialTabNonce]);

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

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Service inspector sections"
        className="grid grid-cols-3 border-b border-sf-line px-2 pt-1"
      >
        {(
          [
            { id: "deployments" as const, label: "Deploys" },
            { id: "logs" as const, label: "Logs" },
            { id: "details" as const, label: "Details" },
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

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {tab === "deployments" ? (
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
          <div className="flex h-full flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                <span
                  className={`size-2 rounded-full ${
                    streamState === "live"
                      ? "animate-pulse bg-status-ok"
                      : streamState === "connecting"
                        ? "bg-status-warn"
                        : "bg-muted-foreground/50"
                  }`}
                />
                <span>
                  {streamState === "live"
                    ? "Streaming live"
                    : streamState === "connecting"
                      ? "Connecting stream…"
                      : "Stream paused"}
                </span>
              </span>

              <div className="flex items-center gap-1.5">
                {streamedLogs.length > 0 ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => setStreamedLogs([])}
                  >
                    <Trash2 className="size-3" aria-hidden />
                    Clear
                  </Button>
                ) : null}
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={() => setStreamNonce((n) => n + 1)}
                >
                  <RefreshCw className="size-3" aria-hidden />
                  Reconnect
                </Button>
              </div>
            </div>

            <div
              ref={logViewportRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                stickToBottomRef.current =
                  el.scrollHeight - el.scrollTop - el.clientHeight < 36;
              }}
              className="min-h-64 flex-1 overflow-y-auto rounded-xl border border-sf-line bg-sf-inset p-3 font-mono text-xs leading-relaxed"
            >
              {streamedLogs.length === 0 ? (
                <p className="py-6 text-center text-muted-foreground">
                  {streamState === "connecting"
                    ? `Connecting to ${providerLabel} log stream…`
                    : `No build or runtime logs returned by ${providerLabel} yet.`}
                </p>
              ) : (
                <div className="space-y-1">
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
