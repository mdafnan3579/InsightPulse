// =====================================================================
// ai/providers/qwen.ts — Qwen, a second AI provider.
// WHY: having a second provider means extraction (and the eval judge) can
// run on a different, possibly cheaper model, and the app is not locked to
// one company. Qwen offers an "OpenAI-compatible" endpoint, so we use the
// `openai` npm package pointed at Qwen's URL. The URL, key and model name
// come from env vars: nothing about Qwen is hard-coded.
// =====================================================================
import OpenAI from "openai";
import type { Config } from "../../config.js";
import { AppError } from "../../errors.js";
import { logger } from "../../logger.js";

export type QwenClient = { client: OpenAI; model: string };

// WHY: only create the client when all three settings exist.
export function createQwen(config: Config): QwenClient | null {
  if (!config.QWEN_BASE_URL || !config.QWEN_API_KEY || !config.QWEN_MODEL) return null;
  return {
    client: new OpenAI({
      baseURL: config.QWEN_BASE_URL,
      apiKey: config.QWEN_API_KEY,
      maxRetries: 1,
    }),
    model: config.QWEN_MODEL,
  };
}

// WHY: ask Qwen for a JSON answer. The caller still validates it with zod,
// because any model can return JSON with the wrong shape.
export async function qwenJson(
  qwen: QwenClient | null,
  task: string,
  system: string,
  user: string,
): Promise<unknown> {
  if (!qwen)
    throw new AppError(
      503,
      "qwen_not_configured",
      "QWEN_BASE_URL, QWEN_API_KEY and QWEN_MODEL must be set",
    );
  const response = await qwen.client.chat.completions.create({
    model: qwen.model,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
  });
  logger.info("llm usage", {
    task,
    model: qwen.model,
    inputTokens: response.usage?.prompt_tokens ?? 0,
    outputTokens: response.usage?.completion_tokens ?? 0,
  });
  const text = response.choices[0]?.message.content ?? "";
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new AppError(502, "llm_bad_json", "Qwen did not return valid JSON");
  }
}
