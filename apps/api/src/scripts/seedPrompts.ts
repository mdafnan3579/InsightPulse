// =====================================================================
// scripts/seedPrompts.ts — upload the four system prompts to Langfuse.
// Run: npm run prompts:seed   (needs LANGFUSE_PUBLIC_KEY / _SECRET_KEY)
// WHY: Langfuse prompt management starts empty. This creates version 1 of
// "interviewer", "extraction", "research" and "report" from the local copies
// in ai/prompts.ts and gives them the label the app asks for ("production").
// After that you edit prompts in the Langfuse UI; running this again adds a
// new version only if the text changed.
// =====================================================================
import { createLangfuseClient } from "../ai/langfuse.js";
import { LOCAL_PROMPTS, PROMPT_NAMES } from "../ai/prompts.js";
import { langfuseKeys, loadConfig } from "../config.js";
import { logger } from "../logger.js";

// WHY: compare with what's already in Langfuse so we don't create a new
// version with identical text every time the script runs.
async function main() {
  const config = loadConfig();
  const langfuse = createLangfuseClient(langfuseKeys(config));
  if (!langfuse) throw new Error("Set LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY in .env first");
  const label = config.LANGFUSE_PROMPT_LABEL;

  for (const name of PROMPT_NAMES) {
    const text = LOCAL_PROMPTS[name];
    const existing = await langfuse.prompt
      .get(name, { label, cacheTtlSeconds: 0, type: "text", maxRetries: 0 })
      .catch(() => null);
    if (existing && existing.prompt === text) {
      logger.info("prompt unchanged", { name, version: existing.version });
      continue;
    }
    const created = await langfuse.prompt.create({
      name,
      prompt: text,
      labels: [label],
      tags: ["insightpulse"],
      commitMessage: "Seeded from apps/api/src/ai/prompts.ts",
    });
    logger.info("prompt uploaded", { name, version: created.version, label });
  }
  await langfuse.shutdown();
}

main().catch((err: unknown) => {
  logger.error("prompt seed failed", { err: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
