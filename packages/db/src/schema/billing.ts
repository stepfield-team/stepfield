import {
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";

/**
 * Per-organization billing plan & subscription record.
 * Kept in `public` rather than mutating Better Auth's managed `auth.organization` schema.
 * Organizations without an explicit row default to the `starter` tier (1 org, 2 projects).
 * Legacy `stripe_*` columns remain for zero-downtime compatibility; Dodo Payments is active.
 */
export const organizationSubscriptions = pgTable(
  "organization_subscriptions",
  {
    organizationId: text("organization_id").primaryKey(),
    ownerUserId: text("owner_user_id"),
    plan: text("plan").notNull().default("starter"), // "starter" | "pro" | "team"
    status: text("status").notNull().default("active"), // "active" | "trialing" | "past_due" | "canceled"
    billingProvider: text("billing_provider").notNull().default("dodo"),
    stripeCustomerId: text("stripe_customer_id"),
    stripeSubscriptionId: text("stripe_subscription_id"),
    dodoCustomerId: text("dodo_customer_id"),
    dodoSubscriptionId: text("dodo_subscription_id"),
    dodoProductId: text("dodo_product_id"),
    billingCycle: text("billing_cycle"), // "monthly" | "annual" | null
    cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
    lastCheckoutSessionId: text("last_checkout_session_id"),
    lastPaymentId: text("last_payment_id"),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
    scheduledPlan: text("scheduled_plan"), // "pro" | "team" | null
    scheduledBillingCycle: text("scheduled_billing_cycle"), // "monthly" | "annual" | null
    scheduledProductId: text("scheduled_product_id"),
    scheduledEffectiveAt: timestamp("scheduled_effective_at", { withTimezone: true }),
    trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
    trialUsedAt: timestamp("trial_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("org_subscriptions_owner_idx").on(table.ownerUserId),
    index("org_subscriptions_plan_idx").on(table.plan),
    index("org_subscriptions_dodo_customer_idx").on(table.dodoCustomerId),
    index("org_subscriptions_dodo_sub_idx").on(table.dodoSubscriptionId),
  ],
);

export type OrganizationSubscriptionRow = typeof organizationSubscriptions.$inferSelect;

/**
 * Organization billing invoice & payment ledger synced from Dodo Payments webhooks
 * and return-URL reconciliation. Uses Dodo `payment_id` as primary key for idempotency.
 */
export const billingInvoices = pgTable(
  "billing_invoices",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    dodoSubscriptionId: text("dodo_subscription_id"),
    dodoCustomerId: text("dodo_customer_id"),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull().default("USD"),
    status: text("status").notNull(), // "succeeded" | "failed" | "refunded" | "processing" | "pending"
    plan: text("plan"),
    billingCycle: text("billing_cycle"),
    invoiceUrl: text("invoice_url"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("billing_invoices_org_created_idx").on(table.organizationId, table.createdAt),
  ],
);

export type BillingInvoiceRow = typeof billingInvoices.$inferSelect;

/**
 * Deduplication ledger for incoming Dodo Payments Standard Webhooks.
 * Prevents double-processing retried deliveries.
 */
export const billingWebhookEvents = pgTable("billing_webhook_events", {
  webhookId: text("webhook_id").primaryKey(),
  eventType: text("event_type").notNull(),
  organizationId: text("organization_id"),
  payloadHash: text("payload_hash").notNull(),
  status: text("status").notNull().default("processed"),
  errorMessage: text("error_message"),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  processedAt: timestamp("processed_at", { withTimezone: true }),
});

export type BillingWebhookEventRow = typeof billingWebhookEvents.$inferSelect;
