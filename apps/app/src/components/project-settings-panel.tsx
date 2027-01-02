import {
  DEFAULT_ALERT_THRESHOLDS,
  resolveAlertThresholds,
  type AlertRule,
  type AlertThresholds,
  type PollIntervalSeconds,
  type Project,
  type ProjectRepository,
  type Service,
} from "@stepfield/contracts";
import {
  Badge,
  Button,
  Card,
  Input,
  Label,
  SegmentedTabs,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  toast,
} from "@stepfield/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Bell,
  Check,
  Copy,
  GitBranch,
  KeyRound,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { formatRelative } from "~/components/ui";
import { api } from "~/lib/api";
import { CONSOLE_CONFIG } from "~/lib/config";

type SettingsSection = "general" | "telemetry" | "notifications" | "danger";
type CollectorTab = "agent" | "otlp" | "prometheus" | "drain";

const SECTION_TABS: Array<{ id: SettingsSection; label: string }> = [
  { id: "general", label: "General" },
  { id: "telemetry", label: "Telemetry" },
  { id: "notifications", label: "Notifications" },
  { id: "danger", label: "Danger zone" },
];

const POLL_OPTIONS: Array<{ value: PollIntervalSeconds; label: string; short: string }> = [
  { value: 30, label: "Every 30 seconds", short: "30s" },
  { value: 60, label: "Every 1 minute", short: "1m" },
  { value: 120, label: "Every 2 minutes", short: "2m" },
  { value: 300, label: "Every 5 minutes", short: "5m" },
  { value: 600, label: "Every 10 minutes", short: "10m" },
];

const BACKFILL_OPTIONS = [
  { value: 7, label: "7 days" },
  { value: 14, label: "14 days" },
  { value: 30, label: "30 days" },
];

const METRIC_PRESETS: Array<{
  value: string;
  label: string;
  defaultThreshold: number;
  defaultComparison?: AlertRule["comparison"];
}> = [
  { value: "sf_compute_cpu_pct", label: "Compute · Container CPU (%)", defaultThreshold: 80 },
  { value: "sf_compute_memory_pct", label: "Compute · Container memory (%)", defaultThreshold: 85 },
  { value: "sf_compute_disk_pct", label: "Compute · Disk utilization (%)", defaultThreshold: 85 },
  { value: "sf_http_5xx_pct", label: "HTTP · 5xx error rate (%)", defaultThreshold: 5 },
  { value: "sf_http_latency_p95_ms", label: "HTTP · Route p95 latency (ms)", defaultThreshold: 1500 },
  { value: "sf_db_connections_pct", label: "Database · Connection pool cap (%)", defaultThreshold: 80 },
  { value: "sf_db_cpu_pct", label: "Database · CPU utilization (%)", defaultThreshold: 80 },
  { value: "sf_db_memory_pct", label: "Database · Memory utilization (%)", defaultThreshold: 85 },
  { value: "sf_db_storage_bytes", label: "Database · Storage bytes", defaultThreshold: 8_589_934_592 },
  { value: "sf_db_cache_hit_pct", label: "Database · Buffer cache hit (%)", defaultThreshold: 88, defaultComparison: "below" },
  { value: "sf_db_deadlocks", label: "Database · Deadlocks count", defaultThreshold: 1 },
  { value: "sf_db_replication_lag_bytes", label: "Database · Replication lag bytes", defaultThreshold: 52_428_800 },
  { value: "sf_db_txid_exhaustion_pct", label: "Database · TXID wraparound (%)", defaultThreshold: 70 },
  { value: "sf_cache_memory_pct", label: "Cache · Memory cap (%)", defaultThreshold: 85 },
  { value: "sf_cache_hit_pct", label: "Cache · Hit ratio (%)", defaultThreshold: 60, defaultComparison: "below" },
  { value: "sf_cache_latency_p99_ms", label: "Cache · Tail p99 latency (ms)", defaultThreshold: 50 },
  { value: "sf_jobs_fail_rate_pct", label: "Jobs · Failure rate (%)", defaultThreshold: 10 },
  { value: "sf_jobs_queued", label: "Jobs · Queue backlog count", defaultThreshold: 100 },
  { value: "sf_synthetic_ttfb_ms", label: "Edge · Probe TTFB latency (ms)", defaultThreshold: 1500 },
  { value: "sf_synthetic_uptime_pct", label: "Edge · Probe availability (%)", defaultThreshold: 99, defaultComparison: "below" },
];

type ThresholdGroup = "compute" | "database" | "cache" | "http" | "jobs";

interface ThresholdFieldDef {
  key: keyof AlertThresholds;
  label: string;
  unit: string;
  min: number;
  max: number;
  step?: number;
  hint: string;
}

const THRESHOLD_GROUPS: Record<ThresholdGroup, readonly ThresholdFieldDef[]> = {
  compute: [
    { key: "cpuWarnPct", label: "CPU warning", unit: "%", min: 10, max: 99, hint: "Default 80%" },
    { key: "cpuCritPct", label: "CPU critical", unit: "%", min: 15, max: 100, hint: "Default 90%" },
    { key: "memoryWarnPct", label: "Memory warning", unit: "%", min: 10, max: 99, hint: "Default 85%" },
    { key: "memoryCritPct", label: "Memory critical (OOM)", unit: "%", min: 15, max: 100, hint: "Default 92%" },
    { key: "diskWarnPct", label: "Disk cap warning", unit: "%", min: 10, max: 99, hint: "Default 85%" },
    { key: "diskCritPct", label: "Disk cap critical", unit: "%", min: 15, max: 100, hint: "Default 92%" },
  ],
  database: [
    { key: "dbConnectionsWarnPct", label: "Pool cap warning", unit: "%", min: 10, max: 99, hint: "Default 80%" },
    { key: "dbConnectionsCritPct", label: "Pool cap critical", unit: "%", min: 15, max: 100, hint: "Default 90%" },
    { key: "dbStorageWarnPct", label: "Storage cap warning", unit: "%", min: 10, max: 99, hint: "Default 80%" },
    { key: "dbStorageCritPct", label: "Storage cap critical", unit: "%", min: 15, max: 100, hint: "Default 90%" },
    { key: "dbMemoryWarnPct", label: "DB memory warning", unit: "%", min: 10, max: 99, hint: "Default 85%" },
    { key: "dbCacheHitFloorPct", label: "Buffer cache floor", unit: "%", min: 10, max: 99, hint: "Default 88%" },
    { key: "dbReplicationLagWarnMb", label: "Replication lag", unit: "MB", min: 1, max: 10000, hint: "Default 50 MB" },
    { key: "dbTxidWarnPct", label: "TXID wraparound", unit: "%", min: 20, max: 95, hint: "Default 70%" },
  ],
  cache: [
    { key: "cacheMemoryWarnPct", label: "Memory cap warning", unit: "%", min: 10, max: 99, hint: "Default 85%" },
    { key: "cacheMemoryCritPct", label: "Memory cap critical", unit: "%", min: 15, max: 100, hint: "Default 92%" },
    { key: "cacheHitFloorPct", label: "Hit ratio floor", unit: "%", min: 5, max: 99, hint: "Default 60%" },
    { key: "cacheLatencyP99WarnMs", label: "p99 tail latency", unit: "ms", min: 5, max: 10000, hint: "Default 50ms" },
  ],
  http: [
    { key: "http5xxRateWarnPct", label: "5xx rate warning", unit: "%", min: 0.1, max: 100, step: 0.5, hint: "Default 5%" },
    { key: "http5xxRateCritPct", label: "5xx rate critical", unit: "%", min: 0.5, max: 100, step: 0.5, hint: "Default 15%" },
    { key: "httpLatencyP95WarnMs", label: "Route p95 warning", unit: "ms", min: 50, max: 60000, step: 50, hint: "Default 1500ms" },
    { key: "httpLatencyP95CritMs", label: "Route p95 critical", unit: "ms", min: 100, max: 120000, step: 50, hint: "Default 2500ms" },
    { key: "syntheticTtfbWarnMs", label: "Edge TTFB warning", unit: "ms", min: 100, max: 30000, step: 50, hint: "Default 1500ms" },
    { key: "sslExpiryWarnDays", label: "TLS expiry warning", unit: "days", min: 2, max: 90, hint: "Default 14d" },
    { key: "sslExpiryCritDays", label: "TLS expiry critical", unit: "days", min: 1, max: 30, hint: "Default 3d" },
  ],
  jobs: [
    { key: "jobsFailRateWarnPct", label: "Job fail rate warning", unit: "%", min: 1, max: 100, hint: "Default 10%" },
    { key: "jobsFailRateCritPct", label: "Job fail rate critical", unit: "%", min: 2, max: 100, hint: "Default 25%" },
    { key: "jobsQueuedWarnCount", label: "Queue backlog warning", unit: "jobs", min: 1, max: 100000, hint: "Default 100" },
  ],
};

const CHANNEL_LABELS: Record<AlertRule["channel"], string> = {
  email: "Email",
  slack: "Slack",
  discord: "Discord",
  pagerduty: "PagerDuty",
  webhook: "Webhook",
};

const CHANNEL_PLACEHOLDERS: Record<AlertRule["channel"], string> = {
  email: "oncall@company.com",
  slack: "https://hooks.slack.com/services/…",
  discord: "https://discord.com/api/webhooks/…",
  pagerduty: "32-character routing key",
  webhook: "https://alerts.company.com/stepfield",
};

const SCHEDULER_LABELS: Record<"inngest" | "worker" | "built_in_loop", string> = {
  inngest: "Inngest scheduler",
  worker: "Dedicated worker",
  built_in_loop: "Built-in 30s loop",
};

function formatIntervalShort(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  return `${Math.round(seconds / 60)}m`;
}

function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at <= 0) return email;
  const local = email.slice(0, at);
  return `${local.slice(0, Math.min(2, local.length))}***@${email.slice(at + 1)}`;
}

function ruleStateBadge(state: string): {
  label: string;
  variant: "ok" | "warn" | "alert" | "neutral";
} {
  if (state === "firing") return { label: "Firing", variant: "alert" };
  if (state === "resolved") return { label: "Resolved", variant: "ok" };
  if (state === "delivery_failed" || state === "recovery_failed") {
    return { label: "Delivery failed", variant: "warn" };
  }
  if (state === "pending") return { label: "Pending", variant: "warn" };
  return { label: "Ready", variant: "neutral" };
}

function CoverageMark({ enabled, label }: { enabled: boolean; label: string }) {
  if (enabled) {
    return (
      <span
        className="inline-flex items-center gap-1 text-xs text-status-ok"
        aria-label={`${label}: active`}
      >
        <Check className="size-3.5" aria-hidden />
        <span>On</span>
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1 text-xs text-muted-foreground/70"
      aria-label={`${label}: unavailable`}
    >
      <Minus className="size-3.5" aria-hidden />
      <span>—</span>
    </span>
  );
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("Copied to clipboard");
  } catch {
    toast.error("Select the snippet and copy it manually.");
  }
}

export function ProjectSettingsPanel({
  orgId,
  project,
  projectSlug,
  services,
  onOpenBoardAdd,
  onRequestDelete,
}: {
  orgId: string;
  project: Project;
  projectSlug: string;
  services: Service[];
  onOpenBoardAdd: () => void;
  onRequestDelete: () => void;
}) {
  const queryClient = useQueryClient();
  const [section, setSection] = useState<SettingsSection>("general");

  // General form state
  const [editName, setEditName] = useState(project.name);
  const [editEnv, setEditEnv] = useState(project.environment);
  const [editRepos, setEditRepos] = useState<ProjectRepository[]>([]);
  const [newRepoName, setNewRepoName] = useState("");
  const [newRepoBranch, setNewRepoBranch] = useState("main");
  const [editDesc, setEditDesc] = useState(project.description ?? "");

  // Telemetry & Notification preferences state
  const [pollInterval, setPollInterval] = useState<PollIntervalSeconds>(
    project.settings?.pollIntervalSeconds ?? 30,
  );
  const [backfillDays, setBackfillDays] = useState<number>(
    project.settings?.backfillDays ?? 14,
  );
  const [defaultEmail, setDefaultEmail] = useState(
    project.settings?.defaultNotificationEmail ?? "",
  );
  const [notifyDeployFailure, setNotifyDeployFailure] = useState(
    project.settings?.notifyOnDeployFailure !== false,
  );
  const [notifySpikes, setNotifySpikes] = useState(
    project.settings?.notifyOnSpikes !== false,
  );
  const [thresholdTab, setThresholdTab] = useState<ThresholdGroup>("compute");
  const [thresholds, setThresholds] = useState<AlertThresholds>(() =>
    resolveAlertThresholds(project.settings?.alertThresholds),
  );

  // Collector & Key state
  const [collectorTab, setCollectorTab] = useState<CollectorTab>("agent");
  const [keyServiceId, setKeyServiceId] = useState("");
  const [keyName, setKeyName] = useState("");
  const [createdKeyToken, setCreatedKeyToken] = useState<string | null>(null);

  // Alert Rule builder state
  const [ruleFormOpen, setRuleFormOpen] = useState(false);
  const [ruleName, setRuleName] = useState("");
  const [ruleServiceId, setRuleServiceId] = useState("");
  const [ruleMetric, setRuleMetric] = useState("sf_http_5xx_pct");
  const [ruleComparison, setRuleComparison] = useState<AlertRule["comparison"]>("above");
  const [ruleThreshold, setRuleThreshold] = useState("5");
  const [ruleMinutes, setRuleMinutes] = useState("5");
  const [ruleChannel, setRuleChannel] = useState<AlertRule["channel"]>("email");
  const [ruleDestination, setRuleDestination] = useState("");

  useEffect(() => {
    setEditName(project.name);
    setEditEnv(project.environment);
    const list =
      project.repositories && project.repositories.length > 0
        ? project.repositories
        : project.repoFullName
          ? [
              {
                repoFullName: project.repoFullName,
                defaultBranch: project.defaultBranch ?? "main",
              },
            ]
          : [];
    setEditRepos(list);
    setEditDesc(project.description ?? "");
    setPollInterval(project.settings?.pollIntervalSeconds ?? 30);
    setBackfillDays(project.settings?.backfillDays ?? 14);
    setDefaultEmail(project.settings?.defaultNotificationEmail ?? "");
    setNotifyDeployFailure(project.settings?.notifyOnDeployFailure !== false);
    setNotifySpikes(project.settings?.notifyOnSpikes !== false);
    setThresholds(resolveAlertThresholds(project.settings?.alertThresholds));
  }, [project]);

  const runtimeServices = useMemo(
    () => services.filter((s) => s.kind !== "repo"),
    [services],
  );

  useEffect(() => {
    if (!keyServiceId && runtimeServices[0]) setKeyServiceId(runtimeServices[0].id);
    if (!ruleServiceId && runtimeServices[0]) setRuleServiceId(runtimeServices[0].id);
  }, [runtimeServices, keyServiceId, ruleServiceId]);

  const settingsSummaryQuery = useQuery({
    queryKey: ["project-settings-summary", orgId, project.id],
    queryFn: () => api.getProjectSettingsSummary(project.id, orgId),
    enabled: Boolean(orgId && project.id),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });

  const monitorsQuery = useQuery({
    queryKey: ["monitors", orgId, project.id],
    queryFn: () => api.monitors(orgId, project.id),
    enabled: Boolean(orgId && project.id),
  });

  const summary = settingsSummaryQuery.data;
  const canManage = monitorsQuery.data?.canManage ?? false;
  const monitorItems = monitorsQuery.data?.items ?? [];
  const alertRules = monitorItems.filter((m) => m.kind === "rule");
  const ingestKeys = monitorItems.filter((m) => m.kind === "key");
  const serviceNameById = useMemo(
    () => new Map(runtimeServices.map((s) => [s.id, s.name])),
    [runtimeServices],
  );

  const updateProject = useMutation({
    mutationFn: (payload: Parameters<typeof api.updateProject>[1]) =>
      api.updateProject(project.id, payload, orgId),
    onSuccess: (_data, vars) => {
      toast.success(
        vars.settings ? "Project preferences saved" : "Project settings saved",
      );
      void queryClient.invalidateQueries({ queryKey: ["project", orgId, projectSlug] });
      void queryClient.invalidateQueries({ queryKey: ["projects", orgId] });
      void queryClient.invalidateQueries({
        queryKey: ["project-settings-summary", orgId, project.id],
      });
      void queryClient.invalidateQueries({ queryKey: ["project-board", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["project-detected-apps", orgId] });
    },
    onError: (err) => {
      toast.error("Could not save settings", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

  const syncNowMutation = useMutation({
    mutationFn: () => api.refreshAnalytics("14d", project.id, orgId),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({
        queryKey: ["project-settings-summary", orgId, project.id],
      });
      void queryClient.invalidateQueries({ queryKey: ["analytics", orgId, project.id] });
      if (res.sync.skipped) {
        toast.info(`${project.name} already up to date`, {
          description: "Telemetry was refreshed less than 10 seconds ago.",
        });
        return;
      }
      const metricsWritten = res.sync.metricsWritten ?? 0;
      const routeEventsWritten = res.sync.routeEventsWritten ?? 0;
      const logsWritten = res.sync.logsWritten ?? 0;
      const probesRecorded = res.sync.probesRecorded ?? 0;
      const parts: string[] = [];
      if (metricsWritten > 0) parts.push(`${metricsWritten} metrics`);
      if (routeEventsWritten > 0) {
        parts.push(`${routeEventsWritten} route events`);
      }
      if (logsWritten > 0) parts.push(`${logsWritten} logs`);
      if (probesRecorded > 0) parts.push(`${probesRecorded} probes`);
      toast.success(
        parts.length > 0 ? `${project.name} synced` : `${project.name} up to date`,
        {
          description:
            parts.length > 0
              ? parts.join(" · ")
              : res.sync.providerNotes?.[0]?.message ?? "No new samples since last poll.",
        },
      );
    },
    onError: (err) => {
      toast.error("Could not sync telemetry", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

  const createKeyMutation = useMutation({
    mutationFn: () =>
      api.createMonitor(orgId, project.id, {
        kind: "key",
        serviceId: keyServiceId,
        name: keyName.trim() || `${serviceNameById.get(keyServiceId) ?? "Service"} key`,
      }),
    onSuccess: (res) => {
      if (res.token) setCreatedKeyToken(res.token);
      setKeyName("");
      toast.success("Ingest key created", {
        description: "Copy it now. Stepfield only stores a hash.",
      });
      void queryClient.invalidateQueries({ queryKey: ["monitors", orgId, project.id] });
      void queryClient.invalidateQueries({
        queryKey: ["project-settings-summary", orgId, project.id],
      });
    },
    onError: (err) => {
      toast.error("Could not create ingest key", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

  const createRuleMutation = useMutation({
    mutationFn: () =>
      api.createMonitor(orgId, project.id, {
        kind: "rule",
        serviceId: ruleServiceId,
        name: ruleName.trim(),
        destination: ruleDestination.trim(),
        rule: {
          metric: ruleMetric,
          calculation: ruleMetric.includes("p95") ? "p95" : "avg",
          comparison: ruleComparison,
          threshold: Number(ruleThreshold),
          minutes: Math.max(1, Math.min(60, Math.round(Number(ruleMinutes) || 5))),
          channel: ruleChannel,
        },
      }),
    onSuccess: () => {
      setRuleFormOpen(false);
      setRuleName("");
      setRuleDestination("");
      toast.success("Alert rule created");
      void queryClient.invalidateQueries({ queryKey: ["monitors", orgId, project.id] });
      void queryClient.invalidateQueries({
        queryKey: ["project-settings-summary", orgId, project.id],
      });
    },
    onError: (err) => {
      toast.error("Could not create alert rule", {
        description: err instanceof Error ? err.message : "Check your threshold and destination.",
      });
    },
  });

  const deleteMonitorMutation = useMutation({
    mutationFn: (id: string) => api.removeMonitor(orgId, project.id, id),
    onSuccess: () => {
      toast.success("Removed");
      void queryClient.invalidateQueries({ queryKey: ["monitors", orgId, project.id] });
      void queryClient.invalidateQueries({
        queryKey: ["project-settings-summary", orgId, project.id],
      });
    },
    onError: (err) => {
      toast.error("Could not remove item", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    },
  });

  const ingestBase = `${CONSOLE_CONFIG.apiUrl}/api/v1/ingest`;
  const selectedKeyProvider =
    runtimeServices.find((s) => s.id === keyServiceId)?.provider ?? "generic";
  const drainProvider = ["coolify", "vercel", "render"].includes(selectedKeyProvider)
    ? selectedKeyProvider
    : selectedKeyProvider === "cloudflare_dns"
      ? "cloudflare"
      : "generic";

  const collectorSnippets: Record<CollectorTab, string> = {
    agent: `[{"container":"your-container","token":"${createdKeyToken ?? "<ingest-key>"}"}]`,
    otlp: `OTEL_EXPORTER_OTLP_ENDPOINT=${ingestBase}/otlp\nOTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf\nOTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20${createdKeyToken ?? "<ingest-key>"}`,
    prometheus: `remote_write:\n  - url: ${ingestBase}/prometheus\n    authorization:\n      credentials_file: /run/secrets/stepfield`,
    drain: `POST ${ingestBase}/logs/${drainProvider}\nAuthorization: Bearer ${createdKeyToken ?? "<ingest-key>"}\nContent-Type: application/x-ndjson`,
  };

  function handleSaveGeneral(e: FormEvent) {
    e.preventDefault();
    updateProject.mutate({
      name: editName.trim(),
      environment: editEnv as "production" | "staging" | "preview" | "development",
      repositories: editRepos,
      repoFullName: editRepos[0]?.repoFullName ?? null,
      defaultBranch: editRepos[0]?.defaultBranch ?? null,
      description: editDesc.trim() || null,
    });
  }

  function handleSaveTelemetry(e: FormEvent) {
    e.preventDefault();
    updateProject.mutate({
      settings: {
        pollIntervalSeconds: pollInterval,
        backfillDays,
      },
    });
  }

  function handleSaveNotifications(e: FormEvent) {
    e.preventDefault();
    const cleaned = defaultEmail.trim();
    if (cleaned && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
      toast.error("Enter a valid notification email address");
      return;
    }
    updateProject.mutate({
      settings: {
        defaultNotificationEmail: cleaned || null,
        notifyOnDeployFailure: notifyDeployFailure,
        notifyOnSpikes: notifySpikes,
      },
    });
  }

  const customizedThresholdCount = (
    Object.keys(DEFAULT_ALERT_THRESHOLDS) as Array<keyof AlertThresholds>
  ).filter((k) => thresholds[k] !== DEFAULT_ALERT_THRESHOLDS[k]).length;

  function handleSaveThresholds(e: FormEvent) {
    e.preventDefault();
    const resolved = resolveAlertThresholds(thresholds);
    setThresholds(resolved);
    updateProject.mutate({
      settings: {
        alertThresholds: resolved,
      },
    });
  }

  function handleResetThresholds() {
    const defaults = { ...DEFAULT_ALERT_THRESHOLDS };
    setThresholds(defaults);
    updateProject.mutate({
      settings: {
        alertThresholds: defaults,
      },
    });
  }

  function handleCreateRule(e: FormEvent) {
    e.preventDefault();
    if (!ruleServiceId) {
      toast.error("Select a service first");
      return;
    }
    if (!ruleName.trim() || !ruleDestination.trim()) {
      toast.error("Name and destination are required");
      return;
    }
    if (!Number.isFinite(Number(ruleThreshold))) {
      toast.error("Enter a numeric threshold");
      return;
    }
    createRuleMutation.mutate();
  }

  const maxMetricRetention = summary?.stores.metricRetentionDays ?? 30;
  const lastSyncStats = summary?.polling.lastSyncStats;
  const lastSyncDelta = lastSyncStats
    ? [
        lastSyncStats.logsWritten > 0 ? `${lastSyncStats.logsWritten} logs` : null,
        lastSyncStats.routeEventsWritten > 0
          ? `${lastSyncStats.routeEventsWritten} routes`
          : null,
        lastSyncStats.metricsWritten > 0 ? `${lastSyncStats.metricsWritten} metrics` : null,
      ]
        .filter(Boolean)
        .join(" · ") || "Up to date"
    : "Waiting for first poll";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sf-line pb-4">
        <div>
          <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
            Project Settings
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Polling cadence, telemetry sources, alert destinations, and repository tracking for{" "}
            {project.name}
          </p>
        </div>
        {section === "telemetry" ? (
          <Button
            variant="secondary"
            size="sm"
            disabled={syncNowMutation.isPending}
            onClick={() => syncNowMutation.mutate()}
          >
            <RefreshCw
              className={`size-3.5 ${syncNowMutation.isPending ? "animate-spin" : ""}`}
              aria-hidden
            />
            {syncNowMutation.isPending ? "Syncing…" : "Sync now"}
          </Button>
        ) : null}
      </div>

      {/* Mobile section navigation */}
      <div className="lg:hidden">
        <SegmentedTabs
          ariaLabel="Project settings sections"
          value={section}
          onValueChange={(next) => setSection(next as SettingsSection)}
          items={SECTION_TABS}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-[12.5rem_minmax(0,1fr)]">
        {/* Desktop left section nav */}
        <nav aria-label="Settings sections" className="hidden lg:block">
          <div className="sticky top-6 space-y-1">
            {SECTION_TABS.map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`flex w-full cursor-pointer items-center rounded-lg px-3 py-2 text-left text-[13px] transition-colors ${
                    active
                      ? "bg-sf-hover font-medium text-foreground"
                      : item.id === "danger"
                        ? "text-muted-foreground hover:bg-sf-hover/60 hover:text-status-alert"
                        : "text-muted-foreground hover:bg-sf-hover/60 hover:text-foreground"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </nav>

        {/* Active section content */}
        <div className="min-w-0 space-y-5">
          {section === "general" ? (
            <Card padding="default" className="border-sf-line bg-sf-panel">
              <form onSubmit={handleSaveGeneral} className="space-y-4">
                <div>
                  <h2 className="text-[15px] font-medium text-foreground">Project details</h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Identity, environment, and connected GitHub repositories tracked by this
                    board.
                  </p>
                </div>

                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_11rem]">
                  <div>
                    <Label htmlFor="edit-proj-name" className="mb-1.5">
                      Name
                    </Label>
                    <Input
                      id="edit-proj-name"
                      required
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="edit-proj-env" className="mb-1.5">
                      Environment
                    </Label>
                    <Select value={editEnv} onValueChange={setEditEnv}>
                      <SelectTrigger id="edit-proj-env" size="md">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="production">Production</SelectItem>
                        <SelectItem value="staging">Staging</SelectItem>
                        <SelectItem value="preview">Preview</SelectItem>
                        <SelectItem value="development">Development</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="edit-add-repo" className="mb-1">
                    Tracked GitHub repositories
                  </Label>
                  {editRepos.length > 0 ? (
                    <div className="divide-y divide-sf-line overflow-hidden rounded-lg border border-sf-line bg-sf-inset">
                      {editRepos.map((repo, idx) => (
                        <div
                          key={repo.repoFullName}
                          className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                        >
                          <span className="inline-flex min-w-0 items-center gap-2">
                            <GitBranch
                              className="size-3.5 shrink-0 text-muted-foreground"
                              aria-hidden
                            />
                            <span className="truncate font-mono text-foreground">
                              {repo.repoFullName}
                            </span>
                            <span className="shrink-0 font-mono text-muted-foreground">
                              · {repo.defaultBranch}
                            </span>
                            {idx === 0 && editRepos.length > 1 ? (
                              <Badge variant="neutral" size="sm">
                                Primary
                              </Badge>
                            ) : null}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setEditRepos((prev) =>
                                prev.filter((r) => r.repoFullName !== repo.repoFullName),
                              )
                            }
                            aria-label={`Remove ${repo.repoFullName}`}
                            className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sf-hover hover:text-foreground"
                          >
                            <X className="size-3.5" aria-hidden />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      No repositories attached yet. Add one below.
                    </p>
                  )}

                  <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_6.5rem_auto]">
                    <Input
                      id="edit-add-repo"
                      value={newRepoName}
                      onChange={(e) => setNewRepoName(e.target.value)}
                      placeholder="owner/repo"
                      className="font-mono text-xs"
                    />
                    <Input
                      aria-label="Branch"
                      value={newRepoBranch}
                      onChange={(e) => setNewRepoBranch(e.target.value)}
                      placeholder="main"
                      className="font-mono text-xs"
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      size="md"
                      onClick={() => {
                        const clean = newRepoName.trim();
                        if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(clean)) {
                          toast.error("Use owner/repo format");
                          return;
                        }
                        if (
                          editRepos.some(
                            (r) => r.repoFullName.toLowerCase() === clean.toLowerCase(),
                          )
                        ) {
                          setNewRepoName("");
                          return;
                        }
                        setEditRepos((prev) => [
                          ...prev,
                          {
                            repoFullName: clean,
                            defaultBranch: newRepoBranch.trim() || "main",
                          },
                        ]);
                        setNewRepoName("");
                        setNewRepoBranch("main");
                      }}
                    >
                      <Plus className="size-3.5" aria-hidden />
                      Add repo
                    </Button>
                  </div>
                </div>

                <div>
                  <Label htmlFor="edit-proj-desc" className="mb-1.5">
                    Description
                  </Label>
                  <Input
                    id="edit-proj-desc"
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
                    placeholder="Production web app, API, and backing services"
                  />
                </div>

                <div className="pt-1">
                  <Button type="submit" size="md" disabled={updateProject.isPending}>
                    {updateProject.isPending ? "Saving…" : "Save changes"}
                  </Button>
                </div>
              </form>
            </Card>
          ) : null}

          {section === "telemetry" ? (
            <>
              <Card padding="none" className="overflow-hidden border-sf-line bg-sf-panel">
                {settingsSummaryQuery.isLoading ? (
                  <div className="grid grid-cols-2 gap-4 p-5 lg:grid-cols-4">
                    <Skeleton className="h-12" />
                    <Skeleton className="h-12" />
                    <Skeleton className="h-12" />
                    <Skeleton className="h-12" />
                  </div>
                ) : (
                  <div className="grid grid-cols-2 divide-y divide-sf-line border-b border-sf-line lg:grid-cols-4 lg:divide-x lg:divide-y-0">
                    <div className="p-4">
                      <p className="text-xs text-muted-foreground">Polling cadence</p>
                      <p className="mt-1 flex items-center gap-1.5 text-[14px] font-medium text-foreground tabular-nums">
                        <span className="size-2 rounded-full bg-status-ok" aria-hidden />
                        Every{" "}
                        {formatIntervalShort(
                          summary?.polling.effectiveIntervalSeconds ?? pollInterval,
                        )}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {summary
                          ? SCHEDULER_LABELS[summary.polling.scheduler]
                          : "Background poller"}
                      </p>
                    </div>
                    <div className="p-4">
                      <p className="text-xs text-muted-foreground">Last poll</p>
                      <p className="mt-1 text-[14px] font-medium text-foreground tabular-nums">
                        {summary?.polling.lastSyncedAt
                          ? formatRelative(summary.polling.lastSyncedAt)
                          : "Not polled yet"}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {lastSyncDelta}
                      </p>
                    </div>
                    <div className="p-4">
                      <p className="text-xs text-muted-foreground">Retention</p>
                      <p className="mt-1 text-[14px] font-medium text-foreground tabular-nums">
                        {summary
                          ? `${summary.stores.metricRetentionDays}d metrics · ${summary.stores.logRetentionDays}d logs`
                          : "—"}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {summary?.stores.planName ?? "Active"} plan
                      </p>
                    </div>
                    <div className="p-4">
                      <p className="text-xs text-muted-foreground">Telemetry stores</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs font-medium text-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className={`size-2 rounded-full ${
                              summary?.stores.metricsOnline ? "bg-status-ok" : "bg-status-alert"
                            }`}
                            aria-hidden
                          />
                          Metrics
                        </span>
                        <span className="inline-flex items-center gap-1.5">
                          <span
                            className={`size-2 rounded-full ${
                              summary?.stores.logsOnline ? "bg-status-ok" : "bg-status-alert"
                            }`}
                            aria-hidden
                          />
                          Logs
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        VictoriaMetrics &amp; ClickHouse
                      </p>
                    </div>
                  </div>
                )}

                <form onSubmit={handleSaveTelemetry} className="space-y-4 p-5">
                  <div>
                    <h2 className="text-[15px] font-medium text-foreground">
                      Polling &amp; backfill schedule
                    </h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Controls how frequently Stepfield pulls logs, HTTP route metrics, provider
                      series, and edge probes for this project.
                    </p>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="proj-poll-interval" className="mb-1.5">
                        Polling frequency
                      </Label>
                      <Select
                        value={String(pollInterval)}
                        onValueChange={(v) =>
                          setPollInterval(Number(v) as PollIntervalSeconds)
                        }
                      >
                        <SelectTrigger id="proj-poll-interval" size="md">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {POLL_OPTIONS.map((opt) => (
                            <SelectItem key={opt.value} value={String(opt.value)}>
                              {opt.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="proj-backfill-days" className="mb-1.5">
                        Backfill history window
                      </Label>
                      <Select
                        value={String(backfillDays)}
                        onValueChange={(v) => setBackfillDays(Number(v))}
                      >
                        <SelectTrigger id="proj-backfill-days" size="md">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {BACKFILL_OPTIONS.map((opt) => (
                            <SelectItem
                              key={opt.value}
                              value={String(opt.value)}
                              disabled={opt.value > maxMetricRetention}
                            >
                              {opt.label}
                              {opt.value > maxMetricRetention ? " (upgrade plan)" : ""}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button type="submit" size="md" disabled={updateProject.isPending}>
                      {updateProject.isPending ? "Saving…" : "Save telemetry settings"}
                    </Button>
                    <p className="text-xs text-muted-foreground">
                      Open project charts refresh automatically at this cadence.
                    </p>
                  </div>
                </form>
              </Card>

              <Card padding="none" className="overflow-hidden border-sf-line bg-sf-panel">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sf-line px-5 py-4">
                  <div>
                    <h2 className="text-[15px] font-medium text-foreground">
                      Service telemetry coverage
                    </h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      What each mapped service reports automatically versus via host agent or OTLP.
                    </p>
                  </div>
                  <Button variant="secondary" size="sm" onClick={onOpenBoardAdd}>
                    <Plus className="size-3.5" aria-hidden />
                    Map services
                  </Button>
                </div>

                {settingsSummaryQuery.isLoading ? (
                  <div className="space-y-2 p-5">
                    <Skeleton className="h-9" />
                    <Skeleton className="h-9" />
                    <Skeleton className="h-9" />
                  </div>
                ) : (summary?.serviceCoverage.length ?? 0) === 0 ? (
                  <p className="px-5 py-8 text-center text-xs text-muted-foreground">
                    No runtime services mapped to this project yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[13px]">
                      <thead className="border-b border-sf-line bg-sf-inset/50 text-xs text-muted-foreground">
                        <tr>
                          <th className="px-5 py-2.5 font-medium">Service</th>
                          <th className="px-4 py-2.5 font-medium">Logs</th>
                          <th className="px-4 py-2.5 font-medium">Provider metrics</th>
                          <th className="px-4 py-2.5 font-medium">Edge probes</th>
                          <th className="px-5 py-2.5 font-medium">Agent / OTLP</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-sf-line">
                        {summary?.serviceCoverage.map((row) => (
                          <tr key={row.serviceId} className="hover:bg-sf-hover/50">
                            <td className="px-5 py-2.5">
                              <div className="flex items-center gap-2">
                                <BrandMark
                                  id={row.provider as BrandMarkId}
                                  className="size-3.5 shrink-0 text-foreground"
                                />
                                <span className="font-medium text-foreground">
                                  {row.serviceName}
                                </span>
                                <span className="text-xs text-muted-foreground">{row.kind}</span>
                              </div>
                            </td>
                            <td className="px-4 py-2.5">
                              <CoverageMark enabled={row.collectsLogs} label="Logs" />
                            </td>
                            <td className="px-4 py-2.5">
                              <CoverageMark
                                enabled={row.collectsProviderMetrics}
                                label="Provider metrics"
                              />
                            </td>
                            <td className="px-4 py-2.5">
                              <CoverageMark
                                enabled={row.collectsSyntheticProbes}
                                label="Edge probes"
                              />
                            </td>
                            <td className="px-5 py-2.5">
                              {row.hasIngestKey ? (
                                <Badge variant="ok" size="sm">
                                  Key active
                                </Badge>
                              ) : (
                                <span className="text-xs text-muted-foreground">Optional</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>

              <Card padding="default" className="space-y-4 border-sf-line bg-sf-panel">
                <div>
                  <h2 className="text-[15px] font-medium text-foreground">
                    Ingest keys &amp; collector setup
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Add container CPU, RAM, and distributed traces for Coolify or self-hosted
                    services using a revocable service-scoped key.
                  </p>
                </div>

                {createdKeyToken ? (
                  <div className="space-y-2 rounded-lg border border-status-ok/30 bg-sf-inset p-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-medium text-foreground">
                        Copy your new ingest key (shown once)
                      </p>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setCreatedKeyToken(null)}
                      >
                        Dismiss
                      </Button>
                    </div>
                    <div className="flex items-center gap-2">
                      <code className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">
                        {createdKeyToken}
                      </code>
                      <Button
                        size="icon-sm"
                        variant="secondary"
                        aria-label="Copy ingest key"
                        onClick={() => void copyText(createdKeyToken)}
                      >
                        <Copy className="size-3.5" aria-hidden />
                      </Button>
                    </div>
                  </div>
                ) : null}

                {canManage && runtimeServices.length > 0 ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (keyServiceId) createKeyMutation.mutate();
                    }}
                    className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
                  >
                    <Select value={keyServiceId} onValueChange={setKeyServiceId}>
                      <SelectTrigger aria-label="Target service" size="md">
                        <SelectValue placeholder="Select service" />
                      </SelectTrigger>
                      <SelectContent>
                        {runtimeServices.map((s) => (
                          <SelectItem key={s.id} value={s.id}>
                            {s.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Input
                      value={keyName}
                      onChange={(e) => setKeyName(e.target.value)}
                      placeholder="Key label (e.g. vm-main agent)"
                    />
                    <Button
                      type="submit"
                      variant="secondary"
                      size="md"
                      disabled={createKeyMutation.isPending || !keyServiceId}
                    >
                      <KeyRound className="size-3.5" aria-hidden />
                      Create key
                    </Button>
                  </form>
                ) : null}

                {ingestKeys.length > 0 ? (
                  <div className="divide-y divide-sf-line overflow-hidden rounded-lg border border-sf-line">
                    {ingestKeys.map((k) => (
                      <div
                        key={k.id}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-foreground">{k.name}</p>
                          <p className="text-muted-foreground">
                            {serviceNameById.get(k.serviceId) ?? "Service"} ·{" "}
                            {k.lastSeen ? `Last used ${formatRelative(k.lastSeen)}` : "Never used"}
                          </p>
                        </div>
                        {canManage ? (
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Revoke ${k.name}`}
                            disabled={deleteMonitorMutation.isPending}
                            onClick={() => deleteMonitorMutation.mutate(k.id)}
                          >
                            <Trash2 className="size-3.5" aria-hidden />
                          </Button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}

                <div className="space-y-2.5 pt-1">
                  <SegmentedTabs
                    ariaLabel="Collector setup method"
                    value={collectorTab}
                    onValueChange={(next) => setCollectorTab(next as CollectorTab)}
                    items={[
                      { id: "agent", label: "Docker agent" },
                      { id: "otlp", label: "OTLP" },
                      { id: "prometheus", label: "Prometheus" },
                      { id: "drain", label: "Log drain" },
                    ]}
                  />
                  <div className="flex items-start gap-2 rounded-lg border border-sf-line bg-sf-inset p-3">
                    <pre className="min-w-0 flex-1 font-mono text-xs/5 break-all whitespace-pre-wrap text-foreground">
                      {collectorSnippets[collectorTab]}
                    </pre>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Copy collector snippet"
                      onClick={() => void copyText(collectorSnippets[collectorTab])}
                    >
                      <Copy className="size-3.5" aria-hidden />
                    </Button>
                  </div>
                </div>
              </Card>
            </>
          ) : null}

          {section === "notifications" ? (
            <>
              <Card padding="none" className="overflow-hidden border-sf-line bg-sf-panel">
                <div className="grid grid-cols-1 divide-y divide-sf-line border-b border-sf-line sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                  <div className="p-4">
                    <p className="text-xs text-muted-foreground">Email delivery</p>
                    <p className="mt-1 flex items-center gap-1.5 text-[14px] font-medium text-foreground">
                      <span
                        className={`size-2 rounded-full ${
                          summary?.notifications.emailDeliveryConfigured
                            ? "bg-status-ok"
                            : "bg-status-warn"
                        }`}
                        aria-hidden
                      />
                      {summary?.notifications.emailDeliveryConfigured
                        ? "Ready"
                        : "Not configured"}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {summary?.notifications.defaultNotificationEmail
                        ? maskEmail(summary.notifications.defaultNotificationEmail)
                        : "No default email set"}
                    </p>
                  </div>
                  <div className="p-4">
                    <p className="text-xs text-muted-foreground">Active alert rules</p>
                    <p className="mt-1 text-[14px] font-medium text-foreground tabular-nums">
                      {alertRules.length}
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Evaluated every minute
                    </p>
                  </div>
                  <div className="p-4">
                    <p className="text-xs text-muted-foreground">Configured channels</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {(summary?.notifications.channelSummary.length ?? 0) > 0 ? (
                        summary?.notifications.channelSummary.map((ch) => (
                          <Badge key={ch.channel} variant="neutral" size="sm">
                            {CHANNEL_LABELS[ch.channel]} · {ch.count}
                          </Badge>
                        ))
                      ) : (
                        <span className="text-xs text-muted-foreground">None yet</span>
                      )}
                    </div>
                  </div>
                </div>

                <form onSubmit={handleSaveNotifications} className="space-y-4 p-5">
                  <div>
                    <h2 className="text-[15px] font-medium text-foreground">
                      Automatic incident &amp; spike emails
                    </h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Choose where Stepfield sends alerts when a deployment fails or a metric
                      spike opens automatically.
                    </p>
                  </div>

                  <div className="max-w-md">
                    <Label htmlFor="proj-default-email" className="mb-1.5">
                      Default notification email
                    </Label>
                    <Input
                      id="proj-default-email"
                      type="email"
                      value={defaultEmail}
                      onChange={(e) => setDefaultEmail(e.target.value)}
                      placeholder="alerts@company.com"
                    />
                  </div>

                  <div className="space-y-2.5">
                    <label className="flex cursor-pointer items-start gap-2.5 text-[13px]">
                      <input
                        type="checkbox"
                        checked={notifySpikes}
                        onChange={(e) => setNotifySpikes(e.target.checked)}
                        className="mt-0.5 size-4 rounded border-sf-line accent-accent"
                      />
                      <span>
                        <span className="block font-medium text-foreground">
                          Telemetry spikes
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          Latency regressions, 5xx bursts, and database/cache saturation events
                        </span>
                      </span>
                    </label>
                    <label className="flex cursor-pointer items-start gap-2.5 text-[13px]">
                      <input
                        type="checkbox"
                        checked={notifyDeployFailure}
                        onChange={(e) => setNotifyDeployFailure(e.target.checked)}
                        className="mt-0.5 size-4 rounded border-sf-line accent-accent"
                      />
                      <span>
                        <span className="block font-medium text-foreground">
                          Deployment failures
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          Production builds or releases that exit with an error status
                        </span>
                      </span>
                    </label>
                  </div>

                  <div className="pt-1">
                    <Button type="submit" size="md" disabled={updateProject.isPending}>
                      {updateProject.isPending ? "Saving…" : "Save notification preferences"}
                    </Button>
                  </div>
                </form>
              </Card>

              {/* Industry-Standard Automatic Alert Thresholds */}
              <Card padding="none" className="overflow-hidden border-sf-line bg-sf-panel">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sf-line px-5 py-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-[15px] font-medium text-foreground">
                        Alert thresholds
                      </h2>
                      <Badge variant={customizedThresholdCount > 0 ? "warn" : "neutral"} size="sm">
                        {customizedThresholdCount > 0
                          ? `${customizedThresholdCount} custom`
                          : "SRE defaults"}
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Automatic saturation, cap, latency, storage, job, and TLS thresholds applied
                      across this project&apos;s services.
                    </p>
                  </div>

                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={customizedThresholdCount === 0 || updateProject.isPending}
                    onClick={handleResetThresholds}
                  >
                    <RotateCcw className="size-3" aria-hidden />
                    Reset defaults
                  </Button>
                </div>

                <form onSubmit={handleSaveThresholds} className="space-y-4 p-5">
                  <SegmentedTabs
                    ariaLabel="Alert threshold category"
                    size="sm"
                    value={thresholdTab}
                    onValueChange={(next) => setThresholdTab(next as ThresholdGroup)}
                    items={[
                      { id: "compute", label: "Compute" },
                      { id: "database", label: "Database" },
                      { id: "cache", label: "Cache" },
                      { id: "http", label: "HTTP & Edge" },
                      { id: "jobs", label: "Jobs" },
                    ]}
                  />

                  <div className="grid gap-3 sm:grid-cols-2">
                    {THRESHOLD_GROUPS[thresholdTab].map((field) => (
                      <div
                        key={field.key}
                        className="rounded-lg border border-sf-line bg-sf-inset/40 p-3"
                      >
                        <div className="mb-1.5 flex items-baseline justify-between gap-2">
                          <Label htmlFor={`th-${field.key}`} className="text-xs font-medium">
                            {field.label}
                          </Label>
                          <span className="font-mono text-xs text-muted-foreground">
                            {field.hint}
                          </span>
                        </div>
                        <div className="relative flex items-center">
                          <Input
                            id={`th-${field.key}`}
                            size="sm"
                            type="number"
                            min={field.min}
                            max={field.max}
                            step={field.step ?? 1}
                            value={thresholds[field.key]}
                            onChange={(e) => {
                              const n = Number(e.target.value);
                              if (!Number.isFinite(n)) return;
                              setThresholds((prev) => ({ ...prev, [field.key]: n }));
                            }}
                            className="pr-12 font-mono tabular-nums"
                          />
                          <span className="pointer-events-none absolute right-2.5 font-mono text-xs text-muted-foreground">
                            {field.unit}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <p className="text-xs text-muted-foreground">
                      Incidents auto-open when thresholds are breached and auto-resolve on recovery.
                    </p>
                    <Button type="submit" size="md" disabled={updateProject.isPending}>
                      {updateProject.isPending ? "Saving…" : "Save thresholds"}
                    </Button>
                  </div>
                </form>
              </Card>

              <Card padding="none" className="overflow-hidden border-sf-line bg-sf-panel">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sf-line px-5 py-4">
                  <div>
                    <h2 className="text-[15px] font-medium text-foreground">
                      Metric alert rules &amp; destinations
                    </h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Route threshold or anomaly alerts to Email, Slack, Discord, PagerDuty, or a
                      signed HTTPS webhook.
                    </p>
                  </div>
                  {canManage && runtimeServices.length > 0 ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setRuleFormOpen((v) => !v)}
                    >
                      {ruleFormOpen ? (
                        <>
                          <X className="size-3.5" aria-hidden />
                          Cancel
                        </>
                      ) : (
                        <>
                          <Plus className="size-3.5" aria-hidden />
                          Add alert rule
                        </>
                      )}
                    </Button>
                  ) : null}
                </div>

                {ruleFormOpen ? (
                  <form
                    onSubmit={handleCreateRule}
                    className="space-y-3.5 border-b border-sf-line bg-sf-inset/40 p-5"
                  >
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <Label htmlFor="rule-name" className="mb-1.5">
                          Rule name
                        </Label>
                        <Input
                          id="rule-name"
                          required
                          value={ruleName}
                          onChange={(e) => setRuleName(e.target.value)}
                          placeholder="High API 5xx rate"
                        />
                      </div>
                      <div>
                        <Label htmlFor="rule-service" className="mb-1.5">
                          Service
                        </Label>
                        <Select value={ruleServiceId} onValueChange={setRuleServiceId}>
                          <SelectTrigger id="rule-service" size="md">
                            <SelectValue placeholder="Select service" />
                          </SelectTrigger>
                          <SelectContent>
                            {runtimeServices.map((s) => (
                              <SelectItem key={s.id} value={s.id}>
                                {s.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_8rem_6.5rem_6rem]">
                      <div>
                        <Label htmlFor="rule-metric" className="mb-1.5">
                          Metric
                        </Label>
                        <Select
                          value={ruleMetric}
                          onValueChange={(next) => {
                            setRuleMetric(next);
                            const preset = METRIC_PRESETS.find((p) => p.value === next);
                            if (preset) {
                              setRuleThreshold(String(preset.defaultThreshold));
                              setRuleComparison(preset.defaultComparison ?? "above");
                            }
                          }}
                        >
                          <SelectTrigger id="rule-metric" size="md">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {METRIC_PRESETS.map((m) => (
                              <SelectItem key={m.value} value={m.value}>
                                {m.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <Label htmlFor="rule-comp" className="mb-1.5">
                          Condition
                        </Label>
                        <Select
                          value={ruleComparison}
                          onValueChange={(v) => setRuleComparison(v as AlertRule["comparison"])}
                        >
                          <SelectTrigger id="rule-comp" size="md">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="above">Above</SelectItem>
                            <SelectItem value="below">Below</SelectItem>
                            <SelectItem value="anomaly">Anomaly</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <Label htmlFor="rule-threshold" className="mb-1.5">
                          Threshold
                        </Label>
                        <Input
                          id="rule-threshold"
                          type="number"
                          step="any"
                          required
                          value={ruleThreshold}
                          onChange={(e) => setRuleThreshold(e.target.value)}
                          className="tabular-nums"
                        />
                      </div>
                      <div>
                        <Label htmlFor="rule-minutes" className="mb-1.5">
                          Minutes
                        </Label>
                        <Input
                          id="rule-minutes"
                          type="number"
                          min={1}
                          max={60}
                          required
                          value={ruleMinutes}
                          onChange={(e) => setRuleMinutes(e.target.value)}
                          className="tabular-nums"
                        />
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
                      <div>
                        <Label htmlFor="rule-channel" className="mb-1.5">
                          Channel
                        </Label>
                        <Select
                          value={ruleChannel}
                          onValueChange={(v) => setRuleChannel(v as AlertRule["channel"])}
                        >
                          <SelectTrigger id="rule-channel" size="md">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {(Object.keys(CHANNEL_LABELS) as AlertRule["channel"][]).map((ch) => (
                              <SelectItem key={ch} value={ch}>
                                {CHANNEL_LABELS[ch]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <Label htmlFor="rule-destination" className="mb-1.5">
                          Destination
                        </Label>
                        <Input
                          id="rule-destination"
                          required
                          value={ruleDestination}
                          onChange={(e) => setRuleDestination(e.target.value)}
                          placeholder={CHANNEL_PLACEHOLDERS[ruleChannel]}
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <Button type="submit" size="md" disabled={createRuleMutation.isPending}>
                        <Bell className="size-3.5" aria-hidden />
                        {createRuleMutation.isPending ? "Creating…" : "Create rule"}
                      </Button>
                      <p className="text-xs text-muted-foreground">
                        Webhook URLs and routing keys are encrypted at rest and masked in lists.
                      </p>
                    </div>
                  </form>
                ) : null}

                {monitorsQuery.isLoading ? (
                  <div className="space-y-2 p-5">
                    <Skeleton className="h-12" />
                    <Skeleton className="h-12" />
                  </div>
                ) : alertRules.length === 0 ? (
                  <div className="px-5 py-8 text-center">
                    <p className="text-[13px] font-medium text-foreground">
                      No custom alert rules yet
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {canManage
                        ? "Add a rule above to notify Email, Slack, Discord, PagerDuty, or a webhook."
                        : "Workspace owners and admins can configure notification rules."}
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-sf-line">
                    {alertRules.map((item) => {
                      const st = ruleStateBadge(item.state);
                      const rule = item.rule;
                      return (
                        <div
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[13px] font-medium text-foreground">
                                {item.name}
                              </span>
                              <Badge variant={st.variant} size="sm">
                                {st.label}
                              </Badge>
                            </div>
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              {serviceNameById.get(item.serviceId) ?? "Service"}
                              {rule
                                ? ` · ${rule.metric} ${rule.comparison} ${rule.threshold} for ${rule.minutes}m`
                                : ""}
                            </p>
                          </div>
                          <div className="flex items-center gap-3">
                            <div className="text-right text-xs">
                              <p className="font-medium text-foreground">
                                {rule ? CHANNEL_LABELS[rule.channel] : "Alert"}
                              </p>
                              <p className="font-mono text-muted-foreground">
                                {item.destinationPreview ?? "Encrypted"}
                              </p>
                            </div>
                            {canManage ? (
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label={`Delete ${item.name}`}
                                disabled={deleteMonitorMutation.isPending}
                                onClick={() => deleteMonitorMutation.mutate(item.id)}
                              >
                                <Trash2 className="size-3.5" aria-hidden />
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            </>
          ) : null}

          {section === "danger" ? (
            <Card padding="default" className="max-w-xl border-status-alert/25 bg-sf-panel">
              <div className="flex items-center gap-2 text-accent-ink">
                <AlertTriangle className="size-4" aria-hidden />
                <h2 className="text-[15px] font-medium">Delete project</h2>
              </div>
              <p className="mt-2 text-xs/relaxed text-muted-foreground">
                Deleting <span className="font-medium text-foreground">{project.name}</span>{" "}
                removes its Infra Board, alert rules, and ingest keys and frees a plan slot.
                Services running inside your own cloud accounts stay online untouched.
              </p>
              <Button
                variant="danger"
                size="sm"
                className="mt-4"
                onClick={onRequestDelete}
              >
                <Trash2 className="size-3.5" aria-hidden />
                Delete project
              </Button>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
