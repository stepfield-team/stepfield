-- Phase 1 Production Intelligence: Per-endpoint log/provider APM buckets + read-only synthetic edge probes.
-- All statements use IF NOT EXISTS for safe idempotent startup auto-migration.

CREATE TABLE IF NOT EXISTS "public"."endpoint_metrics_buckets" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL,
  "project_id" text REFERENCES "public"."projects"("id") ON DELETE SET NULL,
  "service_id" text NOT NULL REFERENCES "public"."services"("id") ON DELETE CASCADE,
  "provider" text NOT NULL,
  "method" text DEFAULT 'GET' NOT NULL,
  "route_pattern" text NOT NULL,
  "repo_file_path" text,
  "bucket_start" timestamp with time zone NOT NULL,
  "request_count" integer DEFAULT 0 NOT NULL,
  "count_2xx" integer DEFAULT 0 NOT NULL,
  "count_4xx" integer DEFAULT 0 NOT NULL,
  "count_5xx" integer DEFAULT 0 NOT NULL,
  "p50_ms" double precision,
  "p95_ms" double precision,
  "p99_ms" double precision,
  "source" text DEFAULT 'log_apm' NOT NULL,
  "recorded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "endpoint_metrics_org_bucket_idx"
  ON "public"."endpoint_metrics_buckets" ("organization_id", "bucket_start");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "endpoint_metrics_project_bucket_idx"
  ON "public"."endpoint_metrics_buckets" ("project_id", "bucket_start");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "endpoint_metrics_svc_route_bucket_uidx"
  ON "public"."endpoint_metrics_buckets" ("service_id", "method", "route_pattern", "bucket_start");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "public"."synthetic_probes" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL,
  "project_id" text REFERENCES "public"."projects"("id") ON DELETE SET NULL,
  "service_id" text NOT NULL REFERENCES "public"."services"("id") ON DELETE CASCADE,
  "url" text NOT NULL,
  "status_code" integer,
  "ttfb_ms" integer,
  "ssl_days_remaining" integer,
  "ok" boolean DEFAULT true NOT NULL,
  "error_code" text,
  "checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "synthetic_probes_org_checked_idx"
  ON "public"."synthetic_probes" ("organization_id", "checked_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "synthetic_probes_project_checked_idx"
  ON "public"."synthetic_probes" ("project_id", "checked_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "synthetic_probes_svc_checked_idx"
  ON "public"."synthetic_probes" ("service_id", "checked_at");
