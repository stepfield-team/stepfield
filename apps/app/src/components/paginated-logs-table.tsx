import type { LogEntry, Service } from "@stepfield/contracts";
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
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@stepfield/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  RefreshCw,
  RotateCcw,
  X,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import Search from "reicon-react/icons/Search";
import { ProjectFilter } from "~/components/project-filter";
import { formatCompactNumber } from "~/components/analytics-charts";
import { BrandMark, type BrandMarkId } from "~/components/provider-marks";
import { LogsStreamSkeleton } from "~/components/section-skeletons";
import { TablePagination } from "~/components/table-pagination";
import { EmptyState, StatusPill } from "~/components/ui";
import { api } from "~/lib/api";

type LogLevelFilter = "all" | "info" | "warn" | "error";
type LogStatusClassFilter = "all" | "2xx" | "3xx" | "4xx" | "5xx";
type LogRangeFilter = "1h" | "6h" | "24h" | "7d" | "30d" | "all";

const RANGE_OPTIONS: ReadonlyArray<{ id: LogRangeFilter; label: string }> = [
  { id: "1h", label: "Last 1 hour" },
  { id: "6h", label: "Last 6 hours" },
  { id: "24h", label: "Last 24 hours" },
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "all", label: "All retained" },
];

const PROVIDER_OPTIONS: ReadonlyArray<{ id: string; label: string }> = [
  { id: "all", label: "All providers" },
  { id: "coolify", label: "Coolify" },
  { id: "vercel", label: "Vercel" },
  { id: "render", label: "Render" },
  { id: "railway", label: "Railway" },
  { id: "fly", label: "Fly.io" },
  { id: "supabase", label: "Supabase" },
  { id: "github", label: "GitHub" },
];

const logTime = new Intl.DateTimeFormat([], {
  hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
});
const logDate = new Intl.DateTimeFormat([], { month: "short", day: "numeric" });

function formatTimestampCompact(iso: string): { time: string; date: string } {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return { time: iso, date: "" };
  return { time: logTime.format(dt), date: logDate.format(dt) };
}

function formatLogMessagePreview(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return trimmed;
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const msg = typeof parsed.msg === "string" ? parsed.msg : typeof parsed.message === "string" ? parsed.message : null;
    const req = parsed.req && typeof parsed.req === "object" ? (parsed.req as Record<string, unknown>) : null;
    const method = typeof parsed.method === "string" ? parsed.method : typeof req?.method === "string" ? req.method : null;
    const url = typeof parsed.path === "string" ? parsed.path : typeof req?.url === "string" ? req.url : null;
    if (msg && method && url) return `${msg} · ${method} ${url}`;
    if (msg) return msg;
    if (method && url) return `${method} ${url}`;
  } catch {
    // Keep raw message if partial/non-JSON
  }
  return trimmed;
}

function prettyFormatLog(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return trimmed;
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return trimmed;
  }
}

function statusBadgeTone(code: number): string {
  if (code >= 500) return "border-status-alert/35 bg-status-alert/12 text-status-alert";
  if (code >= 400) return "border-status-warn/35 bg-status-warn/12 text-status-warn";
  if (code >= 300) return "border-sf-line-strong bg-sf-chip text-muted-foreground";
  return "border-status-ok/35 bg-status-ok/12 text-status-ok";
}

export function PaginatedLogsTable({
  orgId,
  projectId: fixedProjectId = null,
  initialProjectId = "",
  initialRoutePattern = "",
  initialServiceId = "all",
  services: providedServices,
  title = "Logs",
  subtitle,
  showProjectFilter = false,
}: {
  orgId: string | undefined;
  projectId?: string | null;
  initialProjectId?: string;
  initialRoutePattern?: string;
  initialServiceId?: string;
  services?: Service[];
  title?: string;
  subtitle?: string;
  showProjectFilter?: boolean;
}) {
  const [selectedProjectId, setSelectedProjectId] = useState(initialProjectId);
  const effectiveProjectId = fixedProjectId ?? (selectedProjectId || null);

  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [level, setLevel] = useState<LogLevelFilter>("all");
  const [serviceId, setServiceId] = useState(initialServiceId);
  const [provider, setProvider] = useState("all");
  const [statusClass, setStatusClass] = useState<LogStatusClassFilter>("all");
  const [range, setRange] = useState<LogRangeFilter>("24h");
  const [routePattern, setRoutePattern] = useState(initialRoutePattern);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Reset pagination whenever filters change
  useEffect(() => {
    setPage(1);
  }, [
    effectiveProjectId,
    debouncedSearch,
    level,
    serviceId,
    provider,
    statusClass,
    range,
    routePattern,
    pageSize,
  ]);

  // Reset selected service when switching project scope
  useEffect(() => {
    setServiceId(initialServiceId);
  }, [effectiveProjectId, initialServiceId]);

  const servicesQuery = useQuery({
    queryKey: ["services", orgId, effectiveProjectId ?? "all"],
    queryFn: () => api.listServices(orgId, effectiveProjectId),
    enabled: Boolean(orgId && !providedServices),
  });

  const billingQuery = useQuery({
    queryKey: ["billing", orgId],
    queryFn: () => api.getBilling(orgId),
    enabled: Boolean(orgId),
    staleTime: 60_000,
  });

  const availableServices = useMemo(() => {
    const list = providedServices ?? servicesQuery.data?.items ?? [];
    return list
      .filter((s) => s.kind !== "repo")
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [providedServices, servicesQuery.data?.items]);

  const logsQuery = useQuery({
    queryKey: [
      "logs-page",
      orgId,
      effectiveProjectId ?? "all",
      serviceId,
      provider,
      level,
      statusClass,
      range,
      routePattern,
      debouncedSearch,
      page,
      pageSize,
    ],
    queryFn: () =>
      api.listLogs(orgId, effectiveProjectId, {
        serviceId: serviceId === "all" ? null : serviceId,
        provider: provider === "all" ? null : provider,
        level: level === "all" ? null : level,
        statusClass: statusClass === "all" ? null : statusClass,
        routePattern: routePattern || null,
        range,
        search: debouncedSearch || null,
        page,
        pageSize,
      }),
    enabled: Boolean(orgId),
    placeholderData: keepPreviousData,
  });

  const items = logsQuery.data?.items ?? [];
  const total = logsQuery.data?.total ?? items.length;
  const totalPages = logsQuery.data?.totalPages ?? 1;
  const counts = logsQuery.data?.countsByLevel ?? {
    all: total,
    info: items.filter((e) => e.level === "info").length,
    warn: items.filter((e) => e.level === "warn").length,
    error: items.filter((e) => e.level === "error").length,
  };
  const retentionDays = logsQuery.data?.retentionDays;
  const source = logsQuery.data?.source;
  const logsUsage = billingQuery.data?.usage.logsThisMonth;
  const logQuotaPct =
    logsUsage && logsUsage.limit && logsUsage.limit > 0
      ? Math.min(100, Math.round((logsUsage.used / logsUsage.limit) * 100))
      : null;

  const hasActiveFilters = Boolean(
    debouncedSearch ||
      level !== "all" ||
      serviceId !== "all" ||
      provider !== "all" ||
      statusClass !== "all" ||
      routePattern ||
      range !== "24h" ||
      (showProjectFilter && selectedProjectId),
  );

  const clearAllFilters = () => {
    setSearchInput("");
    setDebouncedSearch("");
    setLevel("all");
    setServiceId("all");
    setProvider("all");
    setStatusClass("all");
    setRange("24h");
    setRoutePattern("");
    if (showProjectFilter) setSelectedProjectId("");
    setPage(1);
  };

  async function copyRow(entry: LogEntry) {
    await navigator.clipboard.writeText(prettyFormatLog(entry.message));
    setCopiedId(entry.id);
    window.setTimeout(() => setCopiedId(null), 1500);
  }

  return (
    <div className="space-y-4">
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sf-line pb-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[18px]/tight font-semibold tracking-[-0.02em] text-foreground">
              {title}
            </h1>
            {retentionDays ? (
              <Badge variant="neutral" size="sm">
                {retentionDays}d retention
              </Badge>
            ) : null}
            {logsUsage && logsUsage.limit ? (
              <Badge
                variant={logQuotaPct !== null && logQuotaPct >= 90 ? "accent" : "neutral"}
                size="sm"
                className="font-mono tabular-nums"
              >
                {formatCompactNumber(logsUsage.used)} / {formatCompactNumber(logsUsage.limit)} mo
              </Badge>
            ) : null}
            {source === "clickhouse" ? (
              <Badge variant="accent" size="sm">
                Indexed
              </Badge>
            ) : null}
          </div>
          {subtitle ? (
            <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {showProjectFilter ? (
            <ProjectFilter
              orgId={orgId}
              value={selectedProjectId}
              onChange={setSelectedProjectId}
              size="sm"
              className="w-44"
            />
          ) : null}

          <Select value={range} onValueChange={(v) => setRange(v as LogRangeFilter)}>
            <SelectTrigger size="sm" className="w-36" aria-label="Time window">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {RANGE_OPTIONS.map((opt) => (
                <SelectItem key={opt.id} value={opt.id}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="secondary"
                size="icon-sm"
                aria-label="Refresh logs"
                disabled={logsQuery.isFetching}
                onClick={() => void logsQuery.refetch()}
                className="border-sf-line-strong bg-sf-control hover:bg-sf-hover"
              >
                <RefreshCw
                  className={`size-3.5 ${logsQuery.isFetching ? "animate-spin" : ""}`}
                  aria-hidden
                />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom">Refresh logs</TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Unified Filter Toolbar */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-sf-line bg-sf-panel p-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="relative min-w-52 flex-1 sm:max-w-sm">
            <Search
              size={14}
              weight="Outline"
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              size="sm"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search messages, routes, or services…"
              aria-label="Search logs"
              className="pl-8"
            />
          </div>

          <SegmentedTabs
            ariaLabel="Filter logs by severity"
            size="sm"
            value={level}
            onValueChange={setLevel}
            items={[
              { id: "all", label: "All", count: counts.all },
              { id: "info", label: "Info", count: counts.info },
              { id: "warn", label: "Warn", count: counts.warn },
              { id: "error", label: "Error", count: counts.error },
            ]}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-sf-line/70 pt-2.5">
          <Select value={serviceId} onValueChange={setServiceId}>
            <SelectTrigger size="xs" className="w-42" aria-label="Filter by service">
              <SelectValue placeholder="All services" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All services</SelectItem>
              {availableServices.map((svc) => (
                <SelectItem key={svc.id} value={svc.id}>
                  {svc.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={provider} onValueChange={setProvider}>
            <SelectTrigger size="xs" className="w-36" aria-label="Filter by provider">
              <SelectValue placeholder="All providers" />
            </SelectTrigger>
            <SelectContent>
              {PROVIDER_OPTIONS.map((opt) => (
                <SelectItem key={opt.id} value={opt.id}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={statusClass}
            onValueChange={(v) => setStatusClass(v as LogStatusClassFilter)}
          >
            <SelectTrigger size="xs" className="w-32" aria-label="Filter by HTTP status">
              <SelectValue placeholder="All HTTP" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All HTTP</SelectItem>
              <SelectItem value="2xx">2xx OK</SelectItem>
              <SelectItem value="3xx">3xx Redirect</SelectItem>
              <SelectItem value="4xx">4xx Client</SelectItem>
              <SelectItem value="5xx">5xx Server</SelectItem>
            </SelectContent>
          </Select>

          {routePattern ? (
            <button
              type="button"
              onClick={() => setRoutePattern("")}
              className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-accent/40 bg-accent/10 px-2.5 font-mono text-xs text-accent-ink transition-colors hover:bg-accent/15"
            >
              <span className="max-w-52 truncate">route: {routePattern}</span>
              <X className="size-3 shrink-0" aria-hidden />
            </button>
          ) : null}

          {hasActiveFilters ? (
            <Button
              variant="ghost"
              size="xs"
              onClick={clearAllFilters}
              className="ml-auto text-muted-foreground hover:text-foreground"
            >
              <RotateCcw className="size-3" aria-hidden />
              Reset filters
            </Button>
          ) : null}
        </div>
      </div>

      {/* Paginated Log Table */}
      {logsQuery.isLoading ? (
        <LogsStreamSkeleton rows={10} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No log entries matched"
          description={
            hasActiveFilters
              ? "No retained logs match the active filters. Try widening the time window or resetting filters."
              : "Connected services will stream and index redacted runtime logs here automatically on each 30-second poll."
          }
          action={
            hasActiveFilters ? (
              <Button variant="secondary" size="sm" onClick={clearAllFilters}>
                Reset filters
              </Button>
            ) : null
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-sf-line bg-sf-panel">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sf-line bg-sf-inset/60 text-xs text-muted-foreground">
                <tr>
                  <th className="w-8 py-2.5 pl-3 pr-1 font-medium" aria-label="Expand" />
                  <th className="w-32 px-3 py-2.5 font-medium">Time</th>
                  <th className="w-20 px-2 py-2.5 font-medium">Level</th>
                  <th className="w-40 px-3 py-2.5 font-medium">Service</th>
                  <th className="w-44 px-3 py-2.5 font-medium">Route / HTTP</th>
                  <th className="px-3 py-2.5 font-medium">Message</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sf-line font-mono">
                {items.map((entry) => {
                  const isExpanded = expandedId === entry.id;
                  const { time, date } = formatTimestampCompact(entry.timestamp);
                  const preview = formatLogMessagePreview(entry.message);

                  return (
                    <Fragment key={entry.id}>
                      <tr
                        onClick={() => setExpandedId(isExpanded ? null : entry.id)}
                        className={`cursor-pointer transition-colors hover:bg-sf-hover ${
                          isExpanded ? "bg-sf-hover/70" : ""
                        }`}
                      >
                        <td className="py-2.5 pl-3 pr-1 text-muted-foreground">
                          {isExpanded ? (
                            <ChevronDown className="size-3.5" aria-hidden />
                          ) : (
                            <ChevronRight className="size-3.5" aria-hidden />
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-muted-foreground">
                          <span className="text-foreground/90">{time}</span>{" "}
                          <span className="text-muted-foreground/75">{date}</span>
                        </td>
                        <td className="whitespace-nowrap px-2 py-2.5 font-sans">
                          <StatusPill
                            status={
                              entry.level === "error"
                                ? "error"
                                : entry.level === "warn"
                                  ? "warning"
                                  : "ok"
                            }
                            label={entry.level}
                          />
                        </td>
                        <td className="max-w-44 px-3 py-2.5 font-sans">
                          <span className="inline-flex max-w-full items-center gap-1.5 text-xs text-foreground">
                            <BrandMark
                              id={entry.provider as BrandMarkId}
                              className="size-3.5 shrink-0 text-muted-foreground"
                            />
                            <span className="truncate">{entry.serviceName}</span>
                          </span>
                        </td>
                        <td className="max-w-52 px-3 py-2.5">
                          {entry.routePattern || entry.statusCode ? (
                            <div className="flex items-center gap-1.5">
                              {entry.statusCode ? (
                                <span
                                  className={`shrink-0 rounded border px-1.5 py-0.5 text-[12px]/none tabular-nums ${statusBadgeTone(
                                    entry.statusCode,
                                  )}`}
                                >
                                  {entry.statusCode}
                                </span>
                              ) : null}
                              {entry.method ? (
                                <span className="shrink-0 text-muted-foreground">
                                  {entry.method}
                                </span>
                              ) : null}
                              {entry.routePattern ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setRoutePattern(entry.routePattern!);
                                  }}
                                  title={`Filter by ${entry.routePattern}`}
                                  className="min-w-0 cursor-pointer truncate text-accent-ink hover:underline"
                                >
                                  {entry.routePattern}
                                </button>
                              ) : null}
                            </div>
                          ) : (
                            <span className="text-muted-foreground/60">—</span>
                          )}
                        </td>
                        <td className="max-w-md px-3 py-2.5">
                          <div className="flex items-center justify-between gap-3">
                            <span className="min-w-0 truncate text-foreground/90">
                              {preview}
                            </span>
                            {typeof entry.durationMs === "number" ? (
                              <span className="shrink-0 tabular-nums text-muted-foreground">
                                {entry.durationMs}ms
                              </span>
                            ) : null}
                          </div>
                        </td>
                      </tr>

                      {isExpanded ? (
                        <tr className="bg-sf-inset/80">
                          <td colSpan={6} className="px-4 py-3 font-sans">
                            <div className="flex flex-wrap items-center justify-between gap-3 pb-2.5 text-xs">
                              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
                                <span>
                                  Timestamp:{" "}
                                  <span className="font-mono text-foreground">
                                    {entry.timestamp}
                                  </span>
                                </span>
                                <span>
                                  Provider:{" "}
                                  <span className="font-mono text-foreground">
                                    {entry.provider}
                                  </span>
                                </span>
                                {entry.routePattern ? (
                                  <span>
                                    Route:{" "}
                                    <span className="font-mono text-foreground">
                                      {entry.method ? `${entry.method} ` : ""}
                                      {entry.routePattern}
                                    </span>
                                  </span>
                                ) : null}
                                {typeof entry.durationMs === "number" ? (
                                  <span>
                                    Latency:{" "}
                                    <span className="font-mono text-foreground">
                                      {entry.durationMs}ms
                                    </span>
                                  </span>
                                ) : null}
                              </div>

                              <Button
                                variant="secondary"
                                size="xs"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void copyRow(entry);
                                }}
                              >
                                {copiedId === entry.id ? (
                                  <Check className="size-3 text-status-ok" aria-hidden />
                                ) : (
                                  <Copy className="size-3" aria-hidden />
                                )}
                                {copiedId === entry.id ? "Copied" : "Copy payload"}
                              </Button>
                            </div>
                            <pre className="max-h-64 overflow-auto rounded-lg border border-sf-line bg-background p-3 font-mono text-xs/relaxed whitespace-pre-wrap break-all text-foreground">
                              {prettyFormatLog(entry.message)}
                            </pre>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          <TablePagination
            page={page}
            pageSize={pageSize}
            total={total}
            totalPages={totalPages}
            onPageChange={setPage}
            onPageSizeChange={(next) => {
              setPageSize(next);
              setPage(1);
            }}
            isFetching={logsQuery.isFetching}
            itemLabel="logs"
          />
        </div>
      )}
    </div>
  );
}
