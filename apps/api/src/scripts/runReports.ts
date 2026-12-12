// =====================================================================
// scripts/runReports.ts — trigger the weekly Report job by hand.
// WHY: you don't want to wait until Monday to see if reports work.
// Run: npm run report:run   (needs ANTHROPIC_API_KEY)
// =====================================================================
import { writeWeeklyReports } from "../ai/reportAgent.js";
import { loadConfig } from "../config.js";
import { logger } from "../logger.js";
import { createAi, createDb } from "../runtime.js";

// WHY: same code the Monday job runs, just started manually.
async function main() {
  const config = loadConfig();
  const handle = createDb(config.DATABASE_URL);
  const result = await writeWeeklyReports(createAi(config), handle.db);
  await handle.close();
  logger.info("manual report run finished", result);
}

main().catch((err: unknown) => {
  logger.error("report run failed", { err: err instanceof Error ? err.stack : String(err) });
  process.exit(1);
});
