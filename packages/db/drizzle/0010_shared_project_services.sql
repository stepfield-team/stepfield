-- Shared infrastructure support: allow a single discovered service (e.g. shared Postgres, Redis,
-- Inngest, Umami, DNS) to be mapped onto multiple projects simultaneously with independent board coordinates.
-- All statements are strictly idempotent for safe startup auto-migration.

CREATE TABLE IF NOT EXISTS "public"."project_services" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL,
  "project_id" text NOT NULL REFERENCES "public"."projects"("id") ON DELETE CASCADE,
  "service_id" text NOT NULL REFERENCES "public"."services"("id") ON DELETE CASCADE,
  "position_x" double precision,
  "position_y" double precision,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "project_services_project_service_uidx"
  ON "public"."project_services" ("project_id", "service_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "project_services_org_project_idx"
  ON "public"."project_services" ("organization_id", "project_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "project_services_org_service_idx"
  ON "public"."project_services" ("organization_id", "service_id");
--> statement-breakpoint
INSERT INTO "public"."project_services" (
  "id",
  "organization_id",
  "project_id",
  "service_id",
  "position_x",
  "position_y",
  "created_at",
  "updated_at"
)
SELECT
  'ps_' || md5("project_id" || ':' || "id"),
  "organization_id",
  "project_id",
  "id",
  "position_x",
  "position_y",
  "created_at",
  "updated_at"
FROM "public"."services"
WHERE "project_id" IS NOT NULL
ON CONFLICT ("project_id", "service_id") DO NOTHING;
