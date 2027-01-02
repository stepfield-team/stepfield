import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const dbPkgDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const drizzleDir = resolve(dbPkgDir, "drizzle");

test("drizzle migration journal entries are strictly ordered and backed by SQL files", () => {
  const journalPath = resolve(drizzleDir, "meta/_journal.json");
  assert.ok(existsSync(journalPath), "meta/_journal.json must exist");

  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as {
    entries: Array<{ idx: number; when: number; tag: string; breakpoints: boolean }>;
  };

  assert.ok(journal.entries.length >= 7, "expected migrations 0000..0006");

  let prevWhen = 0;
  for (let i = 0; i < journal.entries.length; i++) {
    const entry = journal.entries[i]!;
    assert.equal(entry.idx, i, `expected idx ${i} for ${entry.tag}`);
    assert.ok(entry.when > prevWhen, `expected strictly ascending timestamp for ${entry.tag}`);
    prevWhen = entry.when;

    const sqlPath = resolve(drizzleDir, `${entry.tag}.sql`);
    assert.ok(existsSync(sqlPath), `missing SQL file ${entry.tag}.sql`);
    const sqlText = readFileSync(sqlPath, "utf8").trim();
    assert.ok(sqlText.length > 0, `${entry.tag}.sql must not be empty`);
  }
});

test("migration 0006 uses idempotent DDL statements for safe startup auto-migration", () => {
  const sql = readFileSync(
    resolve(drizzleDir, "0006_infra_board_deployments_analytics.sql"),
    "utf8",
  );

  // Every ADD COLUMN in 0006 must be guarded with IF NOT EXISTS
  const addCols = sql.match(/ADD COLUMN\s+(?!IF NOT EXISTS)/gi) ?? [];
  assert.equal(addCols.length, 0, "all ADD COLUMN statements in 0006 must use IF NOT EXISTS");

  // Every CREATE TABLE / CREATE [UNIQUE] INDEX in 0006 must be guarded with IF NOT EXISTS
  const createTables = sql.match(/CREATE TABLE\s+(?!IF NOT EXISTS)/gi) ?? [];
  assert.equal(createTables.length, 0, "all CREATE TABLE statements in 0006 must use IF NOT EXISTS");

  const createIdx = sql.match(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!IF NOT EXISTS)/gi) ?? [];
  assert.equal(createIdx.length, 0, "all CREATE INDEX statements in 0006 must use IF NOT EXISTS");
});

test("migration 0008 uses idempotent DROP IF EXISTS statements", () => {
  const sql = readFileSync(
    resolve(drizzleDir, "0008_read_only_observability.sql"),
    "utf8",
  );
  const dropTables = sql.match(/DROP TABLE\s+(?!IF EXISTS)/gi) ?? [];
  assert.equal(dropTables.length, 0, "all DROP TABLE statements in 0008 must use IF EXISTS");
  const dropCols = sql.match(/DROP COLUMN\s+(?!IF EXISTS)/gi) ?? [];
  assert.equal(dropCols.length, 0, "all DROP COLUMN statements in 0008 must use IF EXISTS");
});

test("migration 0009 uses idempotent CREATE IF NOT EXISTS statements", () => {
  const sql = readFileSync(
    resolve(drizzleDir, "0009_production_intelligence.sql"),
    "utf8",
  );
  const createTables = sql.match(/CREATE TABLE\s+(?!IF NOT EXISTS)/gi) ?? [];
  assert.equal(createTables.length, 0, "all CREATE TABLE statements in 0009 must use IF NOT EXISTS");
  const createIdx = sql.match(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!IF NOT EXISTS)/gi) ?? [];
  assert.equal(createIdx.length, 0, "all CREATE INDEX statements in 0009 must use IF NOT EXISTS");
});

test("migration 0010 uses idempotent DDL and ON CONFLICT DO NOTHING backfill", () => {
  const sql = readFileSync(
    resolve(drizzleDir, "0010_shared_project_services.sql"),
    "utf8",
  );
  const createTables = sql.match(/CREATE TABLE\s+(?!IF NOT EXISTS)/gi) ?? [];
  assert.equal(createTables.length, 0, "all CREATE TABLE statements in 0010 must use IF NOT EXISTS");
  const createIdx = sql.match(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!IF NOT EXISTS)/gi) ?? [];
  assert.equal(createIdx.length, 0, "all CREATE INDEX statements in 0010 must use IF NOT EXISTS");
  assert.match(sql, /ON CONFLICT\s*\("project_id",\s*"service_id"\)\s*DO NOTHING/i);
});

test("migration 0011 uses idempotent DROP TABLE IF EXISTS for legacy metric tables", () => {
  const sql = readFileSync(
    resolve(drizzleDir, "0011_drop_legacy_postgres_metrics.sql"),
    "utf8",
  );
  const dropTables = sql.match(/DROP TABLE\s+(?!IF EXISTS)/gi) ?? [];
  assert.equal(dropTables.length, 0, "all DROP TABLE statements in 0011 must use IF EXISTS");
  assert.match(sql, /analytics_snapshots/i);
  assert.match(sql, /endpoint_metrics_buckets/i);
});

test("migration 0012 uses idempotent CREATE INDEX IF NOT EXISTS for telemetry queries", () => {
  const sql = readFileSync(
    resolve(drizzleDir, "0012_telemetry_query_indexes.sql"),
    "utf8",
  );
  const createIdx = sql.match(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!IF NOT EXISTS)/gi) ?? [];
  assert.equal(createIdx.length, 0, "all CREATE INDEX statements in 0012 must use IF NOT EXISTS");
  assert.match(sql, /deployments_org_service_started_idx/i);
  assert.match(sql, /incidents_org_source_status_idx/i);
});

test("migration 0013 uses idempotent DDL for Dodo Payments billing tables and columns", () => {
  const sql = readFileSync(
    resolve(drizzleDir, "0013_dodo_payments_billing.sql"),
    "utf8",
  );
  const addCols = sql.match(/ADD COLUMN\s+(?!IF NOT EXISTS)/gi) ?? [];
  assert.equal(addCols.length, 0, "all ADD COLUMN statements in 0013 must use IF NOT EXISTS");
  const createTables = sql.match(/CREATE TABLE\s+(?!IF NOT EXISTS)/gi) ?? [];
  assert.equal(createTables.length, 0, "all CREATE TABLE statements in 0013 must use IF NOT EXISTS");
  const createIdx = sql.match(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!IF NOT EXISTS)/gi) ?? [];
  assert.equal(createIdx.length, 0, "all CREATE INDEX statements in 0013 must use IF NOT EXISTS");
  assert.match(sql, /billing_invoices/i);
  assert.match(sql, /billing_webhook_events/i);
});

test("migration 0014 uses idempotent ADD COLUMN IF NOT EXISTS for scheduled plan changes", () => {
  const sql = readFileSync(
    resolve(drizzleDir, "0014_billing_scheduled_changes.sql"),
    "utf8",
  );
  const addCols = sql.match(/ADD COLUMN\s+(?!IF NOT EXISTS)/gi) ?? [];
  assert.equal(addCols.length, 0, "all ADD COLUMN statements in 0014 must use IF NOT EXISTS");
  assert.match(sql, /"scheduled_plan"/i);
  assert.match(sql, /"scheduled_billing_cycle"/i);
  assert.match(sql, /"scheduled_product_id"/i);
  assert.match(sql, /"scheduled_effective_at"/i);
});

test("migration 0015 uses idempotent ADD COLUMN IF NOT EXISTS for trial tracking", () => {
  const sql = readFileSync(
    resolve(drizzleDir, "0015_billing_trials_and_refunds.sql"),
    "utf8",
  );
  const addCols = sql.match(/ADD COLUMN\s+(?!IF NOT EXISTS)/gi) ?? [];
  assert.equal(addCols.length, 0, "all ADD COLUMN statements in 0015 must use IF NOT EXISTS");
  assert.match(sql, /"trial_ends_at"/i);
  assert.match(sql, /"trial_used_at"/i);
});

test("migration 0018 uses idempotent DDL for AI workspace chats and credit ledger", () => {
  const sql = readFileSync(
    resolve(drizzleDir, "0018_ai_workspace.sql"),
    "utf8",
  );
  const createTables = sql.match(/CREATE TABLE\s+(?!IF NOT EXISTS)/gi) ?? [];
  assert.equal(createTables.length, 0, "all CREATE TABLE statements in 0018 must use IF NOT EXISTS");
  const createIdx = sql.match(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!IF NOT EXISTS)/gi) ?? [];
  assert.equal(createIdx.length, 0, "all CREATE INDEX statements in 0018 must use IF NOT EXISTS");
  assert.match(sql, /"ai_chats"/i);
  assert.match(sql, /"ai_messages"/i);
  assert.match(sql, /"ai_credit_ledger"/i);
  assert.match(sql, /"ai_usage_monthly"/i);
});

test("migration 0019 uses idempotent CREATE INDEX IF NOT EXISTS for high-traffic multi-tenant paths", () => {
  const sql = readFileSync(
    resolve(drizzleDir, "0019_scale_indexes.sql"),
    "utf8",
  );
  const createIdx = sql.match(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!IF NOT EXISTS)/gi) ?? [];
  assert.equal(createIdx.length, 0, "all CREATE INDEX statements in 0019 must use IF NOT EXISTS");
  assert.match(sql, /provider_connections_provider_status_idx/i);
  assert.match(sql, /deployments_org_inflight_status_idx/i);
  assert.match(sql, /services_provider_external_idx/i);
  assert.match(sql, /audit_events_org_actor_type_created_idx/i);
  assert.match(sql, /projects_repo_full_name_idx/i);
});
