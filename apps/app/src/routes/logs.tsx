import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useVirtualizer } from "@tanstack/react-virtual";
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

export function LogsPage() {
  const { data: session } = authClient.useSession();
  const orgId = session?.session?.activeOrganizationId ?? undefined;
  const [filter, setFilter] = useState("");
  const [projectId, setProjectId] = useState("");
  const [level, setLevel] = useState<"all" | "info" | "warn" | "error">("all");
  const parentRef = useRef<HTMLDivElement>(null);

  const logs = useQuery({
    queryKey: ["logs", orgId, projectId],
    queryFn: () => api.listLogs(orgId, projectId || null),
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

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sf-line pb-4">
        <h1 className="text-xl font-medium tracking-[-0.02em] text-foreground">
          Live Logs
        </h1>
        <ProjectFilter
          orgId={orgId}
          value={projectId}
          onChange={setProjectId}
          size="sm"
          className="w-46"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:w-72">
          <Search
            size={14}
            weight="Outline"
            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Search logs, services, or providers"
            aria-label="Filter logs"
            className="h-8 w-full rounded-lg border border-sf-line bg-sf-control pr-3 pl-8 text-xs text-foreground placeholder:text-muted-foreground/80 transition-colors focus:border-sf-line-strong focus:bg-sf-panel focus:outline-none"
          />
        </div>

        <div
          role="group"
          aria-label="Filter logs by severity"
          className="flex flex-wrap items-center gap-1.5"
        >
          {(
            [
              { id: "all" as const, label: "All", count: counts.all },
              { id: "info" as const, label: "Info", count: counts.info },
              { id: "warn" as const, label: "Warn", count: counts.warn },
              { id: "error" as const, label: "Error", count: counts.error },
            ] as const
          ).map((pill) => {
            const active = level === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                aria-pressed={active}
                onClick={() => setLevel(pill.id)}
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
      </div>

      <p className="max-w-[78ch] text-[13px]/relaxed text-muted-foreground">
        Redacted log events fetched live from connected providers without permanently
        duplicating raw customer logs.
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
