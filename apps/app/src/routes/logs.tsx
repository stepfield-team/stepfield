import { Badge, Input, SegmentedTabs } from "@stepfield/ui";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useVirtualizer } from "@tanstack/react-virtual";
import { X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import Search from "reicon-react/icons/Search";
import { ProjectFilter } from "~/components/project-filter";
import { LogsStreamSkeleton } from "~/components/section-skeletons";
import { EmptyState, StatusPill } from "~/components/ui";
import { api } from "~/lib/api";
import { authClient } from "~/lib/auth-client";

export const Route = createFileRoute("/logs")({
  component: LogsPage,
});

function readInitialSearchParam(key: string): string {
  if (typeof window === "undefined") return "";
  return new URLSearchParams(window.location.search).get(key)?.trim() ?? "";
}

export function LogsPage() {
  const { data: session } = authClient.useSession();
  const orgId = session?.session?.activeOrganizationId ?? undefined;
  const [filter, setFilter] = useState("");
  const [projectId, setProjectId] = useState(() => readInitialSearchParam("projectId"));
  const [routePattern, setRoutePattern] = useState(() => readInitialSearchParam("route"));
  const [level, setLevel] = useState<"all" | "info" | "warn" | "error">("all");
  const parentRef = useRef<HTMLDivElement>(null);

  const logs = useQuery({
    queryKey: ["logs", orgId, projectId, routePattern, level, filter.trim()],
    queryFn: () =>
      api.listLogs(orgId, projectId || null, {
        routePattern: routePattern || null,
        level: level === "all" ? null : level,
        search: filter.trim() || null,
        limit: 250,
      }),
    enabled: Boolean(session?.user && orgId),
  });

  const q = filter.trim().toLowerCase();
  const searchMatched = useMemo(() => {
    const items = logs.data?.items ?? [];
    if (!q) return items;
    return items.filter(
      (entry) =>
        entry.message.toLowerCase().includes(q) ||
        entry.serviceName.toLowerCase().includes(q) ||
        entry.provider.toLowerCase().includes(q),
    );
  }, [logs.data?.items, q]);

  const counts = useMemo(
    () => ({
      all: searchMatched.length,
      info: searchMatched.filter((e) => e.level === "info").length,
      warn: searchMatched.filter((e) => e.level === "warn").length,
      error: searchMatched.filter((e) => e.level === "error").length,
    }),
    [searchMatched],
  );

  const filtered = useMemo(() => {
    if (level === "all") return searchMatched;
    return searchMatched.filter((entry) => entry.level === level);
  }, [searchMatched, level]);

  const rowVirtualizer = useVirtualizer({
    count: filtered.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 40,
    overscan: 12,
  });

  const retentionDays = logs.data?.retentionDays;
  const planTier = logs.data?.planTier;
  const source = logs.data?.source;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sf-line pb-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
            Live &amp; Retained Logs
          </h1>
          {retentionDays ? (
            <Badge variant="neutral" size="sm">
              {planTier ? `${planTier.charAt(0).toUpperCase()}${planTier.slice(1)} · ` : ""}
              {retentionDays}d retention
            </Badge>
          ) : null}
          {source ? (
            <Badge variant={source === "clickhouse" ? "accent" : "neutral"} size="sm">
              {source === "clickhouse" ? "ClickHouse" : "Live tail"}
            </Badge>
          ) : null}
        </div>
        <ProjectFilter
          orgId={orgId}
          value={projectId}
          onChange={setProjectId}
          size="sm"
          className="w-46"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-72">
            <Search
              size={14}
              weight="Outline"
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              size="sm"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Search logs, routes, or services"
              aria-label="Filter logs"
              className="pl-8"
            />
          </div>

          {routePattern ? (
            <button
              type="button"
              onClick={() => setRoutePattern("")}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-accent/40 bg-accent/10 px-3 font-mono text-xs text-accent-ink hover:bg-accent/15"
            >
              <span>route: {routePattern}</span>
              <X className="size-3" aria-hidden />
            </button>
          ) : null}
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

      <p className="max-w-[78ch] text-[13px]/relaxed text-muted-foreground">
        Redacted logs indexed in ClickHouse according to your subscribed plan retention window
        {retentionDays ? ` (${retentionDays} days)` : ""}, with automatic fallback to live provider tailing.
      </p>

      {logs.isLoading ? (
        <LogsStreamSkeleton rows={12} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="No log entries matched"
          description="Connect an active GitHub or Vercel account with workflow runs or deployments to inspect live redacted logs."
        />
      ) : (
        <div
          ref={parentRef}
          className="min-h-80 flex-1 overflow-auto rounded-xl border border-sf-line bg-sf-inset"
        >
          <div
            style={{
              height: `${rowVirtualizer.getTotalSize()}px`,
              position: "relative",
              width: "100%",
            }}
          >
            {rowVirtualizer.getVirtualItems().map((vRow) => {
              const entry = filtered[vRow.index]!;
              return (
                <div
                  key={entry.id}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    height: `${vRow.size}px`,
                    transform: `translateY(${vRow.start}px)`,
                  }}
                  className="flex items-center gap-3 border-b border-sf-line px-3 font-mono text-xs"
                >
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {new Date(entry.timestamp).toLocaleTimeString()}
                  </span>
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
                  <span className="shrink-0 text-accent-ink">{entry.provider}</span>
                  <span className="min-w-0 truncate text-foreground">
                    {entry.message}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
