// =====================================================================
// ai/interviewer.ts — the Interviewer agent (streams replies to the expert).
// WHY streaming: a reply takes a few seconds to generate. Streaming sends
// each piece of text as soon as Claude writes it, so the expert sees the
// answer "typing" right away instead of staring at a spinner.
// =====================================================================
import type Anthropic from "@anthropic-ai/sdk";
import type { MessageRole } from "@insightpulse/shared";
import { AppError } from "../errors.js";
import { logUsage, REFUSAL_FALLBACK } from "./claude.js";
import { type ModelChoice, withFallback } from "./models.js";
import { observe } from "../telemetry.js";
import { numberedQuestions, type PromptStore } from "./prompts.js";

export type InterviewTurn = { role: MessageRole; content: string };

export type InterviewerInput = {
  anthropic: Anthropic;
  prompts: PromptStore;
  interviewId: string; // used as the trace "seed": one interview = one trace
  model: ModelChoice;
  topic: string;
  companyName: string;
  companyDetails: string;
  questions: string[];
  history: InterviewTurn[]; // the whole conversation so far, oldest first
  onText: (chunk: string) => void; // called for every streamed piece of text
};

// WHY: Claude's conversation must start with a "user" turn, but our stored
// transcript starts with the interviewer's greeting. So we add a short
// opening user line in front. The expert never sees it.
function toClaudeMessages(history: InterviewTurn[]): Anthropic.Beta.BetaMessageParam[] {
  return [
    { role: "user", content: "(The expert has opened the interview link and is ready.)" },
    ...history.map((turn) => ({ role: turn.role, content: turn.content })),
  ];
}

// WHY: produce the interviewer's next message, streaming text through
// onText, and return the full text at the end so the route can save it.
// Each turn is one "interview-turn" observation inside the interview's trace;
// the Claude call (with prompt, tokens and cost) appears nested under it.
export function streamInterviewerReply(
  input: InterviewerInput,
): Promise<{ text: string; model: string }> {
  const lastExpertMessage = input.history.at(-1)?.content;
  return observe(
    "interview-turn",
    {
      asType: "agent",
      traceSeed: input.interviewId,
      sessionId: input.interviewId,
      input: lastExpertMessage,
      metadata: { turn: input.history.length },
    },
    () => runInterviewer(input),
  );
}

// WHY: the actual Claude call, kept separate from the tracing wrapper.
async function runInterviewer(input: InterviewerInput): Promise<{ text: string; model: string }> {
  let sentAnyText = false;
  const system = await input.prompts.get("interviewer", {
    topic: input.topic,
    company: input.companyName || "(not given)",
    companyDetails: input.companyDetails || "(none given)",
    questions: numberedQuestions(input.questions),
  });

  return withFallback(input.model, async (model) => {
    try {
      const stream = input.anthropic.beta.messages.stream({
        model,
        // Spec fix: 400 was too small once thinking tokens are counted.
        max_tokens: 1024,
        // "low" effort: a short chat reply does not need deep reasoning,
        // and low effort answers faster and cheaper.
        output_config: { effort: "low" },
        system,
        messages: toClaudeMessages(input.history),
        ...REFUSAL_FALLBACK,
      });

      let text = "";
      for await (const event of stream) {
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
          text += event.delta.text;
          sentAnyText = true;
          input.onText(event.delta.text);
        }
      }
      const final = await stream.finalMessage();
      logUsage("interviewer", final.model ?? model, final.usage);

      if (final.stop_reason === "refusal" && text.trim() === "") {
        throw new AppError(502, "llm_refused", "The interviewer could not answer this message");
      }
      return { text, model: final.model ?? model };
    } catch (err) {
      // Once text has reached the expert we must NOT retry on another model,
      // or they would see two different replies glued together. Wrapping the
      // error in AppError stops withFallback from retrying.
      if (sentAnyText && !(err instanceof AppError)) {
        throw new AppError(502, "llm_stream_failed", "The reply was interrupted");
      }
      throw err;
    }
  });
}
