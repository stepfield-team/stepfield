import { useState, useEffect, useRef, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AlertRule,
  ExplorerQuery,
  MonitorInput,
  MonitorItem,
  Service,
} from "@stepfield/contracts";
import {
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
import { Line, LineChart, ResponsiveContainer } from "recharts";
import { Bookmark, Copy, RefreshCw, Trash2 } from "lucide-react";
import { api } from "~/lib/api";
import { CONSOLE_CONFIG } from "~/lib/config";
import { MonitorResults } from "./monitor-results";

type Tab = ExplorerQuery["tab"] | "alerts" | "setup";
const tabs: { id: Tab; label: string }[] = [
  { id: "metrics", label: "Metrics" },
  { id: "logs", label: "Logs" },
  { id: "traces", label: "Traces" },
  { id: "alerts", label: "Alerts" },
  { id: "setup", label: "Setup" },
];
const metrics = [
  ["sf_compute_cpu_pct", "CPU usage (%)"],
  ["sf_compute_memory_pct", "Memory usage (%)"],
  ["sf_compute_memory_bytes", "Memory (bytes)"],
  ["sf_http_requests", "HTTP requests"],
  ["sf_http_5xx_pct", "HTTP 5xx (%)"],
  ["sf_http_latency_p95_ms", "HTTP p95 (ms)"],
  ["sf_db_connections_pct", "Database connections (%)"],
  ["sf_db_connections_active", "Active connections"],
  ["sf_cache_hit_pct", "Cache hits (%)"],
  ["sf_synthetic_ssl_days", "TLS days remaining"],
  ["sf_synthetic_ttfb_ms", "Probe latency (ms)"],
  ["custom", "Custom metric"],
];
const calculations = [
  ["avg", "Average"],
  ["max", "Maximum"],
  ["min", "Minimum"],
  ["sum", "Sum"],
  ["p95", "p95 across series"],
  ["rate", "Rate per second"],
];
const channels = [
  ["email", "Email"],
  ["slack", "Slack"],
  ["discord", "Discord"],
  ["pagerduty", "PagerDuty"],
  ["webhook", "Webhook"],
];

function Choice({
  label,
  value,
  choices,
  onChange,
}: {
  label: string;
  value: string;
  choices: string[][];
  onChange: (next: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} size="sm" className="min-w-0 rounded-lg">
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        {choices.map(([v, text]) => (
          <SelectItem key={v} value={v}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
const copy = async (value: string) => {
  try {
    await navigator.clipboard.writeText(value);
    toast.success("Copied to clipboard");
  } catch {
    toast.error("Select the text and copy it manually.");
  }
};

function Setup({ provider }: { provider: string }) {
  const [format, setFormat] = useState("agent");
  const base = CONSOLE_CONFIG.apiUrl + "/api/v1/ingest";
  const drain = ["coolify", "vercel", "render"].includes(provider)
    ? provider
    : provider === "cloudflare_dns"
      ? "cloudflare"
      : "generic";
  const snippets: Record<string, string> = {
    agent: `[{"container":"your-container","token":"<ingest-key>"}]`,
    otlp: `OTEL_EXPORTER_OTLP_ENDPOINT=${base}/otlp\nOTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf\nOTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20<ingest-key>`,
    prometheus: `remote_write:\n  - url: ${base}/prometheus\n    authorization:\n      credentials_file: /run/secrets/stepfield`,
    drain: `POST ${base}/logs/${drain}\nAuthorization: Bearer <ingest-key>\nContent-Type: application/x-ndjson`,
  };
  return (
    <div className="space-y-3">
      <div className="max-w-64">
        <Choice
          label="Collection method"
          value={format}
          onChange={setFormat}
          choices={[
            ["agent", "Docker host agent"],
            ["otlp", "OpenTelemetry"],
            ["prometheus", "Prometheus"],
            ["drain", "HTTP log drain"],
          ]}
        />
      </div>
      <p className="max-w-2xl text-xs/5 text-muted-foreground">
        {format === "agent"
          ? "Save this as agent-targets.local.json on the Docker host. Match the container name in CONTAINERS and start docker-compose.agent.yml. For local development set INGEST_URL to your reachable local API metrics endpoint."
          : format === "otlp"
            ? "Configure an instrumented service with these exporter settings. Keep the key on the server."
            : format === "prometheus"
              ? "Store the ingest key in the credentials file. Send only series for this service."
              : "Send this service’s logs as JSON or newline-delimited JSON. Use a relay if your provider cannot set the authorization header."}
      </p>
      <div className="flex items-start gap-2 rounded-lg bg-sf-inset p-3">
        <pre className="min-w-0 flex-1 font-mono text-xs/5 break-all whitespace-pre-wrap">
          {snippets[format]}
        </pre>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Copy configuration"
          onClick={() => void copy(snippets[format])}
        >
          <Copy className="size-4" />
        </Button>
      </div>
    </div>
  );
}

const initialQuery = (serviceId: string): ExplorerQuery => ({
  serviceId,
  tab: "metrics",
  metric: "sf_compute_cpu_pct",
  hours: 24,
  calculation: "avg",
});
export function ServiceMonitoring({
  orgId,
  projectId,
  services,
  onMap,
  trace,
}: {
  trace?: { serviceId: string; route: string };
  orgId: string;
  projectId: string;
  services: Service[];
  onMap: () => void;
}) {
  const items = services.filter((s) => s.kind !== "repo");
  const [selected, setSelected] = useState(trace?.serviceId ?? "");
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (trace) panel.current?.scrollIntoView({ block: "start" });
  }, [trace]);
  const service = items.find((s) => s.id === selected) ?? items[0];
  if (!service)
    return (
      <Card
        padding="compact"
        className="flex flex-wrap items-center justify-between gap-3 bg-sf-panel"
      >
        <div>
          <h2 className="text-[15px] font-medium">Service monitoring</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Map a running service to explore metrics and set up alerts.
          </p>
        </div>
        <Button size="sm" onClick={onMap}>
          Map service
        </Button>
      </Card>
    );
  return (
    <div ref={panel} className="@container min-w-0 scroll-mt-20">
      <ServicePanel
        key={service.id}
        orgId={orgId}
        projectId={projectId}
        services={items}
        service={service}
        select={setSelected}
        initialRoute={trace?.serviceId === service.id ? trace.route : undefined}
      />
    </div>
  );
}

function PinnedMetric({
  orgId,
  projectId,
  query,
}: {
  orgId: string;
  projectId: string;
  query: ExplorerQuery;
}) {
  const result = useQuery({
    queryKey: ["explorer", orgId, projectId, query],
    queryFn: () => api.explore(orgId, projectId, query),
    refetchInterval: 60000,
    staleTime: 30000,
  });
  if (result.isPending) return <Skeleton className="h-8 w-36" />;
  const series = result.data?.series;
  if (!series?.length)
    return (
      <span className="text-muted-foreground">{result.isError ? "Unavailable" : "No samples"}</span>
    );
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="text-muted-foreground">{query.hours}h</span>
      <div className="h-8 w-24" aria-hidden>
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <LineChart data={series.map(([, value]) => ({ value }))}>
            <Line
              dataKey="value"
              dot={series.length === 1}
              stroke="var(--accent)"
              strokeWidth={1.5}
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <span className="font-medium tabular-nums">
        {series.at(-1)![1].toLocaleString(undefined, { maximumSignificantDigits: 5 })}
      </span>
    </div>
  );
}

function ServicePanel({
  orgId,
  projectId,
  services,
  service,
  select,
  initialRoute,
}: {
  initialRoute?: string;
  orgId: string;
  projectId: string;
  services: Service[];
  service: Service;
  select: (id: string) => void;
}) {
  const client = useQueryClient();
  const [tab, setTab] = useState<Tab>(initialRoute ? "traces" : "metrics");
  const [draft, setDraft] = useState<ExplorerQuery>(() =>
    initialRoute
      ? { ...initialQuery(service.id), tab: "traces", route: initialRoute }
      : initialQuery(service.id),
  );
  const [query, setQuery] = useState(draft);
  const [custom, setCustom] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(query);
  const [dialog, setDialog] = useState<MonitorInput["kind"] | "remove" | null>(null);
  const [remove, setRemove] = useState<MonitorItem>();
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [channel, setChannel] = useState<AlertRule["channel"]>("email");
  const [comparison, setComparison] = useState<AlertRule["comparison"]>("above");
  const configKey = ["monitoring", orgId, projectId];
  const config = useQuery({
    queryKey: configKey,
    queryFn: () => api.monitors(orgId, projectId),
    refetchInterval: 60000,
  });
  const result = useQuery({
    queryKey: ["explorer", orgId, projectId, query],
    queryFn: () => api.explore(orgId, projectId, query),
    enabled: tab === query.tab,
    refetchInterval: tab === "metrics" ? 30000 : false,
  });
  const manageable = config.data?.canManage;
  const items = config.data?.items.filter((m) => m.serviceId === service.id) ?? [];
  const updating = tab === "setup" || tab === "alerts";
  const visible = items.filter(
    (m) => m.kind === (tab === "setup" ? "key" : tab === "alerts" ? "rule" : "view"),
  );
  const pinned =
    tab === "metrics" ? visible.filter((m) => m.query?.tab === "metrics").slice(0, 3) : [];
  const change = (patch: Partial<ExplorerQuery>) => setDraft((prev) => ({ ...prev, ...patch }));
  const apply = (next: ExplorerQuery) => {
    setDraft(next);
    setQuery(next);
    setTab(next.tab);
    setCustom(!metrics.some(([k]) => k === next.metric));
  };
  const switchTab = (next: Tab) => {
    if (next === "setup" || next === "alerts") setTab(next);
    else
      apply({
        ...initialQuery(service.id),
        hours: query.hours,
        tab: next,
        metric: query.metric,
        calculation: query.calculation,
      });
  };
  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const name = String(form.get("name") ?? "");
    setBusy(true);
    try {
      if (dialog === "remove" && remove) {
        await api.removeMonitor(orgId, projectId, remove.id);
        setDialog(null);
      } else {
        const base = { name, serviceId: service.id };
        const input: MonitorInput =
          dialog === "key"
            ? { ...base, kind: "key" }
            : dialog === "view"
              ? { ...base, kind: "view", query }
              : {
                  ...base,
                  kind: "rule",
                  destination: String(form.get("destination")),
                  rule: {
                    metric: query.metric,
                    calculation: query.calculation,
                    route: query.route,
                    channel,
                    comparison,
                    threshold: Number(form.get("threshold")),
                    minutes: Number(form.get("minutes")),
                  },
                };
        const response = await api.createMonitor(orgId, projectId, input);
        if (response.token) setSecret(response.token);
        else {
          setDialog(null);
          if (dialog === "rule") setTab("alerts");
        }
      }
      await client.invalidateQueries({ queryKey: configKey });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save changes.");
    } finally {
      setBusy(false);
    }
  };
  const openRemove = (item: MonitorItem) => {
    setRemove(item);
    setDialog("remove");
  };
  const threshold =
    query.metric === "sf_synthetic_ssl_days"
      ? 14
      : query.metric === "sf_http_5xx_pct"
        ? 2
        : query.metric.includes("latency")
          ? 2000
          : 85;
  const alert = () => {
    setComparison(query.metric === "sf_synthetic_ssl_days" ? "below" : "above");
    setDialog("rule");
  };
  return (
    <Card
      padding="compact"
      className="min-w-0 space-y-4 border-sf-line bg-sf-panel [&_input]:placeholder:text-muted-foreground [&_input]:rounded-lg"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <h2 className="text-[15px] font-medium tracking-[-0.01em]">Service monitoring</h2>
        <SegmentedTabs
          ariaLabel="Service monitoring"
          className="max-w-full [&_button]:px-2 @sm:[&_button]:px-3"
          items={tabs}
          value={tab}
          onValueChange={switchTab}
          size="sm"
        />
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div className="min-w-0 basis-full @lg:basis-52">
          <Choice
            label="Service"
            value={service.id}
            choices={services.map((s) => [s.id, s.name])}
            onChange={select}
          />
        </div>
        {updating ? (
          manageable && (
            <Button
              size="sm"
              className="ml-auto max-w-full"
              onClick={() => (tab === "setup" ? setDialog("key") : alert())}
            >
              {tab === "setup" ? "Create ingest key" : "New alert"}
            </Button>
          )
        ) : (
          <>
            <div className="min-w-0 basis-full @sm:flex-1 @lg:max-w-36">
              <Choice
                label="Time window"
                value={String(draft.hours)}
                choices={[
                  ["1", "Last hour"],
                  ["6", "Last 6 hours"],
                  ["24", "Last 24 hours"],
                  ["168", "Last 7 days"],
                ]}
                onChange={(v) => {
                  if (dirty) change({ hours: Number(v) });
                  else apply({ ...query, hours: Number(v) });
                }}
              />
            </div>
            <div className="ml-auto flex min-w-0 flex-wrap gap-1">
              {manageable && query.tab === "metrics" && (
                <Button size="sm" disabled={dirty} variant="secondary" onClick={alert}>
                  Create alert
                </Button>
              )}
              {manageable && (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={dirty}
                  title="Save view"
                  aria-label="Save view"
                  onClick={() => setDialog("view")}
                >
                  <Bookmark className="size-4" />
                </Button>
              )}
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Refresh results"
                disabled={result.isFetching}
                onClick={() => void result.refetch()}
              >
                <RefreshCw className="size-4" />
              </Button>
            </div>
          </>
        )}
      </div>
      {!updating && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!dirty && !draft.traceId) void result.refetch();
            else apply({ ...draft, traceId: undefined });
          }}
          className="grid min-w-0 grid-cols-1 gap-2 @sm:grid-cols-2 @3xl:flex @3xl:flex-wrap [&>*]:min-w-0 @3xl:[&>*]:flex-1"
        >
          {tab === "metrics" && (
            <>
              <Choice
                label="Metric"
                value={custom ? "custom" : draft.metric}
                choices={metrics}
                onChange={(metric) => {
                  setCustom(metric === "custom");
                  change({ metric: metric === "custom" ? "" : metric });
                }}
              />
              {custom && (
                <Input
                  size="sm"
                  aria-label="Custom metric"
                  required
                  placeholder="Metric name"
                  value={draft.metric}
                  onChange={(e) => change({ metric: e.target.value })}
                />
              )}
              {!["sf_http_5xx_pct", "sf_db_connections_pct"].includes(draft.metric) && (
                <Choice
                  label="Aggregation"
                  value={draft.calculation}
                  choices={calculations}
                  onChange={(v) => change({ calculation: v as ExplorerQuery["calculation"] })}
                />
              )}
            </>
          )}
          {tab === "logs" && (
            <>
              <Input
                size="sm"
                aria-label="Search logs"
                placeholder="Search logs"
                value={draft.search ?? ""}
                onChange={(e) => change({ search: e.target.value })}
              />
              <Input
                size="sm"
                aria-label="JSON field"
                placeholder="Field (reqId)"
                value={draft.field ?? ""}
                onChange={(e) => change({ field: e.target.value || undefined })}
              />
              <Input
                size="sm"
                aria-label="Field value"
                placeholder="Exact value"
                value={draft.value ?? ""}
                onChange={(e) => change({ value: e.target.value })}
              />
              <Input
                size="sm"
                aria-label="Minimum status"
                type="number"
                min={100}
                max={599}
                placeholder="Status ≥"
                value={draft.minStatus ?? ""}
                onChange={(e) =>
                  change({ minStatus: e.target.value ? Number(e.target.value) : undefined })
                }
              />
            </>
          )}
          {tab !== "logs" && (
            <Input
              size="sm"
              aria-label="Route pattern"
              placeholder="Route (optional)"
              value={draft.route ?? ""}
              onChange={(e) => change({ route: e.target.value || undefined })}
            />
          )}
          {tab !== "metrics" && (
            <Input
              size="sm"
              type="number"
              min={0}
              step="any"
              aria-label="Minimum duration in milliseconds"
              placeholder="Duration ≥ ms"
              value={draft.minDuration ?? ""}
              onChange={(e) =>
                change({ minDuration: e.target.value ? Number(e.target.value) : undefined })
              }
            />
          )}
          <div className="@3xl:flex-none!">
            <Button
              size="sm"
              variant={dirty ? "primary" : "secondary"}
              type="submit"
              className="w-full"
            >
              Run query
            </Button>
          </div>
        </form>
      )}
      {dirty && !updating && (
        <p className="text-xs text-muted-foreground">Run the query to apply your changes.</p>
      )}
      {config.isError && (
        <p className="text-xs text-status-alert">
          Monitoring settings are unavailable.{" "}
          <Button size="xs" variant="ghost" onClick={() => void config.refetch()}>
            Try again
          </Button>
        </p>
      )}
      {tab === "setup" && <Setup provider={service.provider} />}
      {updating && !manageable && config.data && (
        <p className="text-xs text-muted-foreground">
          Workspace admins and owners can manage alerts and ingest keys.
        </p>
      )}
      {!updating &&
        (result.isPending ? (
          <Skeleton className="h-44 w-full" />
        ) : result.isError ? (
          <p role="alert" className="text-[13px] text-status-alert">
            {result.error.message}
          </p>
        ) : (
          <MonitorResults
            result={result.data}
            query={query}
            services={services}
            selectTrace={(traceId) =>
              apply({
                ...query,
                tab: "traces",
                traceId,
              })
            }
            setup={() => setTab("setup")}
          />
        ))}
      {updating && !visible.length && !config.isPending && !config.isError && (
        <p className="text-xs text-muted-foreground">
          {tab === "setup"
            ? "No ingest keys for this service. Create one to start receiving data."
            : "No alert rules yet. Run a metric query, then create an alert from the results."}
        </p>
      )}
      {!!visible.length && (
        <div className="divide-y divide-sf-line border-t border-sf-line">
          {visible.map((m) => (
            <div key={m.id} className="flex min-w-0 flex-wrap items-center gap-2 pt-2 text-xs">
              {m.query ? (
                <Button
                  size="xs"
                  variant="ghost"
                  className="max-w-full"
                  onClick={() => apply(m.query!)}
                >
                  <Bookmark className="size-3.5" />
                  <span className="truncate">{m.name}</span>
                </Button>
              ) : (
                <span className="truncate font-medium">{m.name}</span>
              )}
              {m.query && pinned.includes(m) && (
                <PinnedMetric query={m.query} orgId={orgId} projectId={projectId} />
              )}
              {m.rule && (
                <span className="min-w-0 break-all text-muted-foreground">
                  {m.rule.metric} · {m.rule.comparison} {m.rule.threshold} for {m.rule.minutes} min
                  · {m.rule.channel}
                </span>
              )}
              {!m.query && (
                <span className="ml-auto text-muted-foreground">
                  {m.state.replaceAll("_", " ")}
                  {m.lastSeen ? " · " + new Date(m.lastSeen).toLocaleString() : ""}
                </span>
              )}
              {manageable && (
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={"Remove " + m.name}
                  onClick={() => openRemove(m)}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
      <Dialog
        open={!!dialog}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setDialog(null);
            setSecret("");
          }
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {secret
                ? "Copy your ingest key"
                : dialog === "key"
                  ? "Create ingest key"
                  : dialog === "rule"
                    ? "Create alert"
                    : dialog === "remove"
                      ? "Remove " + remove?.name + "?"
                      : "Save view"}
            </DialogTitle>
            <DialogDescription className="wrap-anywhere">
              {secret
                ? "This key will only appear once. Store it with the service’s secrets."
                : dialog === "remove"
                  ? "This takes effect immediately. A removed key stops accepting data."
                  : dialog === "key"
                    ? "Only allows telemetry uploads for " + service.name + "."
                    : dialog === "view" && query.tab === "metrics"
                      ? "The three most recent metric views show live charts for " +
                        service.name +
                        "."
                      : service.name +
                        " · " +
                        (dialog === "rule"
                          ? query.metric +
                            " · " +
                            query.calculation +
                            (query.route ? " · " + query.route : "")
                          : query.tab)}
            </DialogDescription>
          </DialogHeader>
          {secret ? (
            <div className="mt-4 space-y-3">
              <Input
                readOnly
                type="password"
                aria-label="New ingest key"
                value={secret}
                onFocus={(e) => e.target.select()}
              />
              <Button onClick={() => void copy(secret)}>Copy key</Button>
            </div>
          ) : (
            <form className="mt-4 space-y-3.5" onSubmit={onSubmit}>
              {dialog !== "remove" && (
                <div>
                  <Label className="mb-1.5" htmlFor="monitor-name">
                    Name
                  </Label>
                  <Input id="monitor-name" required name="name" maxLength={80} />
                </div>
              )}
              {dialog === "rule" && (
                <>
                  <Choice
                    label="Condition"
                    choices={[
                      ["above", "Above"],
                      ["below", "Below"],
                      ["anomaly", "Spike above baseline and threshold"],
                    ]}
                    value={comparison}
                    onChange={(v) => setComparison(v as AlertRule["comparison"])}
                  />
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <Label className="mb-1.5" htmlFor="limit">
                        Threshold
                      </Label>
                      <Input
                        id="limit"
                        name="threshold"
                        required
                        type="number"
                        step="any"
                        defaultValue={threshold}
                      />
                    </div>
                    <div>
                      <Label className="mb-1.5" htmlFor="minutes">
                        Minutes
                      </Label>
                      <Input
                        id="minutes"
                        type="number"
                        name="minutes"
                        min={1}
                        max={60}
                        defaultValue={5}
                        required
                      />
                    </div>
                  </div>
                  <Choice
                    label="Channel"
                    choices={channels}
                    value={channel}
                    onChange={(v) => setChannel(v as AlertRule["channel"])}
                  />
                  <div>
                    <Label className="mb-1.5" htmlFor="destination">
                      {channel === "email"
                        ? "Email address"
                        : channel === "pagerduty"
                          ? "Routing key"
                          : "HTTPS webhook URL"}
                    </Label>
                    <Input
                      key={channel}
                      id="destination"
                      type={channel === "email" ? "email" : "password"}
                      autoComplete="off"
                      name="destination"
                      required
                    />
                  </div>
                </>
              )}
              <DialogFooter>
                <Button
                  disabled={busy}
                  type="submit"
                  variant={dialog === "remove" ? "danger" : "primary"}
                >
                  {busy
                    ? "Saving…"
                    : dialog === "remove"
                      ? "Remove"
                      : dialog === "key"
                        ? "Create key"
                        : "Save"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
