-- Drop legacy Postgres JSONB metric & endpoint rollup tables superseded by
-- self-hosted VictoriaMetrics (time-series metrics) and ClickHouse (logs & route events).
DROP TABLE IF EXISTS "public"."endpoint_metrics_buckets";
DROP TABLE IF EXISTS "public"."analytics_snapshots";
