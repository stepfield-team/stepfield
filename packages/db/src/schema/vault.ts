import { sql } from "drizzle-orm";
import {
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * Customer infrastructure provider credentials (Vercel, GitHub App, Supabase,
 * Neon, Cloudflare DNS-only, etc.).
 *
 * Strictly separated from Better Auth's `auth.account` table (which stores
 * user sign-in IdP identities only). Secrets MUST be envelope-encrypted before
 * persistence: `encryptedPayload` is ciphertext encrypted with a per-row DEK
 * wrapped by the active KMS / master key version (`kmsKeyVersion`).
 */
export const providerConnections = pgTable(
  "provider_connections",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    provider: text("provider").notNull(), // e.g. "vercel" | "github" | "cloudflare_dns" | "supabase" | "neon"
    displayName: text("display_name").notNull(),
    externalAccountId: text("external_account_id"),
    scopes: text("scopes").array().notNull().default([]),
    encryptedPayload: text("encrypted_payload").notNull(),
    wrappedDek: text("wrapped_dek").notNull(),
    kmsKeyVersion: integer("kms_key_version").notNull().default(1),
    status: text("status").notNull().default("active"), // "active" | "revoked" | "error"
    createdByUserId: text("created_by_user_id"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("provider_connections_org_idx").on(table.organizationId),
    unique("provider_connections_org_provider_ext_uidx")
      .on(table.organizationId, table.provider, table.externalAccountId)
      .nullsNotDistinct(),
    uniqueIndex("provider_connections_provider_ext_global_uidx")
      .on(table.provider, table.externalAccountId)
      .where(sql`${table.externalAccountId} IS NOT NULL`),
  ],
);

export type ProviderConnectionRow = typeof providerConnections.$inferSelect;
export type NewProviderConnectionRow = typeof providerConnections.$inferInsert;
