-- Idempotent composite indexes for telemetry spike reconciliation and per-service deploy lookups.
CREATE INDEX IF NOT EXISTS "deployments_org_service_started_idx"
  ON "public"."deployments" USING btree ("organization_id", "service_id", "started_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "incidents_org_source_status_idx"
  ON "public"."incidents" USING btree ("organization_id", "source", "status");
