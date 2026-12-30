import {
  boolean,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const projects = pgTable(
  "projects",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    environment: text("environment").notNull().default("production"),
    description: text("description"),
    repoFullName: text("repo_full_name"),
    defaultBranch: text("default_branch"),
    repositories: jsonb("repositories")
      .$type<Array<{ repoFullName: string; defaultBranch: string }>>()
      .notNull()
      .default([]),
    settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status").notNull().default("active"), // "active" | "archived"
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("projects_org_idx").on(table.organizationId),
    uniqueIndex("projects_org_slug_idx").on(table.organizationId, table.slug),
  ],
);

/**
 * Per-organization AI agent read-only governance policy.
 * Auto-created when a personal or team organization is created:
 * agents may inspect production telemetry, topology, logs, and spend strictly
 * within granted read scopes. Stepfield never mutates external providers.
 */
export const agentPolicies = pgTable(
  "agent_policies",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    name: text("name").notNull().default("Default Read-Only Policy"),
    isDefault: boolean("is_default").notNull().default(false),
    allowReadTools: boolean("allow_read_tools").notNull().default(true),
    allowedScopes: text("allowed_scopes").array().notNull().default([]),
    rules: jsonb("rules").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("agent_policies_org_idx").on(table.organizationId),
  ],
);

export type ProjectRow = typeof projects.$inferSelect;
export type AgentPolicyRow = typeof agentPolicies.$inferSelect;
