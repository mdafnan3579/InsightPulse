// Tests for the Extraction agent, the grounding filter and the job.
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { filterGroundedSignals, normalizeForMatch } from "../src/ai/grounding.js";
import { buildModelRegistry } from "../src/ai/models.js";
import { interviews, messages, signals, studies, users } from "../src/db/schema.js";
import { processExtraction } from "../src/jobs/extractionJob.js";
import { fakeAnthropic, fakeMessage, setup, testConfig, toolUse, type TestCtx } from "./helpers.js";

describe("grounding filter", () => {
  it("normalises case, spaces, curly quotes and edge punctuation", () => {
    expect(normalizeForMatch("  \u201CHello   World!\u201D ")).toBe("hello world");
  });

  it("keeps quotes found in the expert text and drops invented ones", () => {
    const expert = "Honestly, Snowflake just works for our analysts.";
    const { kept, dropped } = filterGroundedSignals(
      [
        {
          vendor: "Snowflake",
          sentiment: 0.6,
          purchaseIntent: "high",
          quote: "snowflake just WORKS for our analysts",
        },
        {
          vendor: "Redshift",
          sentiment: -0.5,
          purchaseIntent: "none",
          quote: "Redshift is terrible",
        },
      ],
      expert,
    );
    expect(kept.map((s) => s.vendor)).toEqual(["Snowflake"]);
    expect(dropped.map((s) => s.vendor)).toEqual(["Redshift"]);
  });
});

describe("extraction job", () => {
  let ctx: TestCtx;
  let interviewId: string;
  const fake = fakeAnthropic({
    create: () =>
      fakeMessage(
        [
          toolUse("record_signals", {
            signals: [
              {
                vendor: "Snowflake",
                sentiment: 0.7,
                purchaseIntent: "high",
                quote: "Snowflake is fast",
              },
              {
                vendor: "Redshift",
                sentiment: -0.4,
                purchaseIntent: "low",
                quote: "a quote nobody said",
              },
              { vendor: "Bad", sentiment: 5, purchaseIntent: "high", quote: "Snowflake is fast" }, // invalid range
            ],
          }),
        ],
        "tool_use",
      ),
  });

  beforeAll(async () => {
    ctx = await setup(fake.client);
    const db = ctx.handle.db;
    const [u] = await db
      .insert(users)
      .values({ email: "x@example.com", passwordHash: "x" })
      .returning();
    const [s] = await db
      .insert(studies)
      .values({ ownerId: u!.id, topic: "T", shareToken: "tok-1234567890", status: "active" })
      .returning();
    const [i] = await db
      .insert(interviews)
      .values({ studyId: s!.id, status: "completed", completedAt: new Date() })
      .returning();
    interviewId = i!.id;
    await db.insert(messages).values([
      { interviewId, role: "assistant", content: "Which vendors?" },
      { interviewId, role: "user", content: "Snowflake is fast, Redshift is ok." },
    ]);
  });
  afterAll(async () => {
    await ctx.handle.close();
  });

  it("saves only valid, grounded signals", async () => {
    const result = await processExtraction(ctx.ai, ctx.handle.db, interviewId);
    expect(result.saved).toBe(1);
    const rows = await ctx.handle.db
      .select()
      .from(signals)
      .where(eq(signals.interviewId, interviewId));
    expect(rows.map((r) => r.vendor)).toEqual(["Snowflake"]);
  });

  it("is idempotent: running twice does not duplicate signals", async () => {
    await processExtraction(ctx.ai, ctx.handle.db, interviewId);
    const rows = await ctx.handle.db
      .select()
      .from(signals)
      .where(eq(signals.interviewId, interviewId));
    expect(rows).toHaveLength(1);
  });

  it("Haiku forces the tool with thinking disabled", () => {
    const params = fake.calls.at(-1)!.params as Record<string, unknown>;
    expect(params.model).toBe("claude-haiku-5-5");
    expect(params.tool_choice).toEqual({ type: "tool", name: "record_signals" });
    expect(params.thinking).toEqual({ type: "disabled" });
  });

  it("Sonnet (no forced tools) uses tool_choice auto and no thinking override", async () => {
    ctx.ai.models = buildModelRegistry({ ...testConfig, MODEL_EXTRACTION: "claude-sonnet-5-5" });
    await processExtraction(ctx.ai, ctx.handle.db, interviewId);
    const params = fake.calls.at(-1)!.params as Record<string, unknown>;
    expect(params.model).toBe("claude-sonnet-5-5");
    expect(params.tool_choice).toEqual({ type: "auto" });
    expect(params.thinking).toBeUndefined();
  });
});
