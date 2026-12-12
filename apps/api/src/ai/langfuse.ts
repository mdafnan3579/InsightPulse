// =====================================================================
// ai/langfuse.ts — the Langfuse API client (prompts and scores).
// WHY separate from telemetry.ts: tracing sends spans automatically; this
// client is for things we ask for explicitly: fetching managed prompts and
// saving thumbs up/down "scores".
// =====================================================================
import { LangfuseClient } from "@langfuse/client";
import { createTraceId } from "@langfuse/tracing";
import type { LangfuseKeys } from "../config.js";
import { logger } from "../logger.js";

// WHY: null when Langfuse keys are missing, so callers simply skip it.
export function createLangfuseClient(keys: LangfuseKeys | null): LangfuseClient | null {
  return keys ? new LangfuseClient(keys) : null;
}

// WHY: the Research agent's trace id is derived from the answerId (see
// researchAgent.ts), so a thumbs up/down can be attached to the exact answer.
export async function scoreAnswer(
  langfuse: LangfuseClient | null,
  vote: { answerId: string; value: number; comment?: string | undefined },
): Promise<void> {
  if (!langfuse) return;
  try {
    langfuse.score.create({
      traceId: await createTraceId(vote.answerId),
      name: "user-feedback",
      value: vote.value,
      ...(vote.comment ? { comment: vote.comment } : {}),
    });
    await langfuse.score.flush();
  } catch (err) {
    // feedback is already saved in our database; Langfuse is a bonus
    logger.warn("langfuse score failed", { err: String(err) });
  }
}
