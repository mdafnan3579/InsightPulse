// Tests for studies: validation, pagination and ownership.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sampleStudy, setup, signedInAgent, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
let alice: Awaited<ReturnType<typeof signedInAgent>>;
let bob: Awaited<ReturnType<typeof signedInAgent>>;

beforeAll(async () => {
  ctx = await setup();
  alice = await signedInAgent(ctx.app, "alice@example.com");
  bob = await signedInAgent(ctx.app, "bob@example.com");
});
afterAll(async () => {
  await ctx.handle.close();
});

describe("studies", () => {
  it("requires login", async () => {
    const { default: request } = await import("supertest");
    expect((await request(ctx.app).get("/api/studies")).status).toBe(401);
  });

  it("rejects a study with fewer than 5 questions", async () => {
    const res = await alice
      .post("/api/studies")
      .send({ topic: "Too short", questions: ["a?", "b?"] });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("validation_error");
  });

  it("requires a company name", async () => {
    const { companyName: _omit, ...withoutCompany } = sampleStudy;
    const res = await alice.post("/api/studies").send(withoutCompany);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("validation_error");
  });

  it("creates a draft study with ordered questions and a share token", async () => {
    const res = await alice.post("/api/studies").send(sampleStudy);
    expect(res.status).toBe(201);
    expect(res.body.companyName).toBe(sampleStudy.companyName);
    expect(res.body.companyDetails).toBe(sampleStudy.companyDetails);
    expect(res.body.status).toBe("draft");
    expect(res.body.shareToken.length).toBeGreaterThan(20);
    expect(res.body.questions.map((q: { position: number }) => q.position)).toEqual([
      1, 2, 3, 4, 5,
    ]);
  });

  it("paginates with a cursor and never repeats items", async () => {
    await alice.post("/api/studies").send({ ...sampleStudy, topic: "Second study" });
    await alice.post("/api/studies").send({ ...sampleStudy, topic: "Third study" });
    const page1 = await alice.get("/api/studies?limit=2");
    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.nextCursor).toBeTruthy();
    const page2 = await alice.get(`/api/studies?limit=2&cursor=${page1.body.nextCursor}`);
    expect(page2.body.items).toHaveLength(1);
    expect(page2.body.nextCursor).toBeNull();
    const ids = [...page1.body.items, ...page2.body.items].map((s: { id: string }) => s.id);
    expect(new Set(ids).size).toBe(3);
  });

  it("rejects a tampered cursor", async () => {
    const res = await alice.get("/api/studies?cursor=garbage");
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("invalid_cursor");
  });

  it("a second user gets 404 for someone else's study (ownership)", async () => {
    const created = await alice.post("/api/studies").send(sampleStudy);
    const id = created.body.id as string;
    expect((await bob.get(`/api/studies/${id}`)).status).toBe(404);
    expect((await bob.patch(`/api/studies/${id}`).send({ status: "active" })).status).toBe(404);
    expect((await bob.get(`/api/studies/${id}/interviews`)).status).toBe(404);
    expect(
      (await bob.post(`/api/studies/${id}/ask`).send({ question: "Who is winning?" })).status,
    ).toBe(404);
    expect((await bob.get("/api/studies")).body.items).toHaveLength(0);
    // the owner still sees it
    expect((await alice.get(`/api/studies/${id}`)).status).toBe(200);
  });

  it("a malformed id is 404, not 500", async () => {
    expect((await alice.get("/api/studies/not-a-uuid")).status).toBe(404);
  });

  it("updates status", async () => {
    const created = await alice.post("/api/studies").send(sampleStudy);
    const res = await alice.patch(`/api/studies/${created.body.id}`).send({ status: "active" });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("active");
  });
});
