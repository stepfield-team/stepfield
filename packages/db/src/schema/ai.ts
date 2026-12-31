import {
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * Organization-scoped AI workspace chat threads.
 * `projectId` is nullable (`null` means the conversation spans all projects in the org).
 */
export const aiChats = pgTable(
  "ai_chats",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    projectId: text("project_id"),
    createdByUserId: text("created_by_user_id").notNull(),
    title: text("title").notNull().default("New chat"),
    modelId: text("model_id").notNull().default("claude-sonnet"),
    reviewMode: text("review_mode").notNull().default("inspect"),
    status: text("status").notNull().default("active"), // "active" | "archived"
    messageCount: integer("message_count").notNull().default(0),
    totalCreditsUsed: integer("total_credits_used").notNull().default(0),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("ai_chats_org_status_last_idx").on(
      table.organizationId,
      table.status,
      table.lastMessageAt,
    ),
    index("ai_chats_org_project_idx").on(table.organizationId, table.projectId),
  ],
);

export type AiChatRow = typeof aiChats.$inferSelect;

/**
 * Individual turns inside an AI workspace chat thread.
 * `partsJson` holds structured read-only tool calls, citations, and pending Review plans.
 */
export const aiMessages = pgTable(
  "ai_messages",
  {
    id: text("id").primaryKey(),
    chatId: text("chat_id")
      .notNull()
      .references(() => aiChats.id, { onDelete: "cascade" }),
    organizationId: text("organization_id").notNull(),
    role: text("role").notNull(), // "user" | "assistant"
    content: text("content").notNull().default(""),
    partsJson: jsonb("parts_json").$type<Record<string, unknown> | null>(),
    modelId: text("model_id"),
    status: text("status").notNull().default("completed"), // "streaming" | "awaiting_approval" | "completed" | "failed" | "canceled"
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cachedTokens: integer("cached_tokens").notNull().default(0),
    creditsCharged: integer("credits_charged").notNull().default(0),
    latencyMs: integer("latency_ms"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("ai_messages_chat_created_idx").on(table.chatId, table.createdAt),
    index("ai_messages_org_created_idx").on(table.organizationId, table.createdAt),
    index("ai_messages_status_created_idx").on(table.status, table.createdAt),
  ],
);

export type AiMessageRow = typeof aiMessages.$inferSelect;

/**
 * Append-only financial ledger for AI workspace credit reservations, settlements,
 * refunds, and grants. Enforces idempotency via `idempotency_key`.
 */
export const aiCreditLedger = pgTable(
  "ai_credit_ledger",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    userId: text("user_id"),
    chatId: text("chat_id"),
    messageId: text("message_id"),
    periodKey: text("period_key").notNull(), // YYYY-MM (UTC)
    entryType: text("entry_type").notNull(), // "reserve" | "settle" | "refund" | "grant" | "adjustment"
    creditsDelta: integer("credits_delta").notNull(),
    modelId: text("model_id"),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("ai_credit_ledger_idempotency_uidx").on(table.idempotencyKey),
    index("ai_credit_ledger_org_period_idx").on(
      table.organizationId,
      table.periodKey,
      table.createdAt,
    ),
  ],
);

export type AiCreditLedgerRow = typeof aiCreditLedger.$inferSelect;

/**
 * Fast O(1) materialized monthly credit balance per organization (UTC calendar month).
 * Updated atomically inside the same transaction as `ai_credit_ledger`.
 */
export const aiUsageMonthly = pgTable(
  "ai_usage_monthly",
  {
    organizationId: text("organization_id").notNull(),
    periodKey: text("period_key").notNull(), // YYYY-MM (UTC)
    creditsUsed: integer("credits_used").notNull().default(0),
    creditsReserved: integer("credits_reserved").notNull().default(0),
    creditsBonus: integer("credits_bonus").notNull().default(0),
    requestsCount: integer("requests_count").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.periodKey] }),
  ],
);

export type AiUsageMonthlyRow = typeof aiUsageMonthly.$inferSelect;
