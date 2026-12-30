ALTER TABLE "organization_subscriptions" ADD COLUMN IF NOT EXISTS "trial_ends_at" timestamp with time zone;
ALTER TABLE "organization_subscriptions" ADD COLUMN IF NOT EXISTS "trial_used_at" timestamp with time zone;
