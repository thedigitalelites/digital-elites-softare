import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

// The pool is created once per process. `new Pool` does not connect until the
// first query, so importing this module is safe at build time.
const globalForDb = globalThis as unknown as { __tdePool?: Pool };

const pool =
  globalForDb.__tdePool ??
  new Pool({
    connectionString: process.env.DATABASE_URL,
    max: Number(process.env.DATABASE_POOL_MAX ?? 10),
  });

// An idle connection can be dropped by the server (restart, failover). Without a
// listener that error would crash the process; the pool replaces the connection itself.
if (!globalForDb.__tdePool) {
  pool.on("error", (err) => console.error("Postgres pool error:", err.message));
}

if (process.env.NODE_ENV !== "production") globalForDb.__tdePool = pool;

export const db = drizzle(pool, { schema });
export type Db = typeof db;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export { pool, schema };
