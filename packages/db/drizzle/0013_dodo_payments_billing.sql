-- Dodo Payments Merchant of Record billing schema (strictly idempotent).
-- Extends organization_subscriptions and adds billing_invoices + billing_webhook_events.

ALTER TABLE "public"."organization_subscriptions"
  ADD COLUMN IF NOT EXISTS "billing_provider" text NOT NULL DEFAULT 'dodo';

ALTER TABLE "public"."organization_subscriptions"
  ADD COLUMN IF NOT EXISTS "dodo_customer_id" text;

ALTER TABLE "public"."organization_subscriptions"
  ADD COLUMN IF NOT EXISTS "dodo_subscription_id" text;

ALTER TABLE "public"."organization_subscriptions"
  ADD COLUMN IF NOT EXISTS "dodo_product_id" text;

ALTER TABLE "public"."organization_subscriptions"
  ADD COLUMN IF NOT EXISTS "billing_cycle" text;

ALTER TABLE "public"."organization_subscriptions"
  ADD COLUMN IF NOT EXISTS "cancel_at_period_end" boolean NOT NULL DEFAULT false;

ALTER TABLE "public"."organization_subscriptions"
  ADD COLUMN IF NOT EXISTS "last_checkout_session_id" text;

ALTER TABLE "public"."organization_subscriptions"
  ADD COLUMN IF NOT EXISTS "last_payment_id" text;

CREATE INDEX IF NOT EXISTS "org_subscriptions_dodo_customer_idx"
  ON "public"."organization_subscriptions" USING btree ("dodo_customer_id");

CREATE INDEX IF NOT EXISTS "org_subscriptions_dodo_sub_idx"
  ON "public"."organization_subscriptions" USING btree ("dodo_subscription_id");

CREATE TABLE IF NOT EXISTS "public"."billing_invoices" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL,
  "dodo_subscription_id" text,
  "dodo_customer_id" text,
  "amount_cents" integer NOT NULL,
  "currency" text DEFAULT 'USD' NOT NULL,
  "status" text NOT NULL,
  "plan" text,
  "billing_cycle" text,
  "invoice_url" text,
  "paid_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "billing_invoices_org_created_idx"
  ON "public"."billing_invoices" USING btree ("organization_id", "created_at");

CREATE TABLE IF NOT EXISTS "public"."billing_webhook_events" (
  "webhook_id" text PRIMARY KEY NOT NULL,
  "event_type" text NOT NULL,
  "organization_id" text,
  "payload_hash" text NOT NULL,
  "status" text DEFAULT 'processed' NOT NULL,
  "error_message" text,
  "received_at" timestamp with time zone DEFAULT now() NOT NULL,
  "processed_at" timestamp with time zone
);
