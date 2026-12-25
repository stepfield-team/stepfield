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
 * Per-organization AI agent governance policy.
 * Auto-created in read-first mode when a personal or team organization is created:
 * agents may inspect freely within granted scopes, while mutating production
 * actions always require explicit human approval.
 */
export const agentPolicies = pgTable(
  "agent_policies",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    name: text("name").notNull().default("Default Read-First Policy"),
    isDefault: boolean("is_default").notNull().default(false),
    allowReadTools: boolean("allow_read_tools").notNull().default(true),
    requireApprovalForMutations: boolean("require_approval_for_mutations")
      .notNull()
      .default(true),
    allowedScopes: text("allowed_scopes").array().notNull().default([]),
    rules: jsonb("rules").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("agent_policies_org_idx").on(table.organizationId),
  ],
);

/**
 * Human-in-the-loop approval queue for mutating actions proposed by AI agents
 * (over MCP or API) or team operators.
 */
export const approvalRequests = pgTable(
  "approval_requests",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    requestedByActorType: text("requested_by_actor_type").notNull(), // "agent" | "user" | "api_key"
    requestedByActorId: text("requested_by_actor_id").notNull(),
    action: text("action").notNull(),
    targetSummary: text("target_summary").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status").notNull().default("pending"), // "pending" | "approved" | "rejected" | "expired" | "executed"
    decidedByUserId: text("decided_by_user_id"),
    decisionReason: text("decision_reason"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("approval_requests_org_status_idx").on(table.organizationId, table.status),
    index("approval_requests_org_created_idx").on(table.organizationId, table.createdAt),
  ],
);

export type ProjectRow = typeof projects.$inferSelect;
export type AgentPolicyRow = typeof agentPolicies.$inferSelect;
export type ApprovalRequestRow = typeof approvalRequests.$inferSelect;
