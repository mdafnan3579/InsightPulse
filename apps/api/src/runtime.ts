// =====================================================================
// runtime.ts — creates the REAL dependencies from config.
// WHY: server.ts, worker.ts and the scripts all need the same database,
// Redis and AI clients. Building them in one place avoids copy-paste.
// =====================================================================
import { Redis } from "ioredis";
import { buildModelRegistry } from "./ai/models.js";
import { createAnthropic } from "./ai/claude.js";
import { createVoyageEmbedder } from "./ai/embeddings.js";
import { createLangfuseClient } from "./ai/langfuse.js";
import { createPromptStore } from "./ai/prompts.js";
import { createQwen } from "./ai/providers/qwen.js";
import { type Config, langfuseKeys } from "./config.js";
import { createDb } from "./db/client.js";
import type { AiDeps } from "./deps.js";

// WHY: build the AI clients, the model table and the prompt store.
export function createAi(config: Config): AiDeps {
  const langfuse = createLangfuseClient(langfuseKeys(config));
  return {
    anthropic: createAnthropic(config.ANTHROPIC_API_KEY),
    qwen: createQwen(config),
    models: buildModelRegistry(config),
    prompts: createPromptStore(langfuse, config.LANGFUSE_PROMPT_LABEL),
    langfuse,
    embedder: createVoyageEmbedder(config.VOYAGE_API_KEY, config.VOYAGE_MODEL),
  };
}

// WHY: BullMQ requires maxRetriesPerRequest: null so blocking commands wait
// instead of failing while Redis reconnects.
export function createRedis(url: string): Redis {
  return new Redis(url, { maxRetriesPerRequest: null });
}

export { createDb };
