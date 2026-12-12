// Tests for the read-only role, the Research agent loop and the Report agent.
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_TOOL_STEPS } from "../src/ai/researchAgent.js";
import { writeWeeklyReports } from "../src/ai/reportAgent.js";
import { runAsAgentReader } from "../src/db/queries.js";
import { DEMO_EMAIL, DEMO_PASSWORD, seed } from "../src/db/seed.js";
import { reports, signals } from "../src/db/schema.js";
import request from "supertest";
import { fakeAnthropic, fakeMessage, setup, text, toolUse, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
let studyId: string;
let mode: "normal" | "loop" = "normal";
let turn = 0;

const fake = fakeAnthropic({
  create: (params) => {
    if ((params.system as string).includes("weekly research brief")) {
      return fakeMessage([text("## Top vendors\n- Snowflake")]);
    }
    if (mode === "loop") {
      // never stops asking for tools unless tools are forbidden
      const choice = params.tool_choice as { type: string };
      return choice.type === "none"
        ? fakeMessage([text("Final answer after the limit.")])
        : fakeMessage([toolUse("vendor_summary", {})], "tool_use");
    }
    turn++;
    return turn === 1
      ? fakeMessage(
          [
            toolUse("vendor_summary", {}),
            toolUse("search_quotes", { vendor: "Redshift", maxSentiment: 0 }),
          ],
          "tool_use",
        )
      : fakeMessage([text("Redshift is losing customers.")]);
  },
});

beforeAll(async () => {
  ctx = await setup(fake.client);
  ({ studyId } = await seed(ctx.handle.db));
});
afterAll(async () => {
  await ctx.handle.close();
});

describe("seed", () => {
  it("creates about 30 signals over 90 days", async () => {
    const [row] = (
      await ctx.handle.db.execute(
        sql`select count(*)::int as n, (max(created_at) - min(created_at)) > interval '60 days' as spread from signals`,
      )
    ).rows as [{ n: number; spread: boolean }];
    expect(row.n).toBe(30);
    expect(row.spread).toBe(true);
  });
});

describe("agent_reader role", () => {
  it("can read", async () => {
    const rows = await runAsAgentReader(ctx.handle.db, (r) => r.select().from(signals).limit(1));
    expect(rows).toHaveLength(1);
  });

  it("cannot INSERT — the research agent can never write", async () => {
    await expect(
      runAsAgentReader(ctx.handle.db, (r) =>
        r.insert(reports).values({ studyId, weekStart: "2026-01-05", body: "hacked" }),
      ),
    ).rejects.toThrow();
    const rows = await ctx.handle.db.select().from(reports);
    expect(rows).toHaveLength(0);
  });

  it("cannot read the users table (password hashes)", async () => {
    await expect(
      runAsAgentReader(ctx.handle.db, (r) => r.execute(sql`select * from users`)),
    ).rejects.toThrow();
  });
});

describe("research agent via /ask", () => {
  it("runs tools then answers", async () => {
    const agent = request.agent(ctx.app);
    await agent.post("/api/auth/login").send({ email: DEMO_EMAIL, password: DEMO_PASSWORD });
    const res = await agent
      .post(`/api/studies/${studyId}/ask`)
      .send({ question: "Which vendors are losing customers?" });
    expect(res.status).toBe(200);
    expect(res.body.answer).toBe("Redshift is losing customers.");
    expect(res.body.toolCalls).toBe(2);
    // the tool results that went back to the model contain real data
    const second = fake.calls.at(-1)!.params as { messages: { content: unknown }[] };
    expect(JSON.stringify(second.messages)).toContain("Redshift");
  });

  it("deep: true uses Opus", async () => {
    turn = 0;
    const agent = request.agent(ctx.app);
    await agent.post("/api/auth/login").send({ email: DEMO_EMAIL, password: DEMO_PASSWORD });
    await agent
      .post(`/api/studies/${studyId}/ask`)
      .send({ question: "Who is winning?", deep: true });
    expect((fake.calls.at(-1)!.params as { model: string }).model).toBe("claude-opus-5-5");
  });

  it(`stops after ${MAX_TOOL_STEPS} tool calls and forces a final answer`, async () => {
    mode = "loop";
    const before = fake.calls.length;
    const agent = request.agent(ctx.app);
    await agent.post("/api/auth/login").send({ email: DEMO_EMAIL, password: DEMO_PASSWORD });
    const res = await agent.post(`/api/studies/${studyId}/ask`).send({ question: "Loop forever?" });
    mode = "normal";
    expect(res.body.answer).toBe("Final answer after the limit.");
    expect(res.body.toolCalls).toBe(MAX_TOOL_STEPS);
    expect(fake.calls.length - before).toBe(MAX_TOOL_STEPS + 1);
  });
});

describe("report agent", () => {
  it("writes and saves a brief for each active study, and the route returns it", async () => {
    const result = await writeWeeklyReports(ctx.ai, ctx.handle.db);
    expect(result).toEqual({ ok: 1, failed: 0 });
    const agent = request.agent(ctx.app);
    await agent.post("/api/auth/login").send({ email: DEMO_EMAIL, password: DEMO_PASSWORD });
    const res = await agent.get(`/api/studies/${studyId}/reports`);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].body).toContain("Top vendors");
    // running again the same week replaces instead of duplicating
    await writeWeeklyReports(ctx.ai, ctx.handle.db);
    expect((await agent.get(`/api/studies/${studyId}/reports`)).body).toHaveLength(1);
  });
});

describe("dashboard endpoints", () => {
  it("vendors and weekly signals return grouped rows", async () => {
    const agent = request.agent(ctx.app);
    await agent.post("/api/auth/login").send({ email: DEMO_EMAIL, password: DEMO_PASSWORD });
    const vendors = await agent.get(`/api/studies/${studyId}/vendors`);
    expect(vendors.body.map((v: { vendor: string }) => v.vendor).sort()).toEqual([
      "BigQuery",
      "Databricks",
      "Redshift",
      "Snowflake",
    ]);
    const weekly = await agent.get(`/api/studies/${studyId}/signals/weekly`);
    expect(weekly.body.length).toBeGreaterThan(5);
    expect(weekly.body[0]).toMatchObject({
      week: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      avgSentiment: expect.any(Number),
    });
  });
});
