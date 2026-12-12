// =====================================================================
// db/seed.ts — demo data.
// WHY: an empty dashboard teaches nothing. The seed creates a demo user,
// one active study, 10 finished interviews and 30 signals spread over the
// last 90 days, so charts, tables, Ask and Reports have data immediately.
// Every quote really appears in its transcript (like real extraction).
// =====================================================================
import { eq } from "drizzle-orm";
import { hashPassword } from "../auth/password.js";
import type { Db } from "./client.js";
import { interviews, messages, questions, signals, studies, users } from "./schema.js";

export const DEMO_EMAIL = "demo@insightpulse.dev";
export const DEMO_PASSWORD = "demo-password-123";

const TOPIC = "Cloud data warehouse buying decisions";
const QUESTIONS = [
  "Which data warehouse vendors does your team use or evaluate today?",
  "What made you choose your current main vendor?",
  "What frustrates you most about it?",
  "How has your opinion of each vendor changed over the last year?",
  "How likely are you to increase spend with them next year, and why?",
  "Which vendor do you think is winning, and what would make you switch?",
];

type Q = { sentiment: number; intent: "none" | "low" | "medium" | "high"; quote: string };

// Quotes per vendor, ordered old → new, so trends appear on the chart:
// Snowflake steady, Databricks improving, Redshift declining, BigQuery flat.
const QUOTES: Record<string, Q[]> = {
  Snowflake: [
    { sentiment: 0.6, intent: "high", quote: "Snowflake just works for our analysts, zero tuning" },
    {
      sentiment: 0.4,
      intent: "medium",
      quote: "Snowflake is great but the credit bill keeps surprising finance",
    },
    {
      sentiment: 0.5,
      intent: "high",
      quote: "we are moving two more teams onto Snowflake this quarter",
    },
    {
      sentiment: 0.3,
      intent: "medium",
      quote: "Snowflake pricing is the only thing that worries me",
    },
    {
      sentiment: 0.6,
      intent: "high",
      quote: "Snowflake support solved our outage in under an hour",
    },
    { sentiment: 0.5, intent: "medium", quote: "Snowflake is still our default for new projects" },
    {
      sentiment: 0.4,
      intent: "medium",
      quote: "Snowflake Cortex is interesting but we have not adopted it",
    },
    { sentiment: 0.5, intent: "high", quote: "I would renew Snowflake tomorrow" },
  ],
  Databricks: [
    { sentiment: -0.3, intent: "low", quote: "Databricks felt too complex for our SQL people" },
    { sentiment: -0.1, intent: "low", quote: "Databricks needs a platform team to babysit it" },
    {
      sentiment: 0.2,
      intent: "medium",
      quote: "the new Databricks SQL warehouse is much easier than before",
    },
    { sentiment: 0.4, intent: "medium", quote: "Databricks is where our ML and BI finally meet" },
    { sentiment: 0.6, intent: "high", quote: "we are piloting Databricks to replace two tools" },
    {
      sentiment: 0.7,
      intent: "high",
      quote: "Databricks pricing is now clearly cheaper for our workloads",
    },
    { sentiment: 0.7, intent: "high", quote: "Databricks is winning the AI use cases for us" },
    {
      sentiment: 0.8,
      intent: "high",
      quote: "Databricks will get most of our new budget next year",
    },
  ],
  Redshift: [
    {
      sentiment: 0.2,
      intent: "medium",
      quote: "Redshift is fine because everything else we run is on AWS",
    },
    {
      sentiment: 0.0,
      intent: "low",
      quote: "Redshift does the job but nobody is excited about it",
    },
    {
      sentiment: -0.2,
      intent: "low",
      quote: "Redshift concurrency limits hurt us every month end",
    },
    { sentiment: -0.4, intent: "low", quote: "we keep fighting vacuum and sort keys on Redshift" },
    { sentiment: -0.5, intent: "none", quote: "we are planning to migrate off Redshift next year" },
    { sentiment: -0.6, intent: "none", quote: "Redshift feels like it stopped improving" },
    {
      sentiment: -0.7,
      intent: "none",
      quote: "we have already moved half our Redshift tables out",
    },
  ],
  BigQuery: [
    { sentiment: 0.3, intent: "medium", quote: "BigQuery is unbeatable for ad hoc exploration" },
    { sentiment: 0.0, intent: "low", quote: "BigQuery slot pricing confuses everyone" },
    { sentiment: 0.2, intent: "medium", quote: "BigQuery works well with our Looker dashboards" },
    { sentiment: 0.1, intent: "low", quote: "BigQuery is fine but we are not a Google shop" },
    { sentiment: 0.2, intent: "medium", quote: "BigQuery is solid and boring, which is good" },
    { sentiment: 0.1, intent: "low", quote: "BigQuery would be my second choice" },
    { sentiment: 0.0, intent: "low", quote: "BigQuery has not changed much for us this year" },
  ],
};

// WHY: wipe old demo data and insert fresh data. Safe to run many times.
export async function seed(db: Db, now = new Date()) {
  await db.delete(users).where(eq(users.email, DEMO_EMAIL)); // cascades to studies etc.

  const [user] = await db
    .insert(users)
    .values({ email: DEMO_EMAIL, passwordHash: await hashPassword(DEMO_PASSWORD) })
    .returning();
  const [study] = await db
    .insert(studies)
    .values({
      ownerId: user!.id,
      topic: TOPIC,
      companyName: "Northwind Analytics",
      companyDetails:
        "Mid-size retail analytics firm choosing a cloud data warehouse; current stack is on AWS Redshift.",
      status: "active",
      shareToken: "demo-share-token-0123456789",
    })
    .returning();
  await db
    .insert(questions)
    .values(QUESTIONS.map((text, i) => ({ studyId: study!.id, position: i + 1, text })));

  // Flatten quotes in time order: round-robin across vendors → 29 signals,
  // plus one extra so we have 30.
  const vendors = Object.keys(QUOTES);
  const queue: { vendor: string; q: Q }[] = [];
  for (let i = 0; queue.length < 30; i++) {
    const vendor = vendors[i % vendors.length]!;
    const list = QUOTES[vendor]!;
    const q = list[Math.floor(i / vendors.length) % list.length]!;
    queue.push({ vendor, q });
  }

  // 10 interviews, 3 signals each, spread evenly over the last 90 days.
  let signalCount = 0;
  for (let n = 0; n < 10; n++) {
    const daysAgo = 90 - n * 9;
    const completedAt = new Date(now.getTime() - daysAgo * 86_400_000);
    const picks = queue.slice(n * 3, n * 3 + 3);
    const [interview] = await db
      .insert(interviews)
      .values({ studyId: study!.id, status: "completed", startedAt: completedAt, completedAt })
      .returning();
    const t = (min: number) => new Date(completedAt.getTime() + min * 60_000);
    await db.insert(messages).values([
      {
        interviewId: interview!.id,
        role: "assistant",
        content: `Hi! First question: ${QUESTIONS[0]}`,
        createdAt: t(0),
      },
      {
        interviewId: interview!.id,
        role: "user",
        content: `We look at ${picks.map((p) => p.vendor).join(", ")}. Honestly, ${picks[0]!.q.quote}.`,
        createdAt: t(1),
      },
      { interviewId: interview!.id, role: "assistant", content: QUESTIONS[3]!, createdAt: t(2) },
      {
        interviewId: interview!.id,
        role: "user",
        content: `Well, ${picks[1]!.q.quote}. And ${picks[2]!.q.quote}.`,
        createdAt: t(3),
      },
      {
        interviewId: interview!.id,
        role: "assistant",
        content: "Thank you, that is everything I needed!",
        createdAt: t(4),
      },
    ]);
    await db.insert(signals).values(
      picks.map((p) => ({
        studyId: study!.id,
        interviewId: interview!.id,
        vendor: p.vendor,
        sentiment: p.q.sentiment,
        purchaseIntent: p.q.intent,
        quote: p.q.quote,
        createdAt: completedAt,
      })),
    );
    signalCount += picks.length;
  }
  return { userId: user!.id, studyId: study!.id, signals: signalCount };
}
