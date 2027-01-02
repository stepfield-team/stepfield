-- Idempotent composite & partial indexes for high-traffic multi-tenant webhooks,
-- polling sweeps, telemetry reconciliation, spend lookups, and audit/project listings.
CREATE INDEX IF NOT EXISTS "provider_connections_provider_status_idx"
  ON "public"."provider_connections" USING btree ("provider", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "provider_connections_status_idx"
  ON "public"."provider_connections" USING btree ("status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deployments_org_inflight_status_idx"
  ON "public"."deployments" USING btree ("organization_id", "status")
  WHERE "status" IN ('building', 'queued');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "services_provider_external_idx"
  ON "public"."services" USING btree ("provider", "external_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "services_org_conn_idx"
  ON "public"."services" USING btree ("organization_id", "provider_connection_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "services_org_last_seen_idx"
  ON "public"."services" USING btree ("organization_id", "last_seen_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "incidents_org_svc_source_status_idx"
  ON "public"."incidents" USING btree ("organization_id", "service_id", "source", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "incidents_org_deployment_idx"
  ON "public"."incidents" USING btree ("organization_id", "deployment_id")
  WHERE "deployment_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "spend_snapshots_org_period_recorded_idx"
  ON "public"."spend_snapshots" USING btree ("organization_id", "period_end", "recorded_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "telemetry_monitors_org_kind_idx"
  ON "public"."telemetry_monitors" USING btree ("organization_id", "kind");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_events_org_actor_type_created_idx"
  ON "audit"."audit_events" USING btree ("organization_id", "actor_type", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "projects_org_status_updated_idx"
  ON "public"."projects" USING btree ("organization_id", "status", "updated_at" DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "projects_repo_full_name_idx"
  ON "public"."projects" USING btree ("repo_full_name")
  WHERE "repo_full_name" IS NOT NULL;
