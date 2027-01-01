// Run with pnpm --filter @stepfield/api bench:overview after starting local infrastructure.
// Read only. Compare both computations on the same workspace without exposing customer data.
import { performance } from "node:perf_hooks";
import { createStepfieldRedis } from "@stepfield/auth/redis";
import { createDb } from "@stepfield/db/client";
import { createTelemetryEngine } from "@stepfield/telemetry";
import { computeAnalyticsSummary, computeOverviewPulse } from "../src/routes/analytics.ts";

const env = process.env;
for (const key of ["DATABASE_URL", "REDIS_URL", "VICTORIA_METRICS_URL", "CLICKHOUSE_URL"]) {
  if (!env[key] || !["127.0.0.1", "localhost", "[::1]"].includes(new URL(env[key]).hostname)) {
    throw new Error(`Expected a local ${key} for this benchmark`);
  }
}
const db = createDb({ connectionString: env.DATABASE_URL });
const redis = createStepfieldRedis(env.REDIS_URL);
let requests = 0;
const telemetry = createTelemetryEngine({
  victoriaMetricsUrl: env.VICTORIA_METRICS_URL,
  clickhouseUrl: env.CLICKHOUSE_URL,
  clickhouseUser: env.CLICKHOUSE_USER,
  clickhousePassword: env.CLICKHOUSE_PASSWORD,
  clickhouseDatabase: env.CLICKHOUSE_DATABASE,
  fetchImpl: (...args) => {
    requests++;
    return fetch(...args);
  },
});
const api = { db: db.db, redis, telemetry };

try {
  const { rows } = await db.pool.query("select id from auth.organization order by id limit 1");
  if (!rows.length) throw new Error("Create a local workspace before benchmarking");
  const org = rows[0].id;
  const health = await telemetry.checkHealth();
  if (!health.metricsOnline || !health.logsOnline) throw new Error("Local telemetry unavailable");
  const tasks = {
    summary: () => computeAnalyticsSummary(api, org, "7d", null),
    overview: () => computeOverviewPulse(api, org, null),
  };
  const runs = { summary: [], overview: [] };
  for (let i = 0; i < 14; i++) {
    const order = Object.keys(tasks);
    if (i % 2) order.reverse();
    for (const key of order) {
      requests = 0;
      const start = performance.now();
      const json = JSON.stringify(await tasks[key]());
      const ms = performance.now() - start;
      if (i) runs[key].push({ ms, requests, bytes: Buffer.byteLength(json) });
    }
  }
  for (const [name, samples] of Object.entries(runs)) {
    const median = samples.sort((a, b) => a.ms - b.ms)[Math.floor(samples.length / 2)];
    console.log(name, { ...median, ms: Number(median.ms.toFixed(2)) });
  }
} finally {
  await Promise.allSettled([db.close(), redis.quit()]);
}
