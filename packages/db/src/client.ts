import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import * as schema from "./schema/index";

const { Pool } = pg;

const MIGRATION_ADVISORY_LOCK_ID = 738491024;

interface JournalEntry {
  idx: number;
  when: number;
  tag: string;
}

/**
 * If an existing database was initialized via `drizzle-kit push` (or manual SQL)
 * without rows in `drizzle.__drizzle_migrations`, detect which historical
 * migrations (0000–0005) are already reflected in the schema and record their
 * baseline entries so Drizzle only applies newer migrations (0006+).
 */
async function baselineExistingSchemaIfNeeded(
  client: pg.PoolClient,
  migrationsFolder: string,
): Promise<number> {
  await client.query(`CREATE SCHEMA IF NOT EXISTS "drizzle"`);
  await client.query(`
    CREATE TABLE IF NOT EXISTS "drizzle"."__drizzle_migrations" (
      id SERIAL PRIMARY KEY,
      hash text NOT NULL,
      created_at bigint
    )
  `);

  const existingCount = await client.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM "drizzle"."__drizzle_migrations"`,
  );
  if (Number(existingCount.rows[0]?.count ?? 0) > 0) {
    return 0;
  }

  // Fresh empty DB: let Drizzle execute from 0000 normally.
  const hasCoreAuth = await client.query<{ reg: string | null }>(
    `SELECT to_regclass('auth.user')::text AS reg`,
  );
  if (!hasCoreAuth.rows[0]?.reg) {
    return 0;
  }

  const journalPath = resolve(migrationsFolder, "meta/_journal.json");
  if (!existsSync(journalPath)) return 0;

  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as {
    entries: JournalEntry[];
  };

  const [hasVaultUnique, hasAuditTrigger, hasServices, hasProjects, hasGlobalIdx, hasNewServicesCol] =
    await Promise.all([
      client.query<{ ok: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'provider_connections_org_provider_ext_uidx') AS ok`,
      ),
      client.query<{ ok: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_events_immutable_trg') AS ok`,
      ),
      client.query<{ reg: string | null }>(`SELECT to_regclass('public.services')::text AS reg`),
      client.query<{ reg: string | null }>(`SELECT to_regclass('public.projects')::text AS reg`),
      client.query<{ ok: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'provider_connections_provider_ext_global_uidx') AS ok`,
      ),
      client.query<{ ok: boolean }>(
        `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'services' AND column_name = 'provision_state') AS ok`,
      ),
    ]);

  let maxAppliedIdx = 0; // auth.user exists => 0000 applied
  if (hasVaultUnique.rows[0]?.ok) maxAppliedIdx = Math.max(maxAppliedIdx, 1);
  if (hasAuditTrigger.rows[0]?.ok) maxAppliedIdx = Math.max(maxAppliedIdx, 2);
  if (hasServices.rows[0]?.reg) maxAppliedIdx = Math.max(maxAppliedIdx, 3);
  if (hasProjects.rows[0]?.reg) maxAppliedIdx = Math.max(maxAppliedIdx, 4);
  if (hasGlobalIdx.rows[0]?.ok) maxAppliedIdx = Math.max(maxAppliedIdx, 5);
  if (hasNewServicesCol.rows[0]?.ok) maxAppliedIdx = Math.max(maxAppliedIdx, 6);

  let baselined = 0;
  for (const entry of journal.entries) {
    if (entry.idx > maxAppliedIdx) break;
    const sqlPath = resolve(migrationsFolder, `${entry.tag}.sql`);
    if (!existsSync(sqlPath)) continue;
    const hash = createHash("sha256").update(readFileSync(sqlPath, "utf8")).digest("hex");
    await client.query(
      `INSERT INTO "drizzle"."__drizzle_migrations" ("hash", "created_at") VALUES ($1, $2)`,
      [hash, entry.when],
    );
    baselined += 1;
  }

  return baselined;
}

export interface CreateDbOptions {
  connectionString: string;
  maxConnections?: number;
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
  queryTimeoutMillis?: number;
  ssl?: pg.PoolConfig["ssl"];
}

export function createDb(options: CreateDbOptions | string) {
  const opts: CreateDbOptions =
    typeof options === "string" ? { connectionString: options } : options;

  const pool = new Pool({
    connectionString: opts.connectionString,
    max: opts.maxConnections ?? 15,
    idleTimeoutMillis: opts.idleTimeoutMillis ?? 30_000,
    connectionTimeoutMillis: opts.connectionTimeoutMillis ?? 5_000,
    query_timeout: opts.queryTimeoutMillis ?? 20_000,
    keepAlive: true,
    ssl: opts.ssl,
  });

  // Prevent unhandled EventEmitter crash when PgBouncer or Postgres recycles an idle socket.
  pool.on("error", (err) => {
    console.error("[stepfield/db] Unexpected idle Postgres client error:", err.message);
  });

  const db = drizzle(pool, { schema });

  return {
    db,
    pool,
    async ping() {
      await pool.query("SELECT 1");
    },
    async migrate(migrationsFolder: string) {
      const client = await pool.connect();
      try {
        await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_ADVISORY_LOCK_ID]);
        const baselined = await baselineExistingSchemaIfNeeded(client, migrationsFolder);
        await migrate(db, { migrationsFolder });
        return { baselined };
      } finally {
        await client
          .query("SELECT pg_advisory_unlock($1)", [MIGRATION_ADVISORY_LOCK_ID])
          .catch(() => undefined);
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}

export type StepfieldDbBundle = ReturnType<typeof createDb>;
export type StepfieldDb = StepfieldDbBundle["db"];
