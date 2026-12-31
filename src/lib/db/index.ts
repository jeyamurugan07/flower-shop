// Server-side only. Never import this module in a Client Component.
import { Pool, type PoolClient, type QueryResultRow } from "pg";

type DbGlobal = typeof globalThis & { flowerShopPool?: Pool };
const shared = globalThis as DbGlobal;
export class DatabaseConfigError extends Error {
  constructor(public readonly code: string,message: string) {super(message);this.name="DatabaseConfigError";}
}
const roleChecks = new WeakMap<Pool,Promise<void>>();
async function ensureRuntimeRole(pool:Pool) {
  let check=roleChecks.get(pool);
  if(!check){
    check=pool.query<{unsafe:boolean}>(`SELECT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls) AS unsafe
      FROM pg_roles WHERE rolname=current_user`).then(r=>{
      if(!r.rows[0] || r.rows[0].unsafe) throw new DatabaseConfigError("UNSAFE_DB_ROLE","Use the restricted flower_app runtime account, not postgres or the database owner.");
    });
    roleChecks.set(pool,check);
  }
  try { await check; } catch(e) { roleChecks.delete(pool); throw e; }
}

export function getPool(): Pool {
  if (typeof window !== "undefined") throw new Error("Database access is server-only");
  if (!shared.flowerShopPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new DatabaseConfigError("MISSING_DATABASE_URL","DATABASE_URL is missing; configure the local .env file.");
    let parsed: URL;
    try {
      parsed = new URL(connectionString);
    } catch {
      throw new DatabaseConfigError("INVALID_DATABASE_URL","Invalid DATABASE_URL; URL-encode special characters in the password.");
    }
    if (!["postgres:", "postgresql:"].includes(parsed.protocol)) throw new DatabaseConfigError("INVALID_DATABASE_URL","Invalid DATABASE_URL protocol.");
    shared.flowerShopPool = new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      statement_timeout: 15_000,
      lock_timeout: 5_000,
      idle_in_transaction_session_timeout: 30_000,
      application_name: "flower-shop",
    });
    // Do not print credentials, queries, or customer data.
    shared.flowerShopPool.on("error", () => console.error("Flower Shop: idle database connection failed."));
  }
  return shared.flowerShopPool;
}

export async function closePool(): Promise<void> {
  const pool = shared.flowerShopPool;
  delete shared.flowerShopPool;
  await pool?.end();
}

export async function query<T extends QueryResultRow>(sql: string, values: unknown[] = []) {
  const pool=getPool();
  await ensureRuntimeRole(pool);
  return pool.query<T>(sql, values);
}

/** All work must be awaited on this one client. Never call pool.query within fn. */
export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
  actor = "SYSTEM",
): Promise<T> {
  if (!actor.trim() || actor.length > 150) throw new Error("Invalid transaction actor.");
  const pool=getPool();
  await ensureRuntimeRole(pool);
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await client.query("SELECT set_config('shop.actor', $1, true)", [actor]);
    const result = await fn(client);
    // Deferred integrity constraints can fail here, so never return before COMMIT.
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

export async function checkDatabase() {
  const { rows: [row] } = await query<{
    database: string; role: string; version: string; timezone: string;
    schema_ready: boolean; superuser: boolean; products: string;
  }>(`SELECT current_database() AS database, current_user AS role,
    current_setting('server_version') AS version, current_setting('TimeZone') AS timezone,
    (to_regclass('shop.orders') IS NOT NULL AND to_regclass('shop.admin_users') IS NOT NULL
      AND to_regclass('shop.admin_sessions') IS NOT NULL AND to_regclass('shop.payment_attempts') IS NOT NULL
      AND to_regclass('shop.payment_webhook_events') IS NOT NULL) AS schema_ready,
    (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superuser,
    (SELECT count(*)::text FROM shop.products) AS products`);
  if (!row.schema_ready) throw new DatabaseConfigError("SCHEMA_MISSING","Required Phase 2 tables are missing. Verify the database and shop schema.");
  if (row.superuser) throw new DatabaseConfigError("UNSAFE_DB_ROLE","Use a non-superuser runtime account such as flower_app.");
  return row;
}
