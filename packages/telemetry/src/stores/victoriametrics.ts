import type { NormalizedMetricPoint, TelemetryMetricName } from "../schema";

export interface VmSeriesResult {
  metric: Record<string, string>;
  values: Array<[number, number]>; // [timestampMs, numericValue]
}

export interface VictoriaMetricsStore {
  isConfigured(): boolean;
  ping(): Promise<boolean>;
  writeMetrics(points: readonly NormalizedMetricPoint[]): Promise<number>;
  queryInstant(promql: string): Promise<VmSeriesResult[]>;
  queryRange(
    promql: string,
    startMs: number,
    endMs: number,
    stepSeconds: number,
    strict?: boolean,
  ): Promise<VmSeriesResult[]>;
  buildScopedSelector(
    metric: TelemetryMetricName,
    orgId: string,
    serviceIds?: readonly string[],
  ): string;
}

export function escapePromLabel(val: string): string {
  return val.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "");
}

export function escapePromRegex(val: string): string {
  return val.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

class MetricsQueryError extends Error {
  constructor(readonly status: number) {
    super("Metrics query failed");
  }
}

function scopeLabels(orgId: string, serviceIds?: readonly string[]): string {
  const parts = [`org_id="${escapePromLabel(orgId)}"`];
  if (serviceIds && serviceIds.length > 0) {
    const regex = serviceIds.map((id) => escapePromRegex(id)).join("|");
    parts.push(`service_id=~"${escapePromLabel(regex)}"`);
  }
  return parts.join(",");
}

// Group only series with identical tenant, service, time and resolution scopes.
// Bound each response and keep the single-metric path for stores with lower limits.
export async function queryMetricRanges<K extends string>(
  vm: VictoriaMetricsStore | null,
  scope: {
    orgId: string;
    serviceIds?: readonly string[];
    startMs: number;
    endMs: number;
    stepSeconds: number;
  },
  metrics: Record<K, TelemetryMetricName>,
): Promise<Record<K, VmSeriesResult[]>> {
  const { orgId, serviceIds, startMs, endMs, stepSeconds } = scope;
  const keys = Object.keys(metrics) as K[];
  const byName = new Map<string, VmSeriesResult[]>();
  for (const key of keys) byName.set(metrics[key], []);
  const names = [...new Set(keys.map((key) => metrics[key]))];

  async function read(batch: TelemetryMetricName[]) {
    if (!vm || serviceIds?.length === 0) return;
    const pattern = escapePromLabel(batch.map(escapePromRegex).join("|"));
    const selector = `{__name__=~"${pattern}",${scopeLabels(orgId, serviceIds)}}`;
    try {
      const result = await vm.queryRange(selector, startMs, endMs, stepSeconds, true);
      const requested = new Set<string>(batch);
      if (result.every((row) => requested.has(row.metric.__name__))) {
        for (const row of result) byName.get(row.metric.__name__)!.push(row);
        return;
      }
    } catch (error) {
      // Only retry selector errors. Never amplify a timeout, outage or rate limit.
      if (!(error instanceof MetricsQueryError) || ![400, 422].includes(error.status)) return;
    }
    await Promise.all(
      batch.map(async (name) => {
        const single = vm.buildScopedSelector(name, orgId, serviceIds);
        byName.set(name, await vm.queryRange(single, startMs, endMs, stepSeconds).catch(() => []));
      }),
    );
  }

  const batches = [];
  for (let i = 0; i < names.length; i += 12) batches.push(read(names.slice(i, i + 12)));
  await Promise.all(batches);
  const output = {} as Record<K, VmSeriesResult[]>;
  for (const key of keys) output[key] = byName.get(metrics[key])!;
  return output;
}

/**
 * Formats canonical points into VictoriaMetrics native JSON-lines import payload
 * (`/api/v1/import`), grouping points with identical labelsets into compact arrays.
 */
export function serializeVictoriaMetricsJsonLines(
  points: readonly NormalizedMetricPoint[],
): string {
  const grouped = new Map<
    string,
    { metric: Record<string, string>; values: number[]; timestamps: number[] }
  >();

  for (const pt of points) {
    if (!Number.isFinite(pt.value) || !Number.isFinite(pt.timestampMs)) continue;
    const metricObj: Record<string, string> = {
      ...pt.labels.extra,
      __name__: pt.metric,
      org_id: pt.labels.org_id,
      project_id: pt.labels.project_id,
      service_id: pt.labels.service_id,
      provider: pt.labels.provider,
      service_kind: pt.labels.service_kind,
    };
    if (pt.labels.route_pattern) metricObj.route_pattern = pt.labels.route_pattern;
    if (pt.labels.method) metricObj.method = pt.labels.method;

    const key = JSON.stringify(metricObj);
    let entry = grouped.get(key);
    if (!entry) {
      entry = { metric: metricObj, values: [], timestamps: [] };
      grouped.set(key, entry);
    }
    entry.values.push(pt.value);
    entry.timestamps.push(Math.round(pt.timestampMs));
  }

  return Array.from(grouped.values())
    .map((row) => JSON.stringify(row))
    .join("\n");
}

export function createVictoriaMetricsStore(options: {
  url?: string;
  fetchImpl?: typeof fetch;
}): VictoriaMetricsStore {
  const baseUrl = (options.url ?? "").trim().replace(/\/+$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;

  function buildScopedSelector(
    metric: TelemetryMetricName,
    orgId: string,
    serviceIds?: readonly string[],
  ): string {
    return `${metric}{${scopeLabels(orgId, serviceIds)}}`;
  }

  return {
    isConfigured() {
      return baseUrl.length > 0;
    },

    async ping(): Promise<boolean> {
      if (!baseUrl) return false;
      try {
        const res = await fetchImpl(`${baseUrl}/health`, {
          signal: AbortSignal.timeout(2500),
        });
        return res.ok;
      } catch {
        return false;
      }
    },

    async writeMetrics(points: readonly NormalizedMetricPoint[]): Promise<number> {
      if (!baseUrl || points.length === 0) return 0;
      const body = serializeVictoriaMetricsJsonLines(points);
      if (!body) return 0;
      const res = await fetchImpl(`${baseUrl}/api/v1/import`, {
        method: "POST",
        headers: { "Content-Type": "application/x-ndjson" },
        body,
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`VictoriaMetrics write failed (${res.status}): ${text.slice(0, 200)}`);
      }
      return points.length;
    },

    async queryInstant(promql: string): Promise<VmSeriesResult[]> {
      if (!baseUrl) return [];
      const params = new URLSearchParams({ query: promql });
      const res = await fetchImpl(`${baseUrl}/api/v1/query?${params.toString()}`, {
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return [];
      const payload = (await res.json().catch(() => null)) as {
        status?: string;
        data?: {
          result?: Array<{
            metric?: Record<string, string>;
            value?: [number, string];
          }>;
        };
      } | null;
      if (payload?.status !== "success") return [];
      const out: VmSeriesResult[] = [];
      for (const item of payload.data?.result ?? []) {
        if (!item.value) continue;
        const val = Number(item.value[1]);
        if (!Number.isFinite(val)) continue;
        out.push({
          metric: item.metric ?? {},
          values: [[Math.round(item.value[0] * 1000), val]],
        });
      }
      return out;
    },

    async queryRange(
      promql: string,
      startMs: number,
      endMs: number,
      stepSeconds: number,
      strict = false,
    ): Promise<VmSeriesResult[]> {
      if (!baseUrl) return [];
      const params = new URLSearchParams({
        query: promql,
        start: String(Math.floor(startMs / 1000)),
        end: String(Math.ceil(endMs / 1000)),
        step: `${Math.max(60, Math.round(stepSeconds))}s`,
      });
      const res = await fetchImpl(`${baseUrl}/api/v1/query_range?${params.toString()}`, {
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok && strict) throw new MetricsQueryError(res.status);
      if (!res.ok) return [];
      const payload = (await res.json().catch(() => null)) as {
        status?: string;
        data?: {
          result?: Array<{
            metric?: Record<string, string>;
            values?: Array<[number, string]>;
          }>;
        };
      } | null;
      if (payload?.status !== "success") return [];
      const out: VmSeriesResult[] = [];
      for (const item of payload.data?.result ?? []) {
        const pts: Array<[number, number]> = [];
        for (const [sec, rawVal] of item.values ?? []) {
          const val = Number(rawVal);
          if (Number.isFinite(val)) pts.push([Math.round(sec * 1000), val]);
        }
        if (pts.length > 0) {
          out.push({ metric: item.metric ?? {}, values: pts });
        }
      }
      return out;
    },

    buildScopedSelector,
  };
}
