// =====================================================================
// scripts/seed.ts — run the seed from the command line.
// Run: npm run db:seed
// =====================================================================
import { loadConfig } from "../config.js";
import { createDb } from "../db/client.js";
import { DEMO_EMAIL, DEMO_PASSWORD, seed } from "../db/seed.js";
import { logger } from "../logger.js";

// WHY: migrate first (so tables exist), then insert the demo data.
async function main() {
  const handle = createDb(loadConfig().DATABASE_URL);
  await handle.migrate();
  const result = await seed(handle.db);
  await handle.close();
  logger.info("seed done", { ...result, login: DEMO_EMAIL, password: DEMO_PASSWORD });
}

main().catch((err: unknown) => {
  logger.error("seed failed", { err: err instanceof Error ? err.stack : String(err) });
  process.exit(1);
});
