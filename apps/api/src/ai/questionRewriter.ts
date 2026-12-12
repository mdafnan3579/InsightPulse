// =====================================================================
// ai/questionRewriter.ts — rewords the researcher's questions for customers.
// WHY: researchers write questions from the company's side ("What could be
// the reason we are losing sales?"). Shown as-is, a customer doesn't know
// which company "we" is. The AI rewrites each one once per study
// ("What do you think is the reason Nike's sales have dropped recently?"),
// and we save the result so every later interview reuses it for free.
// If the AI is not configured or fails, the original wording is used, so
// an interview can always start.
// =====================================================================
import type Anthropic from "@anthropic-ai/sdk";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.js";
import { questions, type studies } from "../db/schema.js";
import type { AiDeps } from "../deps.js";
import { logger } from "../logger.js";
import { observe } from "../telemetry.js";
import { logUsage, REFUSAL_FALLBACK } from "./claude.js";
import { withFallback } from "./models.js";

const TOOL_NAME = "save_questions";

// WHY: a tool gives us structured output (a list of strings) instead of free text.
const saveQuestionsTool: Anthropic.Beta.BetaTool = {
  name: TOOL_NAME,
  description: "Save the rewritten, customer-facing questions in the original order.",
  strict: true,
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["questions"],
    properties: { questions: { type: "array", items: { type: "string" } } },
  },
};

type Company = { companyName: string; companyDetails: string };

// WHY: ask Claude to rewrite all questions in one call. Returns null (never
// throws) when there is no API key, the call fails, or the output looks
// wrong (e.g. a different number of questions), so callers can fall back.
export async function rewriteQuestions(
  ai: AiDeps,
  company: Company,
  original: string[],
): Promise<string[] | null> {
  const anthropic = ai.anthropic;
  if (!anthropic || original.length === 0) return null;
  const outputSchema = z.object({
    questions: z.array(z.string().trim().min(5).max(500)).length(original.length),
  });

  try {
    return await observe(
      "question-rewrite",
      { asType: "agent", input: original, metadata: { company: company.companyName } },
      async () => {
        const system = await ai.prompts.get("question-rewrite", {
          company: company.companyName || "the company",
          companyDetails: company.companyDetails || "(none given)",
        });
        const response = await withFallback(ai.models.rewrite, (model) =>
          anthropic.beta.messages.create({
            model,
            max_tokens: 2048,
            system,
            tools: [saveQuestionsTool],
            // Haiku can be forced to use the tool (thinking must be off);
            // Sonnet/Opus 5.5 only accept "auto".
            ...(model.startsWith("claude-haiku")
              ? {
                  tool_choice: { type: "tool" as const, name: TOOL_NAME },
                  thinking: { type: "disabled" as const },
                }
              : { tool_choice: { type: "auto" as const } }),
            messages: [
              {
                role: "user",
                content: `Questions:\n${original.map((q, i) => `${i + 1}. ${q}`).join("\n")}`,
              },
            ],
            ...REFUSAL_FALLBACK,
          }),
        );
        logUsage("rewrite", response.model ?? ai.models.rewrite.primary, response.usage);
        const call = response.content.find((b) => b.type === "tool_use" && b.name === TOOL_NAME);
        const parsed = outputSchema.safeParse(call?.type === "tool_use" ? call.input : null);
        if (!parsed.success) throw new Error("rewrite output had the wrong shape");
        return parsed.data.questions;
      },
    );
  } catch (err) {
    logger.warn("question rewrite failed, using original wording", { err: String(err) });
    return null;
  }
}

// WHY: the questions a customer should see for this study, in order. Uses
// the saved rewrites; if any are missing, rewrites once and saves them.
export async function ensureCustomerQuestions(
  ai: AiDeps,
  db: Db,
  study: Pick<typeof studies.$inferSelect, "id" | "companyName" | "companyDetails">,
): Promise<string[]> {
  const rows = await db
    .select({ id: questions.id, text: questions.text, customerText: questions.customerText })
    .from(questions)
    .where(eq(questions.studyId, study.id))
    .orderBy(asc(questions.position));
  if (rows.every((r) => r.customerText)) return rows.map((r) => r.customerText!);

  const rewritten = await rewriteQuestions(
    ai,
    study,
    rows.map((r) => r.text),
  );
  if (!rewritten) return rows.map((r) => r.customerText ?? r.text);

  await db.transaction(async (tx) => {
    for (const [i, row] of rows.entries()) {
      await tx
        .update(questions)
        .set({ customerText: rewritten[i]! })
        .where(eq(questions.id, row.id));
    }
  });
  return rewritten;
}
