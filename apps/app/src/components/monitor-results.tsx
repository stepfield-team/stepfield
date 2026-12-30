import type { ExplorerQuery, ExplorerResult, Service } from "@stepfield/contracts";
import { Button } from "@stepfield/ui";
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
  const { series, expression, logs, histogram, spans, releases } = result;
  const points = series?.map(([time, value]) => ({ time, value }));
  const total = histogram?.reduce((n, b) => n + b.count, 0) ?? 0;
  const start = spans?.[0]?.startMs ?? 0;
  const duration = Math.max(1, ...(spans ?? []).map((s) => s.startMs + s.durationMs - start));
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
        <Button variant="secondary" size="sm" onClick={() => selectTrace()}>
          All traces
        </Button>
      )}
      {noData ? (
        <div className="flex min-h-40 flex-col items-center justify-center gap-2 bg-sf-inset p-4 text-center">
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
                <summary className="flex cursor-pointer flex-wrap gap-2 tabular-nums">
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
                </summary>
                <pre className="mt-2 font-mono break-all whitespace-pre-wrap">{l.message}</pre>
              </details>
            ))}
          </div>
        </>
      ) : null}
      {spans?.length ? (
        <div className="max-h-100 divide-y divide-sf-line overflow-auto">
          {spans.map((s) => {
            const svc = services.find((v) => v.id === s.serviceId);
            const release = releases?.find(
              (r) => r.serviceId === s.serviceId && new Date(r.startedAt).getTime() <= s.startMs,
            );
            const label = s.commit
              ? "Commit " + s.commit.slice(0, 8)
              : release?.commitSha
                ? "Previous deploy " + release.commitSha.slice(0, 8)
                : "";
            return (
              <div
                key={s.traceId + s.spanId}
                className="grid grid-cols-1 items-center gap-2 py-2 text-xs @xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium" title={s.name}>
                    {s.route || s.name}
                  </div>
                  <div className="truncate text-muted-foreground">
                    {svc?.name ?? "Service"} · {formatTime(s.startMs, query.hours)}
                  </div>
                </div>
                <div className="min-w-0 space-y-1">
                  {query.traceId ? (
                    <div
                      className="relative h-2 rounded-sm bg-sf-inset"
                      title={s.parentId ? "Child of " + s.parentId : "Root span"}
                    >
                      <div
                        className={`absolute h-full min-w-px rounded-sm ${s.error ? "bg-status-alert" : "bg-accent"}`}
                        style={{
                          left: ((s.startMs - start) * 100) / duration + "%",
                          width: (s.durationMs * 100) / duration + "%",
                        }}
                      />
                    </div>
                  ) : (
                    <Button variant="secondary" size="xs" onClick={() => selectTrace(s.traceId)}>
                      View trace {s.traceId.slice(0, 8)}
                    </Button>
                  )}
                  {label && <div className="text-muted-foreground">{label}</div>}
                </div>
                <span className={s.error ? "text-status-alert" : "tabular-nums"}>
                  {s.error ? "Error · " : ""}
                  {s.durationMs.toFixed(2)} ms
                </span>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
