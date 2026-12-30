type Counter = { total_usage?: number };
type Cpu = { cpu_usage?: Counter; system_cpu_usage?: number; online_cpus?: number };
export interface Stats {
  cpu_stats?: Cpu;
  precpu_stats?: Cpu;
  memory_stats?: {
    usage?: number;
    limit?: number;
    stats?: { inactive_file?: number; total_inactive_file?: number };
  };
  networks?: Record<string, { rx_bytes: number; tx_bytes: number }>;
  blkio_stats?: { io_service_bytes_recursive?: { op: string; value: number }[] | null };
}
export function containerMetrics(s: Stats, previous: Stats | undefined, seconds: number) {
  const out: Record<string, number> = {};
  const cpu = s.cpu_stats,
    old = previous?.cpu_stats ?? s.precpu_stats;
  const used = Number(cpu?.cpu_usage?.total_usage) - Number(old?.cpu_usage?.total_usage);
  const system = Number(cpu?.system_cpu_usage) - Number(old?.system_cpu_usage);
  if (used >= 0 && system > 0)
    out.sf_compute_cpu_pct = ((100 * used) / system) * (cpu?.online_cpus ?? 1);
  const mem = s.memory_stats;
  if (mem?.usage !== undefined) {
    const bytes = Math.max(
      0,
      mem.usage - (mem.stats?.total_inactive_file ?? mem.stats?.inactive_file ?? 0),
    );
    out.sf_compute_memory_bytes = bytes;
    if (mem.limit) {
      out.sf_compute_memory_limit_bytes = mem.limit;
      out.sf_compute_memory_pct = (100 * bytes) / mem.limit;
    }
  }
  const rate = (metric: string, n: number, prev: number) => {
    if (seconds > 0 && n >= prev) out[metric] = (n - prev) / seconds;
  };
  if (previous?.networks && s.networks) {
    for (const key of ["rx_bytes", "tx_bytes"] as const) {
      const total = (v: Stats) =>
        Object.values(v.networks ?? {}).reduce((n, item) => n + item[key], 0);
      rate("sf_compute_network_" + key.slice(0, 2) + "_bps", total(s), total(previous));
    }
  }
  if (
    previous?.blkio_stats?.io_service_bytes_recursive &&
    s.blkio_stats?.io_service_bytes_recursive
  ) {
    for (const op of ["read", "write"]) {
      const total = (v: Stats) =>
        (v.blkio_stats?.io_service_bytes_recursive ?? []).reduce(
          (n, item) => n + (item.op.toLowerCase() === op ? item.value : 0),
          0,
        );
      rate("sf_compute_disk_" + op + "_bytes_per_second", total(s), total(previous));
    }
  }
  return out;
}
