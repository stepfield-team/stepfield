import { index, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { projectServices } from "./operations";

export const monitors = pgTable(
  "telemetry_monitors",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    linkId: text("link_id")
      .notNull()
      .references(() => projectServices.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"key" | "view" | "rule">().notNull(),
    name: text("name").notNull(),
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    keyHash: text("key_hash"),
    destination: jsonb("destination").$type<{
      encryptedPayload: string;
      wrappedDek: string;
      kmsKeyVersion: number;
    }>(),
    state: text("state").notNull().default("ready"),
    lastSeen: timestamp("last_seen", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("telemetry_monitor_key_hash_idx").on(t.keyHash),
    index("telemetry_monitor_org_link_idx").on(t.organizationId, t.linkId),
    index("telemetry_monitor_kind_idx").on(t.kind),
  ],
);
