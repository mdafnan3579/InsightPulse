// Tests for sign up / log in / log out.
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setup, type TestCtx } from "./helpers.js";

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  await ctx.handle.close();
});

describe("auth", () => {
  it("signs up, sets a cookie, and /me returns the user", async () => {
    const agent = request.agent(ctx.app);
    const res = await agent
      .post("/api/auth/signup")
      .send({ email: "Alice@Example.com", password: "password-123" });
    expect(res.status).toBe(201);
    expect(res.body.email).toBe("alice@example.com"); // lower-cased
    expect(res.headers["set-cookie"]?.[0]).toMatch(/HttpOnly/);
    const me = await agent.get("/api/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.email).toBe("alice@example.com");
  });

  it("returns 409 email_taken for a duplicate email (not 500)", async () => {
    const res = await request(ctx.app)
      .post("/api/auth/signup")
      .send({ email: "alice@example.com", password: "password-123" });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ code: "email_taken", message: expect.any(String) });
  });

  it("rejects invalid input with 400 and { code, message }", async () => {
    const res = await request(ctx.app)
      .post("/api/auth/signup")
      .send({ email: "not-an-email", password: "short" });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("validation_error");
    expect(typeof res.body.message).toBe("string");
  });

  it("rejects bad JSON with 400 invalid_json", async () => {
    const res = await request(ctx.app)
      .post("/api/auth/login")
      .set("Content-Type", "application/json")
      .send("{bad");
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("invalid_json");
  });

  it("logs in with the right password and refuses a wrong one", async () => {
    const ok = await request(ctx.app)
      .post("/api/auth/login")
      .send({ email: "alice@example.com", password: "password-123" });
    expect(ok.status).toBe(200);
    const bad = await request(ctx.app)
      .post("/api/auth/login")
      .send({ email: "alice@example.com", password: "wrong-password" });
    expect(bad.status).toBe(401);
    expect(bad.body.code).toBe("invalid_credentials");
  });

  it("/me without a cookie is 401; logout clears the cookie", async () => {
    expect((await request(ctx.app).get("/api/auth/me")).status).toBe(401);
    const agent = request.agent(ctx.app);
    await agent
      .post("/api/auth/login")
      .send({ email: "alice@example.com", password: "password-123" });
    expect((await agent.post("/api/auth/logout")).status).toBe(204);
    expect((await agent.get("/api/auth/me")).status).toBe(401);
  });

  it("health check works and unknown routes are JSON 404", async () => {
    expect((await request(ctx.app).get("/health")).body).toEqual({ status: "ok" });
    const res = await request(ctx.app).get("/api/nope");
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("not_found");
  });
});
