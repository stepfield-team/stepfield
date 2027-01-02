import { createHash } from "node:crypto";
import { seriesQuery, type AlertRule } from "@stepfield/contracts";
import { escapePromLabel } from "@stepfield/telemetry";

export const ingestDigest = (token: string) => createHash("sha256").update(token).digest("hex");

export function metricExpression(orgId: string, serviceId: string, query: unknown): string {
  // Construct a single selector. Never pass a client-provided expression to a shared store.
  const q = seriesQuery.parse(query);
  const labels = [
    `org_id="${escapePromLabel(orgId)}"`,
    `service_id="${escapePromLabel(serviceId)}"`,
  ];
  if (q.route) labels.push(`route_pattern="${escapePromLabel(q.route)}"`);
  if (q.method) labels.push(`method="${q.method}"`);
  const select = (name: string) => `${name}{${labels.join(",")}}`;
  if (
    q.metric === "sf_http_5xx_pct" ||
    q.metric === "sf_db_connections_pct" ||
    q.metric === "sf_cache_memory_pct"
  ) {
    const [n, d] =
      q.metric === "sf_http_5xx_pct"
        ? ["sf_http_5xx", "sf_http_requests"]
        : q.metric === "sf_db_connections_pct"
          ? ["sf_db_connections_active", "sf_db_connections_max"]
          : ["sf_cache_memory_bytes", "sf_cache_memory_limit_bytes"];
    return `100 * sum(${select(n)}) / clamp_min(sum(${select(d)}), 1)`;
  }
  if (q.metric === "sf_jobs_fail_rate_pct") {
    return `100 * sum(${select("sf_jobs_failed")}) / clamp_min(sum(${select("sf_jobs_completed")}) + sum(${select("sf_jobs_failed")}), 1)`;
  }
  const s = select(q.metric);
  if (q.calculation === "rate") return `sum(rate(${s}[5m]))`;
  if (q.calculation === "p95") return `quantile(0.95, ${s})`;
  return `${q.calculation}(${s})`;
}

// Require consecutive one-minute evaluations. Missing/stale data never implies recovery.
export function evaluateRule(
  rule: AlertRule,
  samples: [number, number][],
  now: number,
): "firing" | "resolved" | "pending" | "unknown" {
  const window = samples.slice(-rule.minutes);
  if (!window.length || now - window.at(-1)![0] > 90_000) return "unknown";
  const history = samples.slice(0, -rule.minutes).map((p) => p[1]);
  const median = (vs: number[]) => [...vs].sort((a, b) => a - b)[Math.floor(vs.length / 2)];
  if (rule.comparison === "anomaly" && history.length < 10) return "unknown";
  const base = median(history);
  const threshold =
    rule.comparison === "anomaly"
      ? Math.max(
          rule.threshold,
          base +
            Math.max(Math.abs(base) * 0.25, 3.5 * median(history.map((x) => Math.abs(x - base)))),
        )
      : rule.threshold;
  const breached = (v: number) => (rule.comparison === "below" ? v < threshold : v > threshold);
  if (!breached(window.at(-1)![1])) return "resolved";
  if (
    window.length !== rule.minutes ||
    window.some(([t, v], i) => !breached(v) || (i > 0 && t - window[i - 1][0] > 65_000))
  )
    return "pending";
  return "firing";
}
