// =====================================================================
// ai/extraction.ts — the Extraction agent.
// WHY: a finished transcript is free text. Charts need numbers. This agent
// reads the transcript and returns structured "signals" (vendor, sentiment,
// purchase intent, quote). We validate every signal with zod and drop any
// whose quote is not really in the transcript.
// =====================================================================
import type Anthropic from "@anthropic-ai/sdk";
import { type ExtractedSignal, extractedSignalSchema } from "@insightpulse/shared";
import { z } from "zod";
import { AppError } from "../errors.js";
import { logger } from "../logger.js";
import { logUsage, REFUSAL_FALLBACK, requireAnthropic } from "./claude.js";
import { filterGroundedSignals } from "./grounding.js";
import { QWEN, withFallback } from "./models.js";
import { qwenJson } from "./providers/qwen.js";
import { observe } from "../telemetry.js";
import type { AiDeps } from "../deps.js";
import type { InterviewTurn } from "./interviewer.js";

const TOOL_NAME = "record_signals";

// WHY: a "tool" with a JSON schema is how we get reliable structured output
// from Claude: the model fills in the tool's input, which must match this
// shape. (zod still double-checks ranges like -1..1 afterwards.)
const recordSignalsTool: Anthropic.Beta.BetaTool = {
  name: TOOL_NAME,
  description: "Record every vendor signal found in the expert's answers.",
  strict: true,
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["signals"],
    properties: {
      signals: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["vendor", "sentiment", "purchaseIntent", "quote"],
          properties: {
            vendor: { type: "string" },
            sentiment: { type: "number", description: "-1 very negative … 1 very positive" },
            purchaseIntent: { type: "string", enum: ["none", "low", "medium", "high"] },
            quote: { type: "string", description: "Exact words copied from the expert" },
          },
        },
      },
    },
  },
};

// WHY: turn the chat into a plain script the model can read.
function transcriptText(turns: InterviewTurn[]): string {
  return turns
    .map((t) => `${t.role === "user" ? "EXPERT" : "INTERVIEWER"}: ${t.content}`)
    .join("\n\n");
}

// WHY: validate each signal separately, so one bad item doesn't throw away
// the good ones.
function validateSignals(raw: unknown): { valid: ExtractedSignal[]; invalid: number } {
  const list = z.object({ signals: z.array(z.unknown()) }).safeParse(raw);
  if (!list.success)
    throw new AppError(502, "llm_bad_output", "Extraction output had the wrong shape");
  const valid: ExtractedSignal[] = [];
  let invalid = 0;
  for (const item of list.data.signals) {
    const parsed = extractedSignalSchema.safeParse(item);
    if (parsed.success) valid.push(parsed.data);
    else invalid++;
  }
  return { valid, invalid };
}

// WHY: ask Claude to fill in the record_signals tool.
async function extractWithClaude(
  anthropic: Anthropic,
  model: string,
  system: string,
  transcript: string,
): Promise<unknown> {
  // Haiku 5.5 supports FORCING a specific tool, but only with thinking
  // switched off. Sonnet/Opus 5.5 don't allow forcing a tool, so for them we
  // offer the tool ("auto") and the prompt tells the model to use it.
  const canForceTool = model.startsWith("claude-haiku");
  const response = await anthropic.beta.messages.create({
    model,
    max_tokens: 4096,
    system,
    tools: [recordSignalsTool],
    ...(canForceTool
      ? {
          tool_choice: { type: "tool" as const, name: TOOL_NAME },
          thinking: { type: "disabled" as const },
        }
      : { tool_choice: { type: "auto" as const } }),
    messages: [
      {
        role: "user",
        content: `Transcript:\n\n${transcript}\n\nCall the ${TOOL_NAME} tool once with every signal you find.`,
      },
    ],
    ...REFUSAL_FALLBACK,
  });
  logUsage("extraction", response.model ?? model, response.usage);
  const toolUse = response.content.find((b) => b.type === "tool_use" && b.name === TOOL_NAME);
  if (!toolUse || toolUse.type !== "tool_use") {
    throw new AppError(502, "llm_no_tool_call", `Extraction model did not call ${TOOL_NAME}`);
  }
  return toolUse.input;
}

// WHY: the single entry point the worker calls for one finished interview.
// Traced as an "extraction" agent so the trace shows its input size, the
// Claude call, and how many signals were kept or dropped.
export function extractSignals(ai: AiDeps, turns: InterviewTurn[]) {
  return observe("extraction", { asType: "agent", metadata: { turns: turns.length } }, () =>
    runExtraction(ai, turns),
  );
}

// WHY: the extraction logic itself, separate from the tracing wrapper.
async function runExtraction(ai: AiDeps, turns: InterviewTurn[]) {
  const transcript = transcriptText(turns);
  const choice = ai.models.extraction;
  const system = await ai.prompts.get("extraction");

  const raw =
    choice.primary === QWEN
      ? await qwenJson(
          ai.qwen,
          "extraction",
          `${system}\n\nReply with JSON only: {"signals":[{"vendor":string,"sentiment":number,"purchaseIntent":"none"|"low"|"medium"|"high","quote":string}]}`,
          transcript,
        )
      : await withFallback(choice, (model) =>
          extractWithClaude(requireAnthropic(ai.anthropic), model, system, transcript),
        );

  const { valid, invalid } = validateSignals(raw);
  const expertText = turns
    .filter((t) => t.role === "user")
    .map((t) => t.content)
    .join("\n");
  const { kept, dropped } = filterGroundedSignals(valid, expertText);

  if (invalid > 0 || dropped.length > 0) {
    logger.warn("extraction dropped signals", {
      invalid,
      ungrounded: dropped.length,
      ungroundedQuotes: dropped.map((d) => d.quote.slice(0, 80)),
    });
  }
  return { signals: kept, dropped: dropped.length, invalid };
}
