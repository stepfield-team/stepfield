import { useMemo, useState } from "react";
import type { ExplorerQuery, ExplorerResult, Service, TraceSpan } from "@stepfield/contracts";
import { Badge, Button } from "@stepfield/ui";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

function formatTime(ms: number, hours: number) {
  return new Date(ms).toLocaleString(
    undefined,
    hours > 24
      ? { month: "short", day: "numeric", hour: "2-digit" }
      : { hour: "2-digit", minute: "2-digit" },
  );
}

const style = {
  background: "var(--sf-popover)",
  border: "1px solid var(--sf-line-strong)",
  borderRadius: 8,
  fontSize: 12,
};
const tick = { fontSize: 12, fill: "var(--muted-foreground)" };

function orderWaterfallSpans(spans: readonly TraceSpan[]): Array<{ span: TraceSpan; depth: number }> {
  if (spans.length === 0) return [];
  const byId = new Map(spans.map((s) => [s.spanId, s]));
  const children = new Map<string, TraceSpan[]>();
  const roots: TraceSpan[] = [];
  for (const s of spans) {
    if (s.parentId && byId.has(s.parentId) && s.parentId !== s.spanId) {
      const list = children.get(s.parentId) ?? [];
      list.push(s);
      children.set(s.parentId, list);
    } else {
      roots.push(s);
    }
  }
  roots.sort((a, b) => a.startMs - b.startMs);
  for (const list of children.values()) list.sort((a, b) => a.startMs - b.startMs);
  const ordered: Array<{ span: TraceSpan; depth: number }> = [];
  const seen = new Set<string>();
  const visit = (node: TraceSpan, depth: number) => {
    if (seen.has(node.spanId)) return;
    seen.add(node.spanId);
    ordered.push({ span: node, depth: Math.min(depth, 8) });
    for (const child of children.get(node.spanId) ?? []) visit(child, depth + 1);
  };
  for (const r of roots) visit(r, 0);
  for (const s of spans) {
    if (!seen.has(s.spanId)) visit(s, 0);
  }
  return ordered;
}

export function MonitorResults({
  result,
  query,
  services,
  selectTrace,
  setup,
}: {
  result: ExplorerResult;
  query: ExplorerQuery;
  services: Service[];
  selectTrace: (id?: string) => void;
  setup: () => void;
}) {
  const { series, expression, logs, histogram, spans, releases, correlatedLogs, errorClusters } =
    result;
  const [expandedSpanId, setExpandedSpanId] = useState<string | null>(null);
  const points = series?.map(([time, value]) => ({ time, value }));
  const total = histogram?.reduce((n, b) => n + b.count, 0) ?? 0;

  const waterfallRows = useMemo(
    () => (query.traceId && spans?.length ? orderWaterfallSpans(spans) : []),
    [query.traceId, spans],
  );
  const start = spans?.length ? Math.min(...spans.map((s) => s.startMs)) : 0;
  const duration = spans?.length
    ? Math.max(1, ...spans.map((s) => s.startMs + s.durationMs - start))
    : 1;
  const traceServicesCount = useMemo(
    () => (spans?.length ? new Set(spans.map((s) => s.serviceId)).size : 0),
    [spans],
  );
  const logsBySpan = useMemo(() => {
    const map = new Map<string, NonNullable<ExplorerResult["correlatedLogs"]>>();
    for (const l of correlatedLogs ?? []) {
      const key = l.spanId ?? "__unlinked__";
      const list = map.get(key) ?? [];
      list.push(l);
      map.set(key, list);
    }
    return map;
  }, [correlatedLogs]);

  const noData = !(points?.length || logs?.length || spans?.length);
  const axis = (
    <XAxis
      dataKey="time"
      tick={tick}
      tickLine={false}
      axisLine={false}
      minTickGap={32}
      tickFormatter={(ms) => formatTime(ms, query.hours)}
    />
  );

  return (
    <div className="min-w-0 space-y-3">
      {query.traceId && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Button variant="secondary" size="sm" onClick={() => selectTrace()}>
              All traces
            </Button>
            <code className="font-mono text-foreground">{query.traceId.slice(0, 16)}…</code>
            {spans?.length ? (
              <span>
                {spans.length} span{spans.length === 1 ? "" : "s"} · {traceServicesCount} service
                {traceServicesCount === 1 ? "" : "s"} · {duration.toFixed(1)} ms total
              </span>
            ) : null}
          </div>
        </div>
      )}

      {noData ? (
        <div className="flex min-h-40 flex-col items-center justify-center gap-2 rounded-lg bg-sf-inset p-4 text-center">
          <p className="text-[13px] font-medium">
            No {query.tab === "metrics" ? "samples" : query.tab} in this window
          </p>
          <p className="max-w-md text-xs/5 text-muted-foreground">
            {query.tab === "metrics"
              ? "Try another metric or window. For Coolify CPU and memory, send host statistics with the agent or OTLP."
              : query.tab === "logs"
                ? "Clear filters or connect a log drain to collect new requests."
                : "Send spans from an instrumented service over OTLP or try a wider window."}
          </p>
          <Button size="sm" variant="secondary" onClick={setup}>
            Set up collection
          </Button>
        </div>
      ) : null}

      {points?.length ? (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-muted-foreground">
            <span className="break-all">{query.metric}</span>
            <span>
              Last sample{" "}
              <strong className="text-[15px] font-medium text-foreground tabular-nums">
                {Number(points.at(-1)!.value.toPrecision(6)).toLocaleString(undefined, {
                  maximumSignificantDigits: 6,
                })}
              </strong>
            </span>
          </div>
          <div className="h-52 min-w-0">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <LineChart data={points} margin={{ left: 0, right: 12, top: 8 }}>
                <CartesianGrid vertical={false} stroke="var(--sf-line)" />
                {axis}
                <YAxis
                  width={55}
                  tickLine={false}
                  axisLine={false}
                  tick={tick}
                  tickFormatter={(v) =>
                    new Intl.NumberFormat(undefined, { notation: "compact" }).format(v)
                  }
                />
                <Tooltip
                  contentStyle={style}
                  labelFormatter={(v) => new Date(Number(v)).toLocaleString()}
                />
                <Line
                  dataKey="value"
                  name={query.metric}
                  dot={points.length === 1}
                  stroke="var(--accent)"
                  strokeWidth={2}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer py-2">Generated query</summary>
            <code className="mt-2 block break-all">{expression}</code>
          </details>
        </>
      ) : null}

      {logs?.length ? (
        <>
          {errorClusters?.length ? (
            <div className="space-y-1.5 rounded-lg border border-sf-line bg-sf-inset p-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-foreground">Top error & warning groups</span>
                <span className="text-muted-foreground">{errorClusters.length} pattern(s)</span>
              </div>
              <div className="divide-y divide-sf-line">
                {errorClusters.slice(0, 4).map((c) => (
                  <div
                    key={c.fingerprint}
                    className="flex flex-wrap items-center gap-2 py-1.5 text-xs"
                  >
                    <Badge variant={c.level === "error" ? "alert" : "warn"}>
                      {c.count}× {c.level}
                    </Badge>
                    <code className="min-w-36 flex-1 truncate font-mono text-foreground">
                      {c.sampleMessage}
                    </code>
                    {c.sampleTraceId ? (
                      <Button
                        variant="secondary"
                        size="xs"
                        onClick={() => selectTrace(c.sampleTraceId!)}
                      >
                        Trace {c.sampleTraceId.slice(0, 8)}
                      </Button>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="text-xs text-muted-foreground">
            {total.toLocaleString()} matches · Showing the latest {logs.length}
          </div>
          <div className="h-24">
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <BarChart data={histogram}>
                {axis}
                <Tooltip
                  contentStyle={style}
                  labelFormatter={(v) => new Date(Number(v)).toLocaleString()}
                />
                <Bar name="Logs" dataKey="count" fill="var(--accent)" isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="max-h-80 divide-y divide-sf-line overflow-auto">
            {logs.map((l) => (
              <details key={l.id} className="py-2 text-xs">
                <summary className="flex cursor-pointer flex-wrap items-center gap-2 tabular-nums">
                  <span className="text-muted-foreground">
                    {new Date(l.timestamp).toLocaleTimeString()}
                  </span>
                  <span
                    className={
                      l.level === "error"
                        ? "text-status-alert"
                        : l.level === "warn"
                          ? "text-status-warn"
                          : "text-status-ok"
                    }
                  >
                    {l.statusCode ?? l.level}
                  </span>
                  {l.durationMs != null && <span>{l.durationMs} ms</span>}
                  <code className="min-w-32 flex-1 truncate">{l.message}</code>
                  {l.traceId ? (
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        selectTrace(l.traceId!);
                      }}
                    >
                      Trace {l.traceId.slice(0, 8)}
                    </Button>
                  ) : null}
                </summary>
                <div className="mt-2 space-y-1.5">
                  {(l.traceId || l.commitSha) && (
                    <div className="flex flex-wrap gap-2 text-muted-foreground">
                      {l.traceId && <span>trace: {l.traceId}</span>}
                      {l.commitSha && <span>commit: {l.commitSha.slice(0, 7)}</span>}
                    </div>
                  )}
                  <pre className="font-mono break-all whitespace-pre-wrap">{l.message}</pre>
                </div>
              </details>
            ))}
          </div>
        </>
      ) : null}

      {spans?.length ? (
        query.traceId ? (
          <div className="space-y-3">
            <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_auto] items-center gap-3 border-b border-sf-line pb-1.5 text-xs text-muted-foreground tabular-nums">
              <span>Span &amp; service</span>
              <div className="flex justify-between">
                <span>0 ms</span>
                <span>{(duration / 2).toFixed(0)} ms</span>
                <span>{duration.toFixed(0)} ms</span>
              </div>
              <span>Duration</span>
            </div>
            <div className="max-h-120 divide-y divide-sf-line overflow-auto">
              {waterfallRows.map(({ span: s, depth }) => {
                const svc = services.find((v) => v.id === s.serviceId);
                const svcLabel = s.serviceName || svc?.name || "Service";
                const release = releases?.find(
                  (r) => r.serviceId === s.serviceId && new Date(r.startedAt).getTime() <= s.startMs,
                );
                const commitLabel = s.commit
                  ? s.commit.slice(0, 7)
                  : release?.commitSha
                    ? `${release.commitSha.slice(0, 7)} (prev)`
                    : "";
                const leftPct = Math.max(0, Math.min(99, ((s.startMs - start) * 100) / duration));
                const widthPct = Math.max(0.8, Math.min(100 - leftPct, (s.durationMs * 100) / duration));
                const spanLogs = logsBySpan.get(s.spanId) ?? [];
                const isOpen = expandedSpanId === s.spanId;
                const hasDetail =
                  spanLogs.length > 0 ||
                  (s.attributes && Object.keys(s.attributes).length > 0) ||
                  (s.events && s.events.length > 0);
                return (
                  <div key={s.traceId + s.spanId} className="text-xs">
                    <button
                      type="button"
                      onClick={() => setExpandedSpanId(isOpen ? null : s.spanId)}
                      className="grid w-full grid-cols-1 items-center gap-2 py-2 text-left transition-colors hover:bg-sf-inset/60 @xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1.4fr)_auto]"
                    >
                      <div
                        className="min-w-0"
                        style={{ paddingLeft: `${depth * 14}px` }}
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate font-medium text-foreground" title={s.name}>
                            {s.route || s.name}
                          </span>
                          {s.spanKind && s.spanKind !== "INTERNAL" ? (
                            <Badge variant="neutral">{s.spanKind}</Badge>
                          ) : null}
                          {s.statusCode ? (
                            <Badge variant={s.statusCode >= 500 ? "alert" : "neutral"}>
                              {s.statusCode}
                            </Badge>
                          ) : null}
                        </div>
                        <div className="truncate text-muted-foreground">
                          {svcLabel}
                          {commitLabel ? ` · ${commitLabel}` : ""}
                          {spanLogs.length ? ` · ${spanLogs.length} log${spanLogs.length === 1 ? "" : "s"}` : ""}
                        </div>
                      </div>
                      <div className="relative h-2.5 min-w-0 rounded-sm bg-sf-inset">
                        <div
                          className={`absolute top-0 bottom-0 min-w-0.5 rounded-sm ${s.error ? "bg-status-alert" : "bg-accent"}`}
                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        />
                      </div>
                      <span
                        className={`tabular-nums ${s.error ? "font-medium text-status-alert" : "text-foreground"}`}
                      >
                        {s.error ? "Err · " : ""}
                        {s.durationMs.toFixed(1)} ms
                      </span>
                    </button>
                    {isOpen && hasDetail ? (
                      <div
                        className="mb-2 space-y-2 rounded-lg border border-sf-line bg-sf-inset p-3"
                        style={{ marginLeft: `${Math.min(depth * 14, 42)}px` }}
                      >
                        {s.attributes && Object.keys(s.attributes).length > 0 ? (
                          <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                            {Object.entries(s.attributes).map(([k, v]) => (
                              <div key={k} className="min-w-0 truncate font-mono text-xs">
                                <span className="text-muted-foreground">{k}:</span> {v}
                              </div>
                            ))}
                          </div>
                        ) : null}
                        {s.events?.length ? (
                          <div className="space-y-1">
                            <div className="font-medium text-foreground">Events</div>
                            {s.events.map((ev, idx) => (
                              <div key={idx} className="font-mono text-xs text-muted-foreground">
                                {ev.name}
                                {ev.attributes ? ` · ${JSON.stringify(ev.attributes)}` : ""}
                              </div>
                            ))}
                          </div>
                        ) : null}
                        {spanLogs.length ? (
                          <div className="space-y-1">
                            <div className="font-medium text-foreground">Correlated logs</div>
                            {spanLogs.map((l) => (
                              <pre
                                key={l.id}
                                className="overflow-x-auto font-mono text-xs whitespace-pre-wrap text-foreground"
                              >
                                [{l.level.toUpperCase()}] {l.message}
                              </pre>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
            {(logsBySpan.get("__unlinked__") ?? []).length > 0 ? (
              <div className="space-y-1 rounded-lg border border-sf-line bg-sf-inset p-3 text-xs">
                <div className="font-medium text-foreground">Other trace logs</div>
                {(logsBySpan.get("__unlinked__") ?? []).slice(0, 12).map((l) => (
                  <div key={l.id} className="truncate font-mono text-muted-foreground">
                    <span className={l.level === "error" ? "text-status-alert" : "text-foreground"}>
                      [{l.level.toUpperCase()}]
                    </span>{" "}
                    {l.serviceName}: {l.message}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="max-h-100 divide-y divide-sf-line overflow-auto">
            {spans.map((s) => {
              const svc = services.find((v) => v.id === s.serviceId);
              const release = releases?.find(
                (r) => r.serviceId === s.serviceId && new Date(r.startedAt).getTime() <= s.startMs,
              );
              const label = s.commit
                ? `Commit ${s.commit.slice(0, 7)}`
                : release?.commitSha
                  ? `Prev deploy ${release.commitSha.slice(0, 7)}`
                  : "";
              return (
                <div
                  key={s.traceId + s.spanId}
                  className="grid grid-cols-1 items-center gap-2 py-2 text-xs @xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
                >
                  <div className="min-w-0">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate font-medium text-foreground" title={s.name}>
                        {s.route || s.name}
                      </span>
                      {s.error ? <Badge variant="alert">Error</Badge> : null}
                      {s.statusCode ? <Badge variant="neutral">{s.statusCode}</Badge> : null}
                    </div>
                    <div className="truncate text-muted-foreground">
                      {s.serviceName || svc?.name || "Service"} · {formatTime(s.startMs, query.hours)}
                      {label ? ` · ${label}` : ""}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <Button variant="secondary" size="xs" onClick={() => selectTrace(s.traceId)}>
                      Open trace {s.traceId.slice(0, 8)}
                    </Button>
                  </div>
                  <span className={s.error ? "font-medium text-status-alert" : "tabular-nums"}>
                    {s.durationMs.toFixed(1)} ms
                  </span>
                </div>
              );
            })}
          </div>
        )
      ) : null}
    </div>
  );
}
