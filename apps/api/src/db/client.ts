// =====================================================================
// db/client.ts — opens the database connection.
// WHY: the rest of the code should not care WHICH Postgres it talks to.
// - "postgres://..."  → a real Postgres server (Docker, AWS RDS) via `pg`.
// - "pglite:<folder>" → PGlite, a real Postgres compiled to WebAssembly that
//   runs inside Node. No install needed, great for learning and for tests.
// Both give back the same Drizzle `Db` type, so routes work with either.
// =====================================================================
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import pg from "pg";
import * as schema from "./schema.js";

// The common type for both drivers.
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export type DbHandle = {
  db: Db;
  migrate: () => Promise<void>; // apply SQL files in ./drizzle
  close: () => Promise<void>; // close connections on shutdown
};

// Where `npm run db:generate` writes the SQL migration files.
const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

// WHY: one function that reads DATABASE_URL and returns a ready connection,
// so server.ts, worker.ts, scripts and tests all connect the same way.
export function createDb(url: string): DbHandle {
  if (url.startsWith("pglite:")) {
    const dir = url.slice("pglite:".length);
    // "pglite:memory" = throw-away database (used by tests)
    // "vector" = pgvector, needed for "search by meaning" (RAG over policies)
    const options = { extensions: { vector } };
    const client =
      dir === "memory"
        ? new PGlite(options)
        : (mkdirSync(dir, { recursive: true }), new PGlite(dir, options));
    const db = drizzlePglite(client, { schema });
    return {
      db: db as unknown as Db,
      migrate: () => migratePglite(db, { migrationsFolder }),
      close: () => client.close(),
    };
  }

  // A connection pool reuses a few open connections instead of opening a new
  // one for every request (opening connections is slow).
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  const db = drizzlePg(pool, { schema });
  return {
    db: db as unknown as Db,
    migrate: () => migratePg(db, { migrationsFolder }),
    close: () => pool.end(),
  };
}
