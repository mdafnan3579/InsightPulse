// =====================================================================
// ai/claude.ts — shared settings for every Claude call.
// =====================================================================
import Anthropic from "@anthropic-ai/sdk";
import { AppError } from "../errors.js";
import { logger } from "../logger.js";

// WHY: one place to create the Claude client. maxRetries: 1 because the SDK
// already retries short network blips, and withFallback() handles overload.
export function createAnthropic(apiKey: string | undefined): Anthropic | null {
  return apiKey ? new Anthropic({ apiKey, maxRetries: 1 }) : null;
}

// WHY: AI routes call this first so a missing API key gives a clear 503
// ("AI is not configured") instead of a confusing crash.
export function requireAnthropic(client: Anthropic | null): Anthropic {
  if (!client) throw new AppError(503, "ai_not_configured", "ANTHROPIC_API_KEY is not set");
  return client;
}

// WHY: Claude can occasionally decline a request for safety reasons. With
// these two settings the API automatically retries a declined request on a
// suitable backup model inside the same call (models without the feature
// simply ignore "default"). It is added to every Claude request.
export const REFUSAL_FALLBACK: {
  betas: Anthropic.Beta.AnthropicBeta[];
  fallbacks: Anthropic.Beta.Messages.BetaFallbacksParam;
} = {
  betas: ["server-side-fallback-2026-07-01"],
  fallbacks: "default",
};

// WHY: the spec says "log response.usage on every call" so we can see tokens
// (= cost) per task and per model in the logs.
export function logUsage(
  task: string,
  model: string,
  usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null },
  extra: Record<string, unknown> = {},
): void {
  logger.info("llm usage", {
    task,
    model,
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    ...extra,
  });
}
