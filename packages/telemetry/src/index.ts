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

  return {
    vm,
    clickhouse,
    async checkHealth() {
      const [metricsOnline, logsOnline] = await Promise.all([
        vm.ping(),
        clickhouse.ping(),
      ]);
      return { metricsOnline, logsOnline };
    },
  };
}
