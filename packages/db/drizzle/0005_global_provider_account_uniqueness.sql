UPDATE "provider_connections"
SET "external_account_id" = NULL
WHERE "external_account_id" IN (
  'dns-verified',
  'render-scoped',
  'render-verified',
  'railway-verified',
  'railway-project-token',
  'netlify-verified',
  'supabase-verified',
  'neon-verified',
  'inngest-verified',
  'trigger-verified',
  'sentry-verified',
  'better-stack-verified',
  'posthog-verified',
  'ga4-verified',
  'resend-verified',
  'fly:personal'
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "provider_connections_provider_ext_global_uidx"
  ON "provider_connections" USING btree ("provider", "external_account_id")
  WHERE "external_account_id" IS NOT NULL;
