ALTER TABLE "services" ADD COLUMN IF NOT EXISTS "provision_state" text DEFAULT 'linked' NOT NULL;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN IF NOT EXISTS "managed_by_stepfield" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN IF NOT EXISTS "position_x" double precision;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN IF NOT EXISTS "position_y" double precision;--> statement-breakpoint
ALTER TABLE "services" ADD COLUMN IF NOT EXISTS "config" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "service_edges" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" text NOT NULL,
	"source_service_id" text NOT NULL,
	"target_service_id" text NOT NULL,
	"edge_kind" text DEFAULT 'env_wire' NOT NULL,
	"env_mappings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "service_env_vars" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" text NOT NULL,
	"service_id" text NOT NULL,
	"key" text NOT NULL,
	"source_type" text DEFAULT 'literal' NOT NULL,
	"source_service_id" text,
	"source_output_key" text,
	"encrypted_value" text,
	"wrapped_dek" text,
	"kms_key_version" integer,
	"is_secret" boolean DEFAULT true NOT NULL,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "stack_deploy_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" text NOT NULL,
	"triggered_by_user_id" text,
	"trigger_source" text DEFAULT 'console_human' NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"plan" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error_message" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "stack_deploy_steps" (
	"id" text PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" text NOT NULL,
	"service_id" text NOT NULL,
	"provider" text NOT NULL,
	"stage" integer DEFAULT 0 NOT NULL,
	"step_order" integer DEFAULT 0 NOT NULL,
	"action" text DEFAULT 'deploy' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"summary" text,
	"encrypted_outputs" text,
	"wrapped_dek" text,
	"kms_key_version" integer,
	"external_resource_id" text,
	"external_deployment_id" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone
);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "analytics_snapshots" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" text,
	"service_id" text,
	"provider_connection_id" text,
	"provider" text NOT NULL,
	"category" text NOT NULL,
	"bucket_start" timestamp with time zone NOT NULL,
	"bucket_end" timestamp with time zone NOT NULL,
	"metrics" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "analytics_snapshots_unique_bucket" UNIQUE NULLS NOT DISTINCT("organization_id","provider","service_id","category","bucket_start")
);--> statement-breakpoint

ALTER TABLE "deployments" ADD COLUMN IF NOT EXISTS "stack_deploy_run_id" text;--> statement-breakpoint
ALTER TABLE "deployments" ADD COLUMN IF NOT EXISTS "origin" text DEFAULT 'github_repo' NOT NULL;--> statement-breakpoint
ALTER TABLE "deployments" ADD COLUMN IF NOT EXISTS "duration_ms" integer;--> statement-breakpoint
UPDATE "deployments" SET "origin" = 'legacy_unscoped' WHERE "project_id" IS NULL AND "origin" = 'github_repo';--> statement-breakpoint

ALTER TABLE "spend_snapshots" ADD COLUMN IF NOT EXISTS "project_id" text;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "service_edges" ADD CONSTRAINT "service_edges_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "service_edges" ADD CONSTRAINT "service_edges_source_service_id_services_id_fk" FOREIGN KEY ("source_service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "service_edges" ADD CONSTRAINT "service_edges_target_service_id_services_id_fk" FOREIGN KEY ("target_service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "service_env_vars" ADD CONSTRAINT "service_env_vars_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "service_env_vars" ADD CONSTRAINT "service_env_vars_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "service_env_vars" ADD CONSTRAINT "service_env_vars_source_service_id_services_id_fk" FOREIGN KEY ("source_service_id") REFERENCES "public"."services"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "stack_deploy_runs" ADD CONSTRAINT "stack_deploy_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "stack_deploy_steps" ADD CONSTRAINT "stack_deploy_steps_run_id_stack_deploy_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."stack_deploy_runs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "stack_deploy_steps" ADD CONSTRAINT "stack_deploy_steps_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "stack_deploy_steps" ADD CONSTRAINT "stack_deploy_steps_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint

DO $$ BEGIN
  ALTER TABLE "deployments" ADD CONSTRAINT "deployments_stack_deploy_run_id_stack_deploy_runs_id_fk" FOREIGN KEY ("stack_deploy_run_id") REFERENCES "public"."stack_deploy_runs"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "spend_snapshots" ADD CONSTRAINT "spend_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "analytics_snapshots" ADD CONSTRAINT "analytics_snapshots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "analytics_snapshots" ADD CONSTRAINT "analytics_snapshots_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "analytics_snapshots" ADD CONSTRAINT "analytics_snapshots_provider_connection_id_provider_connections_id_fk" FOREIGN KEY ("provider_connection_id") REFERENCES "public"."provider_connections"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "service_edges_org_project_idx" ON "service_edges" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "service_edges_project_src_tgt_kind_uidx" ON "service_edges" USING btree ("project_id","source_service_id","target_service_id","edge_kind");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_env_vars_org_project_idx" ON "service_env_vars" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "service_env_vars_service_key_uidx" ON "service_env_vars" USING btree ("service_id","key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stack_deploy_runs_org_project_idx" ON "stack_deploy_runs" USING btree ("organization_id","project_id","started_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stack_deploy_steps_run_idx" ON "stack_deploy_steps" USING btree ("run_id","stage","step_order");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deployments_org_origin_started_idx" ON "deployments" USING btree ("organization_id","origin","started_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "spend_snapshots_project_period_idx" ON "spend_snapshots" USING btree ("project_id","period_start");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "analytics_snapshots_org_cat_bucket_idx" ON "analytics_snapshots" USING btree ("organization_id","category","bucket_start");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "analytics_snapshots_project_cat_bucket_idx" ON "analytics_snapshots" USING btree ("project_id","category","bucket_start");
