// =====================================================================
// ai/models.ts — which AI model each task uses, plus automatic fallback.
// WHY: different jobs need different models. Chatting with an expert needs a
// smart, fast model (Sonnet); pulling data out of thousands of transcripts
// should be cheap (Haiku); a "deep" research answer can afford the strongest
// model (Opus). Keeping the choice in ONE registry means you can change a
// model with an environment variable (MODEL_EXTRACTION=qwen) and no code.
// =====================================================================
import Anthropic from "@anthropic-ai/sdk";
import type { Config } from "../config.js";
import { logger } from "../logger.js";

export type Task =
  "interviewer" | "extraction" | "rewrite" | "agent" | "agentDeep" | "report" | "judge";

// The special value "qwen" means "use the Qwen provider" (see providers/qwen.ts).
export const QWEN = "qwen";

const DEFAULT_MODELS: Record<Task, string> = {
  interviewer: "claude-sonnet-5-5",
  extraction: "claude-haiku-5-5",
  rewrite: "claude-haiku-5-5", // short, simple job: fast and cheap
  agent: "claude-sonnet-5-5",
  agentDeep: "claude-opus-5-5",
  report: "claude-sonnet-5-5",
  judge: QWEN,
};

// Backup model used once if the main one is overloaded (HTTP 429 or 529).
const FALLBACK_MODELS: Record<Task, string | null> = {
  interviewer: "claude-haiku-5-5",
  extraction: "claude-sonnet-5-5",
  rewrite: "claude-sonnet-5-5",
  agent: "claude-haiku-5-5",
  agentDeep: "claude-sonnet-5-5",
  report: "claude-haiku-5-5",
  judge: null,
};

export type ModelChoice = { primary: string; fallback: string | null };
export type ModelRegistry = Record<Task, ModelChoice>;

// WHY: build the final table from the defaults plus any MODEL_<TASK> env override.
export function buildModelRegistry(config: Config): ModelRegistry {
  const overrides: Record<Task, string | undefined> = {
    interviewer: config.MODEL_INTERVIEWER,
    extraction: config.MODEL_EXTRACTION,
    rewrite: config.MODEL_REWRITE,
    agent: config.MODEL_AGENT,
    agentDeep: config.MODEL_AGENT_DEEP,
    report: config.MODEL_REPORT,
    judge: config.MODEL_JUDGE,
  };
  const registry = {} as ModelRegistry;
  for (const task of Object.keys(DEFAULT_MODELS) as Task[]) {
    const primary = overrides[task] ?? DEFAULT_MODELS[task];
    const fallback = FALLBACK_MODELS[task];
    registry[task] = { primary, fallback: fallback === primary ? null : fallback };
  }
  return registry;
}

// WHY: 429 = "too many requests", 529 = "overloaded". Both are temporary and
// usually only affect one model, so trying another model is worth it. Other
// errors (bad request, wrong key) would fail on any model, so we don't retry.
export function isOverloaded(err: unknown): boolean {
  return err instanceof Anthropic.APIError && (err.status === 429 || err.status === 529);
}

// WHY: run an AI call with the primary model; if it is overloaded, run the
// SAME call once more with the fallback model. The caller passes a function
// that receives the model name, so this works for any kind of call.
export async function withFallback<T>(
  choice: ModelChoice,
  call: (model: string) => Promise<T>,
): Promise<T> {
  try {
    return await call(choice.primary);
  } catch (err) {
    if (!choice.fallback || !isOverloaded(err)) throw err;
    logger.warn("model overloaded, using fallback", { from: choice.primary, to: choice.fallback });
    return call(choice.fallback);
  }
}
