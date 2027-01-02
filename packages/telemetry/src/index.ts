import type { TelemetryEngineConfig } from "./schema";
import {
  createClickHouseStore,
  createVictoriaMetricsStore,
  type ClickHouseStore,
  type VictoriaMetricsStore,
} from "./stores/index";

export * from "./schema";
export * from "./ingest";
export * from "./wire";
export * from "./log-parser";
export * from "./normalizers";
export * from "./stores/index";
export * from "./detector";

export interface StepfieldTelemetryEngine {
  vm: VictoriaMetricsStore;
  clickhouse: ClickHouseStore;
  checkHealth(): Promise<{ metricsOnline: boolean; logsOnline: boolean }>;
}

export function createTelemetryEngine(
  config: TelemetryEngineConfig,
): StepfieldTelemetryEngine {
  const vm = createVictoriaMetricsStore({
    url: config.victoriaMetricsUrl,
    fetchImpl: config.fetchImpl,
  });
  const clickhouse = createClickHouseStore({
    url: config.clickhouseUrl,
    user: config.clickhouseUser,
    password: config.clickhousePassword,
    database: config.clickhouseDatabase,
    fetchImpl: config.fetchImpl,
  });

  let cachedHealth: { value: { metricsOnline: boolean; logsOnline: boolean }; expiresAt: number } | null = null;
  let inFlightHealth: Promise<{ metricsOnline: boolean; logsOnline: boolean }> | null = null;
  const HEALTH_TTL_MS = 20_000;

  return {
    vm,
    clickhouse,
    async checkHealth() {
      const now = Date.now();
      if (cachedHealth && now < cachedHealth.expiresAt) {
        return cachedHealth.value;
      }
      if (inFlightHealth) {
        return inFlightHealth;
      }
      inFlightHealth = Promise.all([vm.ping(), clickhouse.ping()])
        .then(([metricsOnline, logsOnline]) => {
          const value = { metricsOnline, logsOnline };
          cachedHealth = { value, expiresAt: Date.now() + HEALTH_TTL_MS };
          return value;
        })
        .finally(() => {
          inFlightHealth = null;
        });
      return inFlightHealth;
    },
  };
}
