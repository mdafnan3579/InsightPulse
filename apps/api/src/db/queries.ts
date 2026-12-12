// =====================================================================
// db/queries.ts — read-only questions we ask about a study's signals.
// WHY: the dashboard (routes), the Research agent (tools) and the Report
// agent all need the SAME numbers ("average sentiment per vendor", "weekly
// trend", "find quotes"). Writing each query once here keeps them identical
// everywhere and means a bug is fixed in one place.
// Every function takes `studyId` from OUR code, never from the AI, so the
// AI can only ever see the one study it was asked about.
// =====================================================================
import { and, desc, eq, gte, ilike, lt, lte, sql, type SQL } from "drizzle-orm";
import type { VendorSummary, WeeklySignal } from "@insightpulse/shared";
import type { Db } from "./client.js";
import { interviews, questions, signals, studies } from "./schema.js";

export type TimeRange = { from?: Date; to?: Date };

// WHY: builds the shared WHERE clause "this study, optionally this vendor and date range".
function signalFilter(studyId: string, range: TimeRange, vendor?: string): SQL | undefined {
  return and(
    eq(signals.studyId, studyId),
    range.from ? gte(signals.createdAt, range.from) : undefined,
    range.to ? lt(signals.createdAt, range.to) : undefined,
    vendor ? ilike(signals.vendor, vendor) : undefined,
  );
}

// WHY: the vendor table on the dashboard and the agent's "who is mentioned
// and how do people feel about them" question.
export async function vendorSummary(
  db: Db,
  studyId: string,
  range: TimeRange = {},
): Promise<VendorSummary[]> {
  const mentions = sql<number>`count(*)::int`;
  return db
    .select({
      vendor: signals.vendor,
      mentions,
      avgSentiment: sql<number>`round(avg(${signals.sentiment})::numeric, 3)::float8`,
      highIntent: sql<number>`(count(*) filter (where ${signals.purchaseIntent} = 'high'))::int`,
    })
    .from(signals)
    .where(signalFilter(studyId, range))
    .groupBy(signals.vendor)
    .orderBy(desc(mentions), signals.vendor);
}

// WHY: the sentiment chart. Grouping by week inside Postgres (date_trunc)
// returns ~50 small rows instead of thousands of raw signals.
export async function weeklySentiment(
  db: Db,
  studyId: string,
  range: TimeRange = {},
  vendor?: string,
): Promise<WeeklySignal[]> {
  const week = sql<string>`to_char(date_trunc('week', ${signals.createdAt} at time zone 'UTC'), 'YYYY-MM-DD')`;
  return db
    .select({
      week,
      vendor: signals.vendor,
      avgSentiment: sql<number>`round(avg(${signals.sentiment})::numeric, 3)::float8`,
      mentions: sql<number>`count(*)::int`,
    })
    .from(signals)
    .where(signalFilter(studyId, range, vendor))
    .groupBy(week, signals.vendor)
    .orderBy(week, signals.vendor);
}

export type QuoteRow = {
  vendor: string;
  sentiment: number;
  purchaseIntent: string;
  quote: string;
  createdAt: Date;
};

// WHY: answers must be backed by real quotes; this finds them.
export async function searchQuotes(
  db: Db,
  studyId: string,
  opts: TimeRange & {
    vendor?: string;
    keyword?: string;
    maxSentiment?: number;
    minSentiment?: number;
    limit?: number;
  },
): Promise<QuoteRow[]> {
  return db
    .select({
      vendor: signals.vendor,
      sentiment: signals.sentiment,
      purchaseIntent: signals.purchaseIntent,
      quote: signals.quote,
      createdAt: signals.createdAt,
    })
    .from(signals)
    .where(
      and(
        signalFilter(studyId, opts, opts.vendor),
        // escape % and _ so the keyword is matched literally
        opts.keyword
          ? ilike(signals.quote, `%${opts.keyword.replace(/[%_\\]/g, "\\$&")}%`)
          : undefined,
        opts.minSentiment !== undefined ? gte(signals.sentiment, opts.minSentiment) : undefined,
        opts.maxSentiment !== undefined ? lte(signals.sentiment, opts.maxSentiment) : undefined,
      ),
    )
    .orderBy(desc(signals.createdAt))
    .limit(Math.min(opts.limit ?? 10, 25));
}

// WHY: gives the agents basic context: topic, questions, how many interviews.
export async function studyOverview(db: Db, studyId: string) {
  const [study] = await db
    .select({ topic: studies.topic, status: studies.status })
    .from(studies)
    .where(eq(studies.id, studyId));
  if (!study) return null;
  const qs = await db
    .select({ position: questions.position, text: questions.text })
    .from(questions)
    .where(eq(questions.studyId, studyId))
    .orderBy(questions.position);
  const counts = await db
    .select({ status: interviews.status, n: sql<number>`count(*)::int` })
    .from(interviews)
    .where(eq(interviews.studyId, studyId))
    .groupBy(interviews.status);
  return { ...study, questions: qs.map((q) => q.text), interviews: counts };
}

// WHY: the Research and Report agents run their queries through this.
// Inside one transaction we (1) make it READ ONLY and (2) switch to the
// `agent_reader` role that only has SELECT rights. Even if the AI found a
// way to run a write, Postgres itself would refuse it.
export async function runAsAgentReader<T>(db: Db, fn: (reader: Db) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set transaction read only`);
    await tx.execute(sql`set local role agent_reader`);
    return fn(tx as unknown as Db);
  });
}
