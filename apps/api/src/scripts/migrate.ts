// =====================================================================
// scripts/migrate.ts — apply database migrations.
// WHY: migrations are the SQL files in apps/api/drizzle. Running them
// creates/updates the tables so the database matches src/db/schema.ts.
// Drizzle remembers which files already ran, so running twice is safe.
// Run: npm run db:migrate
// =====================================================================
import { loadConfig } from "../config.js";
import { createDb } from "../db/client.js";
import { logger } from "../logger.js";

// WHY: connect, migrate, disconnect.
async function main() {
  const config = loadConfig();
  const handle = createDb(config.DATABASE_URL);
  await handle.migrate();
  await handle.close();
  logger.info("migrations applied");
}

main().catch((err: unknown) => {
  logger.error("migration failed", { err: err instanceof Error ? err.stack : String(err) });
  process.exit(1);
});
