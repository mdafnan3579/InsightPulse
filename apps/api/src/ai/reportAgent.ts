// =====================================================================
// ai/reportAgent.ts — the Report agent (weekly brief).
// WHY: researchers want a summary without asking. Every Monday this gathers
// the numbers with the same read-only queries the Research agent uses, then
// asks Claude to write a short brief. Gathering data in code (instead of a
// tool loop) makes the weekly job predictable and cheap.
// =====================================================================
import type Anthropic from "@anthropic-ai/sdk";
import { and, eq } from "drizzle-orm";
import type { AiDeps } from "../deps.js";
import type { Db } from "../db/client.js";
import { runAsAgentReader, searchQuotes, studyOverview, vendorSummary } from "../db/queries.js";
import { reports, studies } from "../db/schema.js";
import { mondayOf } from "../lib/dates.js";
import { logger } from "../logger.js";
import { logUsage, REFUSAL_FALLBACK, requireAnthropic } from "./claude.js";
import { withFallback } from "./models.js";
import { observe } from "../telemetry.js";

const DAY = 86_400_000;

// WHY: collect this week's and the previous four weeks' numbers plus quotes.
async function gatherReportData(db: Db, studyId: string, now: Date) {
  const weekAgo = new Date(now.getTime() - 7 * DAY);
  const fiveWeeksAgo = new Date(now.getTime() - 35 * DAY);
  return runAsAgentReader(db, async (reader) => ({
    overview: await studyOverview(reader, studyId),
    thisWeek: await vendorSummary(reader, studyId, { from: weekAgo, to: now }),
    previousFourWeeks: await vendorSummary(reader, studyId, { from: fiveWeeksAgo, to: weekAgo }),
    recentQuotes: await searchQuotes(reader, studyId, { from: fiveWeeksAgo, to: now, limit: 12 }),
  }));
}

// WHY: one trace per study per week (seeded by study + week), so re-running
// the job for the same week adds to the same trace.
export function writeReportForStudy(
  ai: AiDeps,
  db: Db,
  studyId: string,
  now = new Date(),
): Promise<string> {
  return observe(
    "report-agent",
    { asType: "agent", traceSeed: `report:${studyId}:${mondayOf(now)}`, sessionId: studyId },
    () => runReport(ai, db, studyId, now),
  );
}

// WHY: write and save the brief for ONE study. Upsert = insert, or replace
// if this week's brief already exists (so re-running is safe).
async function runReport(ai: AiDeps, db: Db, studyId: string, now: Date): Promise<string> {
  const anthropic = requireAnthropic(ai.anthropic);
  const data = await gatherReportData(db, studyId, now);
  const system = await ai.prompts.get("report");

  const response = await withFallback(ai.models.report, (model: string) =>
    anthropic.beta.messages.create({
      model,
      max_tokens: 4000,
      output_config: { effort: "medium" },
      system,
      messages: [{ role: "user", content: `Study data (JSON):\n${JSON.stringify(data, null, 2)}` }],
      ...REFUSAL_FALLBACK,
    }),
  );
  logUsage("report", response.model, response.usage, { studyId });

  const body = response.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();

  const weekStart = mondayOf(now);
  await db
    .insert(reports)
    .values({ studyId, weekStart, body })
    .onConflictDoUpdate({
      target: [reports.studyId, reports.weekStart],
      set: { body, createdAt: new Date() },
    });
  return body;
}

// WHY: the weekly job: one brief per ACTIVE study. One failing study must not
// stop the others, so each runs in its own try/catch.
export async function writeWeeklyReports(ai: AiDeps, db: Db, now = new Date()) {
  const active = await db
    .select({ id: studies.id })
    .from(studies)
    .where(and(eq(studies.status, "active")));
  let ok = 0;
  let failed = 0;
  for (const study of active) {
    try {
      await writeReportForStudy(ai, db, study.id, now);
      ok++;
    } catch (err) {
      failed++;
      logger.error("weekly report failed", { studyId: study.id, err: String(err) });
    }
  }
  logger.info("weekly reports done", { ok, failed });
  return { ok, failed };
}
