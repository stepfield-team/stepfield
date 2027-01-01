import type { AnalyticsSummary, Deployment, Service } from "@stepfield/contracts";

const layers: Record<Exclude<ProjectView, "overview">, readonly Service["kind"][]> = {
  api: ["api", "proxy", "fullstack"],
  frontend: ["frontend", "fullstack", "dns"],
  database: ["database", "db_proxy"],
  cache: ["cache"],
  jobs: ["worker", "queue"],
};

export type ProjectView = "overview" | "api" | "frontend" | "database" | "cache" | "jobs";

export function matchesView(view: ProjectView, kind: Service["kind"]) {
  return view === "overview" ? kind !== "repo" : layers[view].includes(kind);
}

const layerNames = Object.keys(layers) as (keyof typeof layers)[];

export function projectViews(services: readonly Service[]) {
  const views = new Set<ProjectView>(["overview"]);
  for (const view of layerNames) {
    if (services.some((s) => matchesView(view, s.kind))) views.add(view);
  }
  return views;
}

export const releaseLabels: Record<Deployment["status"], string> = {
  ready: "Deployed",
  error: "Failed",
  queued: "Queued",
  building: "Building",
  rolled_back: "Rolled back",
  canceled: "Canceled",
};

export function latestRelease(items: Deployment[]) {
  return items.find(
    (item) =>
      item.provider !== "inngest" &&
      item.provider !== "trigger_dev" &&
      item.origin !== "legacy_unscoped",
  );
}

const LONG_LIVED_ROUTE_RE =
  /(?:^|\/)(?:inngest|stream|sse|events|ws|websocket|mcp)(?:$|\/)/i;

export function serviceRows(services: Service[], summary?: AnalyticsSummary) {
  const signals = new Set<string>();
  for (const c of summary?.containers ?? []) {
    if (
      [c.cpuPct, c.memoryPct, c.memoryBytes, c.diskPct, c.activeConnections, c.networkRxBps].some(
        (v) => v != null,
      )
    )
      signals.add(c.serviceId);
  }
  for (const d of summary?.database.services ?? []) {
    if (
      [d.storageBytes, d.activeConnections, d.computeHoursUsed, d.cpuPct, d.cacheHitRatioPct].some(
        (v) => v != null,
      )
    )
      signals.add(d.serviceId);
  }
  for (const c of summary?.cache.services ?? []) {
    if ([c.hitRatioPct, c.throughputOps, c.memoryBytes, c.monthlyRequests].some((v) => v != null))
      signals.add(c.serviceId);
  }
  const probes = new Map(summary?.synthetic.probes.map((p) => [p.serviceId, p]));
  const regressions = new Map<string, AnalyticsSummary["httpApi"]["endpoints"][number]>();
  for (const ep of summary?.httpApi.endpoints ?? []) {
    signals.add(ep.serviceId);
    const ignoreLongLived = LONG_LIVED_ROUTE_RE.test(ep.routePattern) && ep.count5xx < 3;
    if (ep.isRegressed && !ignoreLongLived && !regressions.has(ep.serviceId)) {
      regressions.set(ep.serviceId, ep);
    }
  }
  const spikes = new Map<string, AnalyticsSummary["activeSpikes"][number]>();
  for (const spike of summary?.activeSpikes ?? []) {
    if (!spikes.has(spike.serviceId) || spike.severity === "critical")
      spikes.set(spike.serviceId, spike);
  }
  return services
    .filter((s) => s.kind !== "repo")
    .map((service) => {
      const { id, kind, status } = service;
      const view = layerNames.find((layer) => matchesView(layer, kind));
      const probe = probes.get(id);
      const spike = spikes.get(id);
      const regression = regressions.get(id);
      const measured = signals.has(id) || !!probe;
      const health =
        status === "down"
          ? "Down"
          : probe && !probe.ok
            ? "Check failed"
            : regression
              ? "Slow responses"
              : spike
                ? "Metric alert"
                : status === "degraded"
                  ? "Degraded"
                  : status === "healthy" || probe?.ok
                    ? "Healthy"
                    : measured
                      ? "Reporting"
                      : "No metrics";
      const priority =
        health === "Down" || health === "Check failed" || spike?.severity === "critical"
          ? 3
          : regression || spike || status === "degraded"
            ? 2
            : health === "No metrics"
              ? 1
              : 0;
      return { service, kind, view, health, priority, spike, regression };
    });
}
