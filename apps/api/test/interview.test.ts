// Tests for the public interview flow with a fake streaming Claude.
import request from "supertest";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DONE_MARKER } from "@insightpulse/shared";
import { interviews, messages } from "../src/db/schema.js";
import { fakeAnthropic, sampleStudy, setup, signedInAgent, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
let shareToken: string;
let studyId: string;
let researcher: Awaited<ReturnType<typeof signedInAgent>>;
// what the fake Claude will do next
let nextReply: () => string[] = () => ["Thanks! ", "Next question: why?"];
const fake = fakeAnthropic({ stream: () => nextReply() });

beforeAll(async () => {
  ctx = await setup(fake.client);
  researcher = await signedInAgent(ctx.app, "r@example.com");
  const created = await researcher.post("/api/studies").send(sampleStudy);
  shareToken = created.body.shareToken;
  studyId = created.body.id;
});
afterAll(async () => {
  await ctx.handle.close();
});

async function countMessages(interviewId: string) {
  return (await ctx.handle.db.select().from(messages).where(eq(messages.interviewId, interviewId)))
    .length;
}

describe("public interview", () => {
  it("refuses to start while the study is a draft", async () => {
    const res = await request(ctx.app).post("/api/public/interviews").send({ shareToken });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("study_not_active");
  });

  it("404s for an unknown share token", async () => {
    const res = await request(ctx.app)
      .post("/api/public/interviews")
      .send({ shareToken: "x".repeat(30) });
    expect(res.status).toBe(404);
  });

  it("starts with a greeting containing the first question", async () => {
    await researcher.patch(`/api/studies/${studyId}`).send({ status: "active" });
    const res = await request(ctx.app).post("/api/public/interviews").send({ shareToken });
    expect(res.status).toBe(201);
    expect(res.body.messages[0].role).toBe("assistant");
    expect(res.body.messages[0].content).toContain(sampleStudy.questions[0]);
    // people can tell which company the survey is for
    expect(res.body.companyName).toBe(sampleStudy.companyName);
    expect(res.body.messages[0].content).toContain(
      `short interview about your experience with ${sampleStudy.companyName}`,
    );
  });

  it("never shows the internal topic to the person answering", async () => {
    const res = await request(ctx.app).post("/api/public/interviews").send({ shareToken });
    expect(res.body.topic).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain(sampleStudy.topic);
    const resumed = await request(ctx.app).get(`/api/public/interviews/${res.body.interviewId}`);
    expect(JSON.stringify(resumed.body)).not.toContain(sampleStudy.topic);
  });

  it("streams the reply and saves both messages", async () => {
    const start = await request(ctx.app).post("/api/public/interviews").send({ shareToken });
    const id = start.body.interviewId as string;
    nextReply = () => ["Thanks! ", "Next question: why?"];
    const res = await request(ctx.app)
      .post(`/api/public/interviews/${id}/messages`)
      .send({ content: "We use Snowflake." });
    expect(res.status).toBe(200);
    expect(res.text).toBe("Thanks! Next question: why?");
    expect(await countMessages(id)).toBe(3); // greeting + expert + reply
    // the interviewer got the full history and the right settings
    const params = fake.calls.at(-1)!.params as {
      max_tokens: number;
      messages: unknown[];
      system: string;
    };
    expect(params.max_tokens).toBe(1024);
    expect(params.messages).toHaveLength(3); // opener line + greeting + expert answer
    // the AI knows which company the study is for, and its background
    expect(params.system).toContain(sampleStudy.companyName);
    expect(params.system).toContain(sampleStudy.companyDetails);
  });

  it("returns 502 and deletes the saved expert message if Claude fails", async () => {
    const start = await request(ctx.app).post("/api/public/interviews").send({ shareToken });
    const id = start.body.interviewId as string;
    nextReply = () => {
      throw new Error("boom");
    };
    const res = await request(ctx.app)
      .post(`/api/public/interviews/${id}/messages`)
      .send({ content: "Hello" });
    expect(res.status).toBe(502);
    expect(res.body.code).toBe("llm_failed");
    expect(await countMessages(id)).toBe(1); // only the greeting is left — no duplicate on retry
  });

  it("marks the interview completed on <<DONE>>, strips the marker and queues extraction", async () => {
    const start = await request(ctx.app).post("/api/public/interviews").send({ shareToken });
    const id = start.body.interviewId as string;
    nextReply = () => ["Thank you for your time! ", DONE_MARKER];
    const res = await request(ctx.app)
      .post(`/api/public/interviews/${id}/messages`)
      .send({ content: "That's all." });
    expect(res.status).toBe(200);
    const [row] = await ctx.handle.db.select().from(interviews).where(eq(interviews.id, id));
    expect(row!.status).toBe("completed");
    expect(row!.completedAt).not.toBeNull();
    expect(ctx.jobs.queued).toContain(id);
    const saved = await ctx.handle.db.select().from(messages).where(eq(messages.interviewId, id));
    expect(saved.some((m) => m.content.includes(DONE_MARKER))).toBe(false);
    // no more messages after completion
    const again = await request(ctx.app)
      .post(`/api/public/interviews/${id}/messages`)
      .send({ content: "one more" });
    expect(again.status).toBe(409);
  });

  it("lets the expert reload the transcript", async () => {
    const start = await request(ctx.app).post("/api/public/interviews").send({ shareToken });
    const res = await request(ctx.app).get(`/api/public/interviews/${start.body.interviewId}`);
    expect(res.status).toBe(200);
    expect(res.body.messages).toHaveLength(1);
    expect(res.body.status).toBe("in_progress");
  });

  it("the researcher sees transcripts", async () => {
    const list = await researcher.get(`/api/studies/${studyId}/interviews?limit=50`);
    expect(list.status).toBe(200);
    expect(list.body.items.length).toBeGreaterThan(0);
    const detail = await researcher.get(
      `/api/studies/${studyId}/interviews/${list.body.items[0].id}`,
    );
    expect(detail.status).toBe(200);
    expect(Array.isArray(detail.body.messages)).toBe(true);
  });
});
