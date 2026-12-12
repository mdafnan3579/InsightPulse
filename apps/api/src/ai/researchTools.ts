// =====================================================================
// ai/researchTools.ts — the database "tools" the Research agent may use.
// WHY: we do NOT let the AI write SQL. Instead we offer a few safe,
// pre-written queries ("tools"). The AI picks a tool and its arguments; OUR
// code checks the arguments with zod and runs the query as the read-only
// agent_reader role, always limited to the current study.
// =====================================================================
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { rangeToTimestamps } from "../lib/dates.js";
import type { Db } from "../db/client.js";
import { studies } from "../db/schema.js";
import { eq } from "drizzle-orm";
import type { Embedder } from "./embeddings.js";
import { searchPolicies } from "./policyStore.js";
import {
  runAsAgentReader,
  searchQuotes,
  studyOverview,
  vendorSummary,
  weeklySentiment,
} from "../db/queries.js";

const isoDate = z.iso.date().optional();

// Argument rules for each tool (zod double-checks what the model sends).
const inputSchemas = {
  study_overview: z.object({}),
  vendor_summary: z.object({ from: isoDate, to: isoDate }),
  sentiment_trend: z.object({ vendor: z.string().max(100).optional(), from: isoDate, to: isoDate }),
  search_quotes: z.object({
    vendor: z.string().max(100).optional(),
    keyword: z.string().max(100).optional(),
    minSentiment: z.number().min(-1).max(1).optional(),
    maxSentiment: z.number().min(-1).max(1).optional(),
    from: isoDate,
    to: isoDate,
    limit: z.number().int().min(1).max(25).optional(),
  }),
  search_policies: z.object({ query: z.string().min(2).max(500) }),
};
type ToolName = keyof typeof inputSchemas;

const dateProps = {
  from: { type: "string", description: "Start date, YYYY-MM-DD (inclusive)" },
  to: { type: "string", description: "End date, YYYY-MM-DD (inclusive)" },
};

// WHY: these descriptions are what the model reads to decide which tool fits.
export const researchTools: Anthropic.Beta.BetaTool[] = [
  {
    name: "study_overview",
    description:
      "Get the study topic, its questions and how many interviews are in progress or completed.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "vendor_summary",
    description:
      "Per vendor: number of mentions, average sentiment (-1..1) and count of high purchase intent. Optionally limit to a date range.",
    input_schema: { type: "object", properties: { ...dateProps } },
  },
  {
    name: "sentiment_trend",
    description:
      "Average sentiment per week per vendor, oldest first. Use it to see who is improving or declining.",
    input_schema: {
      type: "object",
      properties: {
        vendor: { type: "string", description: "Only this vendor (optional)" },
        ...dateProps,
      },
    },
  },
  {
    name: "search_quotes",
    description:
      "Find verbatim expert quotes, newest first. Filter by vendor, keyword, sentiment range or dates. Use it to back up claims.",
    input_schema: {
      type: "object",
      properties: {
        vendor: { type: "string" },
        keyword: { type: "string", description: "Word or phrase that must appear in the quote" },
        minSentiment: { type: "number" },
        maxSentiment: { type: "number" },
        limit: { type: "integer", description: "Max quotes, 1-25 (default 10)" },
        ...dateProps,
      },
    },
  },
  // RAG: lets the agent look up the company's own policy documents.
  {
    name: "search_policies",
    description:
      "Search the company's uploaded policy documents (e.g. pricing, returns, data, AI usage rules). Returns the most relevant passages with the document title. Use it when a question involves company rules or policies, or to check whether a policy could explain customer feedback.",
    input_schema: {
      type: "object",
      properties: {
        query: { type: "string", description: "What to look for, in plain words" },
      },
      required: ["query"],
    },
  },
];

// WHY: the one place that turns a tool call into a database query. Returns a
// JSON string because that is what goes back to the model as the tool result.
export async function runResearchTool(
  db: Db,
  studyId: string,
  name: string,
  input: unknown,
  embedder: Embedder | null = null,
): Promise<string> {
  if (!(name in inputSchemas)) throw new Error(`Unknown tool: ${name}`);
  const args = inputSchemas[name as ToolName].parse(input ?? {});

  const result = await runAsAgentReader(db, async (reader) => {
    switch (name as ToolName) {
      case "study_overview":
        return studyOverview(reader, studyId);
      case "vendor_summary":
        return vendorSummary(
          reader,
          studyId,
          rangeToTimestamps(args as { from?: string; to?: string }),
        );
      case "sentiment_trend": {
        const a = args as z.infer<typeof inputSchemas.sentiment_trend>;
        return weeklySentiment(reader, studyId, rangeToTimestamps(a), a.vendor);
      }
      case "search_quotes": {
        const a = args as z.infer<typeof inputSchemas.search_quotes>;
        return searchQuotes(reader, studyId, { ...a, ...rangeToTimestamps(a) });
      }
      case "search_policies": {
        // policies belong to the study's owner (shared by all their studies)
        const [study] = await reader
          .select({ ownerId: studies.ownerId })
          .from(studies)
          .where(eq(studies.id, studyId));
        if (!study) return { mode: "keyword", hits: [] };
        const a = args as z.infer<typeof inputSchemas.search_policies>;
        return searchPolicies(reader, embedder, study.ownerId, a.query);
      }
    }
  });
  return JSON.stringify(result);
}
