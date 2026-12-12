// =====================================================================
// ai/researchAgent.ts — the Research agent ("Ask" box).
// WHY an agent (a loop) and not one call: to answer "which vendors are
// losing customers?" the model may first look at the vendor summary, then the
// weekly trend, then search for quotes. Each step depends on the last one.
// We loop: model asks for a tool → we run it → we send the result back →
// repeat, until the model writes its final answer (max 6 tool steps).
// =====================================================================
import type Anthropic from "@anthropic-ai/sdk";
import type { AiDeps } from "../deps.js";
import type { Db } from "../db/client.js";
import { logger } from "../logger.js";
import { logUsage, REFUSAL_FALLBACK, requireAnthropic } from "./claude.js";
import { withFallback } from "./models.js";
import { observe } from "../telemetry.js";
import { researchTools, runResearchTool } from "./researchTools.js";

export const MAX_TOOL_STEPS = 6;

type AskArgs = {
  ai: AiDeps;
  db: Db;
  /** id returned to the browser; also seeds the trace id so feedback can find it */
  answerId: string;
  userId: string;
  studyId: string;
  topic: string;
  company?: string;
  question: string;
  deep: boolean;
};

// WHY: run every tool the model asked for in this turn and package the
// results. A failing tool returns is_error so the model can try something else.
async function runToolCalls(
  db: Db,
  embedder: AiDeps["embedder"],
  studyId: string,
  content: Anthropic.Beta.BetaContentBlock[],
): Promise<Anthropic.Beta.BetaToolResultBlockParam[]> {
  const calls = content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
  return Promise.all(
    calls.map(async (call) => {
      try {
        const output = await runResearchTool(db, studyId, call.name, call.input, embedder);
        return { type: "tool_result" as const, tool_use_id: call.id, content: output };
      } catch (err) {
        logger.warn("research tool failed", { tool: call.name, err: String(err) });
        return {
          type: "tool_result" as const,
          tool_use_id: call.id,
          content: `Tool error: ${err instanceof Error ? err.message : String(err)}`,
          is_error: true,
        };
      }
    }),
  );
}

type AskResult = { answer: string; model: string; toolCalls: number };

// WHY: one trace per question. The trace id comes from answerId, so a later
// thumbs up/down (POST /api/feedback) becomes a score on this exact trace.
export function askResearchAgent(args: AskArgs): Promise<AskResult> {
  return observe(
    "research-agent",
    {
      asType: "agent",
      traceSeed: args.answerId,
      userId: args.userId,
      sessionId: args.studyId,
      input: args.question,
      metadata: { deep: args.deep },
    },
    () => runResearchAgent(args),
  );
}

// WHY: the main loop. Returns the final Markdown answer.
async function runResearchAgent(args: AskArgs): Promise<AskResult> {
  const anthropic = requireAnthropic(args.ai.anthropic);
  const system = await args.ai.prompts.get("research", {
    topic: args.topic,
    company: args.company || "(not given)",
  });
  const choice = args.deep ? args.ai.models.agentDeep : args.ai.models.agent;
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: args.question }];
  let toolCalls = 0;
  let usedModel = choice.primary;

  for (let step = 0; step <= MAX_TOOL_STEPS; step++) {
    const outOfSteps = toolCalls >= MAX_TOOL_STEPS;
    const response = await withFallback(choice, (model) =>
      anthropic.beta.messages.create({
        model,
        max_tokens: 16000,
        // deep answers think harder; normal answers stay quick
        output_config: { effort: args.deep ? "high" : "medium" },
        system,
        tools: researchTools,
        // after 6 tool calls we forbid more tools so the model must answer
        tool_choice: { type: outOfSteps ? "none" : "auto" },
        messages,
        ...REFUSAL_FALLBACK,
      }),
    );
    usedModel = response.model ?? usedModel;
    logUsage(args.deep ? "agentDeep" : "agent", usedModel, response.usage, { step });

    if (response.stop_reason === "refusal") {
      return { answer: "I can't help with that question.", model: usedModel, toolCalls };
    }

    if (response.stop_reason === "tool_use" && !outOfSteps) {
      // Keep the model's full turn (including any thinking blocks) unchanged.
      messages.push({ role: "assistant", content: response.content });
      const results = await runToolCalls(args.db, args.ai.embedder, args.studyId, response.content);
      toolCalls += results.length;
      messages.push({ role: "user", content: results });
      continue;
    }

    const answer = response.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();
    return {
      answer: answer || "I could not find an answer in the data.",
      model: usedModel,
      toolCalls,
    };
  }
  return { answer: "I could not finish within the step limit.", model: usedModel, toolCalls };
}
