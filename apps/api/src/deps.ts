// =====================================================================
// deps.ts — the "dependencies" the app needs, bundled in one object.
// WHY: routes never create their own database connection or AI client.
// They receive them from here ("dependency injection"). In production we
// pass the real ones; in tests we pass an in-memory database and a FAKE AI,
// so tests are fast, free, and never call a real API.
// =====================================================================
import type Anthropic from "@anthropic-ai/sdk";
import type { LangfuseClient } from "@langfuse/client";
import type { Config } from "./config.js";
import type { Db } from "./db/client.js";
import type { Embedder } from "./ai/embeddings.js";
import type { ModelRegistry } from "./ai/models.js";
import type { PromptStore } from "./ai/prompts.js";
import type { QwenClient } from "./ai/providers/qwen.js";
import type { JobQueue } from "./jobs/queue.js";

export type AiDeps = {
  anthropic: Anthropic | null;
  qwen: QwenClient | null;
  models: ModelRegistry;
  /** where system prompts come from: Langfuse, or the local copy */
  prompts: PromptStore;
  /** embedding model for policy search; null = keyword search */
  embedder: Embedder | null;
  /** Langfuse API client for feedback scores; null when not configured */
  langfuse: LangfuseClient | null;
};

export type AppDeps = {
  config: Config;
  db: Db;
  ai: AiDeps;
  jobs: JobQueue;
  /** Redis "sendCommand" for shared rate-limit counters; omitted → in-memory counters */
  rateLimitRedis?: (...args: string[]) => Promise<unknown>;
};
