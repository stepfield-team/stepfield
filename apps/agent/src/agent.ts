import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import pg from "pg";
import { Redis } from "ioredis";

interface Target {
  container: string;
  token: string;
  postgres?: string;
  pgbouncer?: string;
  redis?: string;
}
type Metrics = Record<string, number>;
const targets = JSON.parse(await readFile("/run/secrets/targets", "utf8")) as Target[];
const endpoint = new URL(
  process.env.INGEST_URL ?? "https://api.stepfield.dev/api/v1/ingest/otlp/v1/metrics",
);
if (
  endpoint.protocol !== "https:" &&
  !["localhost", "127.0.0.1", "host.docker.internal"].includes(endpoint.hostname)
)
  throw new Error("HTTPS required");
if (!targets.length || targets.some((t) => !/^sf_ingest_[\w-]{43}$/.test(t.token)))
  throw new Error("Invalid target file");

async function postgres(url: string, out: Metrics) {
  const client = new pg.Client({
    connectionString: url,
    connectionTimeoutMillis: 4000,
    statement_timeout: 4000,
  });
  try {
    await client.connect();
    await client.query("BEGIN READ ONLY");
    const row = (
      await client.query(`SELECT numbackends AS sf_db_connections_active,
      current_setting('max_connections')::int AS sf_db_connections_max,
      pg_database_size(current_database())::bigint AS sf_db_storage_bytes,
      xact_commit + xact_rollback AS sf_db_xact_total,
      deadlocks AS sf_db_deadlocks,100.0*blks_hit/nullif(blks_hit+blks_read,0) AS sf_db_cache_hit_pct,
      (SELECT count(*) FROM pg_locks WHERE NOT granted AND database=datid) AS sf_db_lock_waits,
      (SELECT sum(n_dead_tup) FROM pg_stat_user_tables) AS sf_db_dead_tuples,
      (SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND state='active'
        AND query_start<now()-interval '2 seconds') AS sf_db_slow_queries
      FROM pg_stat_database WHERE datname=current_database()`)
    ).rows[0];
    for (const [key, v] of Object.entries(row)) if (v !== null) out[key] = Number(v);
    if (
      (await client.query("SELECT to_regclass('public.pg_stat_statements') AS installed")).rows[0]
        ?.installed
    ) {
      const r = (
        await client.query(
          "SELECT max(mean_exec_time) AS slowest FROM public.pg_stat_statements WHERE dbid=(SELECT oid FROM pg_database WHERE datname=current_database())",
        )
      ).rows[0];
      if (r?.slowest != null) out.sf_db_slowest_mean_ms = Number(r.slowest);
    }
  } finally {
    await client.end();
  }
}
async function pgbouncerStats(url: string, out: Metrics) {
  const client = new pg.Client({
    connectionString: url,
    connectionTimeoutMillis: 4000,
    statement_timeout: 4000,
  });
  try {
    await client.connect();
    const pools = (await client.query("SHOW POOLS")).rows as Array<Record<string, unknown>>;
    let clActive = 0;
    let clWaiting = 0;
    let svActive = 0;
    let svIdle = 0;
    let maxWaitSec = 0;
    for (const p of pools) {
      if (String(p.database ?? "") === "pgbouncer") continue;
      clActive += Number(p.cl_active ?? 0);
      clWaiting += Number(p.cl_waiting ?? 0);
      svActive += Number(p.sv_active ?? 0);
      svIdle += Number(p.sv_idle ?? 0);
      maxWaitSec = Math.max(maxWaitSec, Number(p.maxwait ?? 0) + Number(p.maxwait_us ?? 0) / 1e6);
    }
    out.sf_pool_clients_active = clActive;
    out.sf_pool_clients_waiting = clWaiting;
    out.sf_pool_servers_active = svActive;
    out.sf_pool_servers_idle = svIdle;
    out.sf_pool_max_wait_ms = Math.round(maxWaitSec * 1000);

    const stats = (await client.query("SHOW STATS")).rows as Array<Record<string, unknown>>;
    let totalXact = 0;
    let totalQueries = 0;
    let avgQueryUs = 0;
    let avgWaitUs = 0;
    let statCount = 0;
    for (const s of stats) {
      if (String(s.database ?? "") === "pgbouncer") continue;
      totalXact += Number(s.total_xact_count ?? 0);
      totalQueries += Number(s.total_query_count ?? 0);
      avgQueryUs = Math.max(avgQueryUs, Number(s.avg_query_time ?? 0));
      avgWaitUs = Math.max(avgWaitUs, Number(s.avg_wait_time ?? 0));
      statCount++;
    }
    if (statCount > 0) {
      out.sf_pool_xact_total = totalXact;
      out.sf_pool_query_total = totalQueries;
      out.sf_pool_avg_query_ms = Number((avgQueryUs / 1000).toFixed(2));
      out.sf_pool_avg_wait_ms = Number((avgWaitUs / 1000).toFixed(2));
    }
  } finally {
    await client.end();
  }
}
async function redisInfo(url: string, out: Metrics) {
  const client = new Redis(url, {
    lazyConnect: true,
    connectTimeout: 4000,
    commandTimeout: 4000,
    enableReadyCheck: false,
    retryStrategy: () => null,
  });
  client.on("error", () => {});
  try {
    await client.connect();
    const start = performance.now();
    const info = await client.info();
    out.sf_cache_info_latency_ms = performance.now() - start;
    const data = Object.fromEntries(info.split("\r\n").map((line) => line.split(":")));
    for (const [key, metric] of Object.entries({
      evicted_keys: "evictions",
      used_memory: "memory_bytes",
      maxmemory: "memory_limit_bytes",
      connected_clients: "connections_active",
      instantaneous_ops_per_sec: "ops",
      keyspace_hits: "hits",
      keyspace_misses: "misses",
    })) {
      if (data[key] !== undefined && Number(data[key]) > 0) {
        out["sf_cache_" + metric] = Number(data[key]);
      }
    }
    let totalKeys = 0;
    for (const [key, val] of Object.entries(data)) {
      if (/^db\d+$/.test(key) && typeof val === "string") {
        const m = val.match(/keys=(\d+)/);
        if (m) totalKeys += Number(m[1]);
      }
    }
    if (totalKeys > 0) out.sf_cache_keys_total = totalKeys;
    if (out.sf_cache_hits + out.sf_cache_misses > 0)
      out.sf_cache_hit_pct = (100 * out.sf_cache_hits) / (out.sf_cache_hits + out.sf_cache_misses);
  } finally {
    client.disconnect();
  }
}
let last = 0;
for (;;) {
  try {
    const { time, data } = JSON.parse(await readFile("/metrics/current.json", "utf8")) as {
      time: number;
      data: Record<string, Metrics>;
    };
    if (time > last && Date.now() - time < 60000) {
      const results = await Promise.allSettled(
        targets.map(async (t) => {
          const out = data[t.container];
          if (!out) {
            console.warn("No current statistics for", t.container);
            return;
          }
          if (t.postgres)
            await postgres(t.postgres, out).catch(() =>
              console.warn("Postgres observer unavailable", t.container),
            );
          if (t.pgbouncer)
            await pgbouncerStats(t.pgbouncer, out).catch(() =>
              console.warn("PgBouncer observer unavailable", t.container),
            );
          if (t.redis)
            await redisInfo(t.redis, out).catch(() =>
              console.warn("Redis observer unavailable", t.container),
            );
          const metrics = Object.entries(out)
            .filter(([, n]) => Number.isFinite(n))
            .map(([name, asDouble]) => ({
              name,
              gauge: { dataPoints: [{ timeUnixNano: String(time) + "000000", asDouble }] },
            }));
          const body = JSON.stringify({ resourceMetrics: [{ scopeMetrics: [{ metrics }] }] });
          for (let attempt = 0; attempt < 3; attempt++) {
            const res = await fetch(endpoint, {
              method: "POST",
              headers: { Authorization: "Bearer " + t.token, "Content-Type": "application/json" },
              body,
              redirect: "error",
              signal: AbortSignal.timeout(8000),
            }).catch(() => null);
            if (res?.ok) return;
            if (res && res.status !== 429 && res.status < 500) break;
            await sleep(1000 * (attempt + 1));
          }
          throw new Error("Export failed");
        }),
      );
      if (results.some((r) => r.status === "rejected"))
        console.warn("One or more telemetry exports failed");
      last = time;
    }
  } catch {
    console.warn("Waiting for a fresh Docker snapshot");
  }
  await sleep(3000);
}
