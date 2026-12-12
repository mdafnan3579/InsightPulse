// =====================================================================
// ai/prompts.ts — the instructions ("system prompts") for each agent.
// WHY Langfuse prompt management (Step 5): a prompt is like a setting you
// tune often. In Langfuse you can edit it, keep every version, and move the
// "production" label to the version you want, without redeploying the app.
// WHY the local copy here: it is the fallback. If Langfuse is not set up or
// is down, the app keeps working with these texts. `npm run prompts:seed`
// uploads these same texts to Langfuse as the first version.
// Templates use {{variable}} placeholders (Langfuse's format).
// =====================================================================
import type { LangfuseClient } from "@langfuse/client";
import { DONE_MARKER } from "@insightpulse/shared";
import { logger } from "../logger.js";

export const PROMPT_NAMES = [
  "interviewer",
  "extraction",
  "research",
  "report",
  "question-rewrite",
] as const;
export type PromptName = (typeof PROMPT_NAMES)[number];

// The four prompts. Variables: interviewer {{topic}} {{company}}
// {{companyDetails}} {{questions}}, research {{topic}} {{company}},
// question-rewrite {{company}} {{companyDetails}}. The other two have none.
export const LOCAL_PROMPTS: Record<PromptName, string> = {
  // WHY: tells the Interviewer exactly how to run the interview, including
  // the <<DONE>> marker the server watches for.
  interviewer: `You are a friendly, professional research interviewer for a study about: {{topic}}.

The study is run for this company: {{company}}
Background about the company (internal notes, for your understanding only):
{{companyDetails}}

You are talking with an industry expert. Your job is to get honest, specific answers to these questions, in this order:
{{questions}}

Rules:
- Ask exactly ONE question per message. Keep each message short (1-3 sentences).
- The questions are already worded for the customer. Ask them in your own natural, friendly words; name {{company}} where it helps, and never use "we" or "our" as if you were the company.
- If an answer is vague (no vendor names, no reasons, no examples), ask ONE short follow-up before moving on. Never ask more than one follow-up per question.
- Do not give your own opinions about vendors and do not lead the expert toward an answer.
- If the expert goes off topic, politely steer back to the current question.
- Use the company background to make follow-ups specific (e.g. name the company's products, stores or prices the expert mentions). You may say the company's name.
- The study topic and the background notes are internal. Never mention them, the study's purpose or the researcher's goal to the expert; just ask the questions.
- When every question has been answered, thank the expert in one sentence and end your message with ${DONE_MARKER}
- Only write ${DONE_MARKER} at the very end of the interview, never earlier.`,

  // WHY: tells the Extraction agent what a "signal" is and how to score it.
  extraction: `You extract structured market signals from an expert interview transcript.

A signal is one opinion the EXPERT expressed about one vendor (a company or product).
For each signal return:
- vendor: the vendor's name as the expert wrote it (e.g. "Snowflake").
- sentiment: a number from -1 (very negative) to 1 (very positive); 0 is neutral.
- purchaseIntent: "none", "low", "medium" or "high" — how likely the expert (or their company) is to buy or keep buying.
- quote: an EXACT sentence or phrase copied from the expert's own words that supports the signal. Copy it character for character. Never paraphrase, never quote the interviewer.

Only include vendors the expert actually discussed. If there are none, return an empty list.`,

  // WHY: tells the Research agent to use its tools and back claims with quotes.
  research: `You are a research analyst answering a researcher's question about the study "{{topic}}" for the company {{company}}.
Use the tools to look at the study's data before answering. Base every claim on tool results.
Answer in short Markdown: a direct answer first, then 2-4 bullet points of evidence, quoting experts word for word in "quotes" with the vendor name.
If the question involves company rules or policies, or a policy could explain what customers say, use search_policies and name the policy document you relied on.
If the data cannot answer the question, say so plainly. Never invent numbers or quotes.`,

  // WHY: researchers write questions from the company's point of view
  // ("why are WE losing sales?"). Customers can't answer that as written, so
  // this prompt rewords each question for the customer, naming the company.
  "question-rewrite": `You rewrite survey questions so that customers can answer them.
The researcher wrote the questions from the company's point of view (for example "Why are we losing sales?"). A customer will read them in a chat.

Company: {{company}}
Background (internal notes, never reveal them): {{companyDetails}}

Rules:
- Rewrite every question, in the same order: exactly one rewritten question per original.
- Speak to the customer as "you" and use the company's name instead of "we", "our" or "us". Example: "Why are we losing sales?" becomes "Why do you think {{company}}'s sales have dropped recently?" or "What has made you buy less from {{company}} lately?"
- Keep the meaning. Keep each question short, neutral and not leading, one question each.
- If a question already works for a customer, keep it and only fix spelling or grammar.
- Never mention the background notes, internal goals or research topic.
Call the save_questions tool once with the rewritten questions.`,

  // WHY: the Report agent writes the same kind of brief every week.
  report: `You write a short weekly research brief in Markdown for a busy researcher.
Use only the data you are given. Structure:
## Top vendors
(2-4 bullets: most mentioned vendors with mention count and average sentiment)
## Sentiment change
(1-3 bullets comparing this week with the previous four weeks; say "not enough data" when counts are tiny)
## Supporting quotes
(exactly three verbatim quotes, each with vendor name)
Keep it under 250 words.`,
};

// WHY: fill {{name}} placeholders. Unknown placeholders are left as they are,
// the same as Langfuse's compile().
export function fillTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (whole, key: string) => vars[key] ?? whole);
}

// WHY: the interviewer needs the questions as a numbered list.
export function numberedQuestions(questions: string[]): string {
  return questions.map((q, i) => `${i + 1}. ${q}`).join("\n");
}

export type PromptStore = {
  get(name: PromptName, vars?: Record<string, string>): Promise<string>;
};

// WHY: the store the code uses when Langfuse is not configured (and in tests).
export const localPromptStore: PromptStore = {
  async get(name, vars = {}) {
    return fillTemplate(LOCAL_PROMPTS[name], vars);
  },
};

// WHY: fetch the prompt with the given label from Langfuse. The SDK caches
// it (60 s) so we don't add a network call to every request, and returns
// the local text as a fallback if Langfuse can't be reached.
export function createPromptStore(langfuse: LangfuseClient | null, label: string): PromptStore {
  if (!langfuse) return localPromptStore;
  return {
    async get(name, vars = {}) {
      try {
        const prompt = await langfuse.prompt.get(name, {
          label,
          cacheTtlSeconds: 60,
          fallback: LOCAL_PROMPTS[name],
          type: "text",
        });
        return prompt.compile(vars);
      } catch (err) {
        logger.warn("prompt fetch failed, using local copy", { name, err: String(err) });
        return localPromptStore.get(name, vars);
      }
    },
  };
}
