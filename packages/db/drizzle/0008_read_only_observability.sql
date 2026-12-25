-- 0008_read_only_observability.sql
-- Transitions Stepfield to a strictly read-only production intelligence & analytics platform.
-- Safely removes write/deploy/env-vault/approval tables and columns using idempotent DDL.

DELETE FROM "public"."services" WHERE "external_id" LIKE 'draft:%';
--> statement-breakpoint
UPDATE "public"."service_edges" SET "edge_kind" = 'connects' WHERE "edge_kind" = 'env_wire';
--> statement-breakpoint
UPDATE "public"."deployments" SET "origin" = 'provider_sync' WHERE "origin" = 'stepfield';
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."service_env_vars" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."stack_deploy_steps" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."stack_deploy_runs" CASCADE;
--> statement-breakpoint
DROP TABLE IF EXISTS "public"."approval_requests" CASCADE;
--> statement-breakpoint
ALTER TABLE "public"."services" DROP COLUMN IF EXISTS "provision_state";
--> statement-breakpoint
ALTER TABLE "public"."services" DROP COLUMN IF EXISTS "managed_by_stepfield";
--> statement-breakpoint
ALTER TABLE "public"."service_edges" DROP COLUMN IF EXISTS "env_mappings";
--> statement-breakpoint
ALTER TABLE "public"."service_edges" ALTER COLUMN "edge_kind" SET DEFAULT 'connects';
--> statement-breakpoint
ALTER TABLE "public"."deployments" DROP COLUMN IF EXISTS "stack_deploy_run_id";
--> statement-breakpoint
ALTER TABLE "public"."agent_policies" DROP COLUMN IF EXISTS "require_approval_for_mutations";
--> statement-breakpoint
UPDATE "public"."agent_policies"
SET
  "name" = CASE
    WHEN "name" = 'Default Read-First Policy' THEN 'Default Read-Only Policy'
    ELSE "name"
  END,
  "allowed_scopes" = array_remove(
    array_remove(
      array_remove("allowed_scopes", 'deployments:propose'),
      'env:propose'
    ),
    'approvals:read'
  );
