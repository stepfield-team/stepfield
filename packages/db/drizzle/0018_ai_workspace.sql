CREATE TABLE IF NOT EXISTS "ai_chats" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL,
  "project_id" text,
  "created_by_user_id" text NOT NULL,
  "title" text DEFAULT 'New chat' NOT NULL,
  "model_id" text DEFAULT 'claude-sonnet' NOT NULL,
  "review_mode" text DEFAULT 'inspect' NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "message_count" integer DEFAULT 0 NOT NULL,
  "total_credits_used" integer DEFAULT 0 NOT NULL,
  "last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_chats_org_status_last_idx"
  ON "ai_chats" ("organization_id", "status", "last_message_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_chats_org_project_idx"
  ON "ai_chats" ("organization_id", "project_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_messages" (
  "id" text PRIMARY KEY NOT NULL,
  "chat_id" text NOT NULL REFERENCES "ai_chats"("id") ON DELETE CASCADE,
  "organization_id" text NOT NULL,
  "role" text NOT NULL,
  "content" text DEFAULT '' NOT NULL,
  "parts_json" jsonb,
  "model_id" text,
  "status" text DEFAULT 'completed' NOT NULL,
  "input_tokens" integer DEFAULT 0 NOT NULL,
  "output_tokens" integer DEFAULT 0 NOT NULL,
  "cached_tokens" integer DEFAULT 0 NOT NULL,
  "credits_charged" integer DEFAULT 0 NOT NULL,
  "latency_ms" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_messages_chat_created_idx"
  ON "ai_messages" ("chat_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_messages_org_created_idx"
  ON "ai_messages" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_messages_status_created_idx"
  ON "ai_messages" ("status", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_credit_ledger" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL,
  "user_id" text,
  "chat_id" text,
  "message_id" text,
  "period_key" text NOT NULL,
  "entry_type" text NOT NULL,
  "credits_delta" integer NOT NULL,
  "model_id" text,
  "input_tokens" integer DEFAULT 0 NOT NULL,
  "output_tokens" integer DEFAULT 0 NOT NULL,
  "idempotency_key" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_credit_ledger_idempotency_uidx"
  ON "ai_credit_ledger" ("idempotency_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_credit_ledger_org_period_idx"
  ON "ai_credit_ledger" ("organization_id", "period_key", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_usage_monthly" (
  "organization_id" text NOT NULL,
  "period_key" text NOT NULL,
  "credits_used" integer DEFAULT 0 NOT NULL,
  "credits_reserved" integer DEFAULT 0 NOT NULL,
  "credits_bonus" integer DEFAULT 0 NOT NULL,
  "requests_count" integer DEFAULT 0 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "ai_usage_monthly_organization_id_period_key_pk" PRIMARY KEY ("organization_id", "period_key")
);
