import assert from "node:assert/strict";
import test from "node:test";
import { containerMetrics } from "./stats.js";

test("agent computes CPU from deltas, subtracts cache and skips reset counters", () => {
  const prev = {
    cpu_stats: { cpu_usage: { total_usage: 10 }, system_cpu_usage: 50 },
    networks: { eth0: { rx_bytes: 300, tx_bytes: 100 } },
  };
  const stats = {
    cpu_stats: { cpu_usage: { total_usage: 20 }, system_cpu_usage: 150, online_cpus: 2 },
    memory_stats: { usage: 100, limit: 180, stats: { inactive_file: 10 } },
    networks: { eth0: { rx_bytes: 100, tx_bytes: 400 } },
  };
  const m = containerMetrics(stats, prev, 15);
  assert.equal(m.sf_compute_cpu_pct, 20);
  assert.equal(m.sf_compute_memory_pct, 50);
  assert.equal(m.sf_compute_network_tx_bps, 20);
  assert(!("sf_compute_network_rx_bps" in m));
  assert(!("sf_compute_cpu_pct" in containerMetrics(stats, undefined, 0)));
});
