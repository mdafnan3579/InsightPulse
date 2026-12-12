// Tests for customer-facing questions (ai/questionRewriter.ts).
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  fakeAnthropic,
  fakeMessage,
  sampleStudy,
  setup,
  signedInAgent,
  toolUse,
  type TestCtx,
} from "./helpers.js";

const reworded = (company: string) =>
  sampleStudy.questions.map((q, i) => `(${company}) customer version ${i + 1}: ${q}`);

let ctx: TestCtx;
let researcher: Awaited<ReturnType<typeof signedInAgent>>;
let failRewrite = false;
let companyInReply = "Acme Retail";
const fake = fakeAnthropic({
  create: () => {
    if (failRewrite) throw new Error("boom");
    return fakeMessage(
      [toolUse("save_questions", { questions: reworded(companyInReply) })],
      "tool_use",
    );
  },
  stream: () => ["ok"],
});

beforeAll(async () => {
  ctx = await setup(fake.client);
  researcher = await signedInAgent(ctx.app, "q@example.com");
});
afterAll(async () => {
  await ctx.handle.close();
});

// WHY: create + activate a study and return its id and link token.
async function activeStudy() {
  const created = await researcher.post("/api/studies").send(sampleStudy);
  await researcher.patch(`/api/studies/${created.body.id}`).send({ status: "active" });
  return { id: created.body.id as string, shareToken: created.body.shareToken as string };
}

const rewriteCalls = () => fake.calls.filter((c) => c.kind === "create").length;

describe("customer-facing questions", () => {
  it("rewrites the questions once and greets with the customer version", async () => {
    const { id, shareToken } = await activeStudy();
    const before = rewriteCalls();

    const first = await request(ctx.app).post("/api/public/interviews").send({ shareToken });
    expect(first.status).toBe(201);
    expect(first.body.messages[0].content).toContain(reworded("Acme Retail")[0]);
    expect(rewriteCalls()).toBe(before + 1);

    // the AI was told the company and asked for the original questions
    const params = fake.calls.at(-1)!.params as { system: string; messages: { content: string }[] };
    expect(params.system).toContain("Acme Retail");
    expect(params.messages[0]!.content).toContain(sampleStudy.questions[0]);

    // a second person reuses the saved rewrite: no new AI call
    await request(ctx.app).post("/api/public/interviews").send({ shareToken });
    expect(rewriteCalls()).toBe(before + 1);

    // the researcher sees both wordings
    const detail = await researcher.get(`/api/studies/${id}`);
    expect(detail.body.questions[0].text).toBe(sampleStudy.questions[0]);
    expect(detail.body.questions[0].customerText).toBe(reworded("Acme Retail")[0]);
  });

  it("rewrites again after the company changes", async () => {
    const { id, shareToken } = await activeStudy();
    await request(ctx.app).post("/api/public/interviews").send({ shareToken });

    await researcher.patch(`/api/studies/${id}`).send({ companyName: "Nike" });
    const cleared = await researcher.get(`/api/studies/${id}`);
    expect(cleared.body.questions[0].customerText).toBeNull();

    companyInReply = "Nike";
    const next = await request(ctx.app).post("/api/public/interviews").send({ shareToken });
    expect(next.body.messages[0].content).toContain(reworded("Nike")[0]);
    companyInReply = "Acme Retail";
  });

  it("falls back to the original wording when the AI fails", async () => {
    failRewrite = true;
    const { shareToken } = await activeStudy();
    const res = await request(ctx.app).post("/api/public/interviews").send({ shareToken });
    failRewrite = false;
    expect(res.status).toBe(201);
    expect(res.body.messages[0].content).toContain(sampleStudy.questions[0]);
  });
});
