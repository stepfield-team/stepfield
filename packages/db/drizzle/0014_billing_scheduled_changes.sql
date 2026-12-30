ALTER TABLE "organization_subscriptions" ADD COLUMN IF NOT EXISTS "scheduled_plan" text;
ALTER TABLE "organization_subscriptions" ADD COLUMN IF NOT EXISTS "scheduled_billing_cycle" text;
ALTER TABLE "organization_subscriptions" ADD COLUMN IF NOT EXISTS "scheduled_product_id" text;
ALTER TABLE "organization_subscriptions" ADD COLUMN IF NOT EXISTS "scheduled_effective_at" timestamp with time zone;
