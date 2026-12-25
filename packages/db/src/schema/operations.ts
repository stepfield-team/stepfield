import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { projects } from "./governance";
import { providerConnections } from "./vault";

export const services = pgTable(
  "services",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    providerConnectionId: text("provider_connection_id").references(
      () => providerConnections.id,
      { onDelete: "set null" },
    ),
    provider: text("provider").notNull(),
    externalId: text("external_id").notNull(),
    name: text("name").notNull(),
    kind: text("kind").notNull().default("api"), // frontend | api | worker | database | cache | queue | dns | repo | observability
    url: text("url"),
    region: text("region"),
    status: text("status").notNull().default("unknown"), // healthy | degraded | down | unknown
    positionX: doublePrecision("position_x"),
    positionY: doublePrecision("position_y"),
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("services_org_idx").on(table.organizationId),
    index("services_project_idx").on(table.projectId),
    uniqueIndex("services_org_provider_ext_uidx").on(
      table.organizationId,
      table.provider,
      table.externalId,
    ),
  ],
);

export const serviceEdges = pgTable(
  "service_edges",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    sourceServiceId: text("source_service_id")
      .notNull()
      .references(() => services.id, { onDelete: "cascade" }),
    targetServiceId: text("target_service_id")
      .notNull()
      .references(() => services.id, { onDelete: "cascade" }),
    edgeKind: text("edge_kind").notNull().default("connects"), // deploys | connects | dns_route | observes
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("service_edges_org_project_idx").on(table.organizationId, table.projectId),
    uniqueIndex("service_edges_project_src_tgt_kind_uidx").on(
      table.projectId,
      table.sourceServiceId,
      table.targetServiceId,
      table.edgeKind,
    ),
  ],
);

export const deployments = pgTable(
  "deployments",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    serviceId: text("service_id").references(() => services.id, { onDelete: "set null" }),
    provider: text("provider").notNull(),
    externalDeploymentId: text("external_deployment_id").notNull(),
    origin: text("origin").notNull().default("github_repo"), // github_repo | provider_sync | legacy_unscoped
    commitSha: text("commit_sha"),
    commitMessage: text("commit_message"),
    branch: text("branch"),
    environment: text("environment").notNull().default("production"),
    status: text("status").notNull().default("queued"), // queued | building | ready | error | canceled | rolled_back
    url: text("url"),
    preview: boolean("preview").notNull().default(false),
    durationMs: integer("duration_ms"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("deployments_org_started_idx").on(table.organizationId, table.startedAt),
    index("deployments_project_started_idx").on(table.projectId, table.startedAt),
    index("deployments_org_origin_started_idx").on(
      table.organizationId,
      table.origin,
      table.startedAt,
    ),
    index("deployments_commit_idx").on(table.organizationId, table.commitSha),
    uniqueIndex("deployments_org_provider_ext_uidx").on(
      table.organizationId,
      table.provider,
      table.externalDeploymentId,
    ),
  ],
);

export const incidents = pgTable(
  "incidents",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    serviceId: text("service_id").references(() => services.id, { onDelete: "set null" }),
    deploymentId: text("deployment_id").references(() => deployments.id, {
      onDelete: "set null",
    }),
    severity: text("severity").notNull().default("warning"), // critical | warning | info
    status: text("status").notNull().default("open"), // open | investigating | resolved
    title: text("title").notNull(),
    summary: text("summary").notNull().default(""),
    rootCauseCommitSha: text("root_cause_commit_sha"),
    source: text("source").notNull().default("deploy"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    detectedAt: timestamp("detected_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("incidents_org_status_idx").on(table.organizationId, table.status),
    index("incidents_org_detected_idx").on(table.organizationId, table.detectedAt),
    index("incidents_project_detected_idx").on(table.projectId, table.detectedAt),
  ],
);

export const spendSnapshots = pgTable(
  "spend_snapshots",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    providerConnectionId: text("provider_connection_id").references(
      () => providerConnections.id,
      { onDelete: "set null" },
    ),
    provider: text("provider").notNull(),
    periodStart: timestamp("period_start", { withTimezone: true }).notNull(),
    periodEnd: timestamp("period_end", { withTimezone: true }).notNull(),
    currency: text("currency").notNull().default("USD"),
    amountCents: integer("amount_cents").notNull().default(0),
    breakdown: jsonb("breakdown").$type<Record<string, unknown>>().notNull().default({}),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("spend_snapshots_org_period_idx").on(table.organizationId, table.periodStart),
    index("spend_snapshots_project_period_idx").on(table.projectId, table.periodStart),
  ],
);

export const analyticsSnapshots = pgTable(
  "analytics_snapshots",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    projectId: text("project_id").references(() => projects.id, { onDelete: "set null" }),
    serviceId: text("service_id").references(() => services.id, { onDelete: "set null" }),
    providerConnectionId: text("provider_connection_id").references(
      () => providerConnections.id,
      { onDelete: "set null" },
    ),
    provider: text("provider").notNull(),
    category: text("category").notNull(), // traffic | errors | uptime | email | database | cache | jobs
    bucketStart: timestamp("bucket_start", { withTimezone: true }).notNull(),
    bucketEnd: timestamp("bucket_end", { withTimezone: true }).notNull(),
    metrics: jsonb("metrics").$type<Record<string, number>>().notNull().default({}),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("analytics_snapshots_org_cat_bucket_idx").on(
      table.organizationId,
      table.category,
      table.bucketStart,
    ),
    index("analytics_snapshots_project_cat_bucket_idx").on(
      table.projectId,
      table.category,
      table.bucketStart,
    ),
    unique("analytics_snapshots_unique_bucket")
      .on(
        table.organizationId,
        table.provider,
        table.serviceId,
        table.category,
        table.bucketStart,
      )
      .nullsNotDistinct(),
  ],
);

export const connectorWebhooks = pgTable(
  "connector_webhooks",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    providerConnectionId: text("provider_connection_id").references(
      () => providerConnections.id,
      { onDelete: "cascade" },
    ),
    provider: text("provider").notNull(),
    deliveryId: text("delivery_id").notNull(),
    eventType: text("event_type").notNull(),
    payloadHash: text("payload_hash").notNull(),
    status: text("status").notNull().default("received"), // received | processed | ignored | failed
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (table) => [
    index("connector_webhooks_org_idx").on(table.organizationId, table.receivedAt),
    uniqueIndex("connector_webhooks_provider_delivery_uidx").on(
      table.provider,
      table.deliveryId,
    ),
  ],
);

export type ServiceRow = typeof services.$inferSelect;
export type ServiceEdgeRow = typeof serviceEdges.$inferSelect;
export type DeploymentRow = typeof deployments.$inferSelect;
export type IncidentRow = typeof incidents.$inferSelect;
export type SpendSnapshotRow = typeof spendSnapshots.$inferSelect;
export type AnalyticsSnapshotRow = typeof analyticsSnapshots.$inferSelect;
export type ConnectorWebhookRow = typeof connectorWebhooks.$inferSelect;
