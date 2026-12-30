-- Deleting a project mapping revokes its keys, views and alert destinations.
CREATE TABLE IF NOT EXISTS "public"."telemetry_monitors" (
  "id" text PRIMARY KEY,
  "organization_id" text NOT NULL,
  "link_id" text NOT NULL REFERENCES "public"."project_services"("id") ON DELETE CASCADE,
  "kind" text NOT NULL CHECK ("kind" IN ('key', 'view', 'rule')),
  "name" text NOT NULL,
  "config" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "key_hash" text,
  "destination" jsonb,
  "state" text NOT NULL DEFAULT 'ready',
  "last_seen" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "telemetry_monitor_key_hash_idx" ON "telemetry_monitors" ("key_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "telemetry_monitor_org_link_idx" ON "telemetry_monitors" ("organization_id","link_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "telemetry_monitor_kind_idx" ON "telemetry_monitors" ("kind");
