// Tests for the model registry and the overload fallback.
import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { buildModelRegistry, withFallback } from "../src/ai/models.js";
import { decodeCursor, encodeCursor } from "../src/lib/pagination.js";
import { mondayOf } from "../src/lib/dates.js";
import { testConfig } from "./helpers.js";

const overloaded = () =>
  Anthropic.APIError.generate(529, { type: "error" }, "overloaded", new Headers());
const badRequest = () => Anthropic.APIError.generate(400, { type: "error" }, "bad", new Headers());

describe("model registry", () => {
  it("has per-task defaults and env overrides", () => {
    const r = buildModelRegistry({ ...testConfig, MODEL_EXTRACTION: "qwen" });
    expect(r.interviewer.primary).toBe("claude-sonnet-5-5");
    expect(r.agentDeep.primary).toBe("claude-opus-5-5");
    expect(r.extraction.primary).toBe("qwen");
  });
});

describe("withFallback", () => {
  it("retries once on the fallback model when overloaded (529)", async () => {
    const tried: string[] = [];
    const out = await withFallback({ primary: "a", fallback: "b" }, async (m) => {
      tried.push(m);
      if (m === "a") throw overloaded();
      return "ok";
    });
    expect(out).toBe("ok");
    expect(tried).toEqual(["a", "b"]);
  });

  it("does not retry other errors", async () => {
    const tried: string[] = [];
    await expect(
      withFallback({ primary: "a", fallback: "b" }, async (m) => {
        tried.push(m);
        throw badRequest();
      }),
    ).rejects.toThrow();
    expect(tried).toEqual(["a"]);
  });
});

describe("helpers", () => {
  it("cursor round-trips", () => {
    const d = new Date("2026-01-02T03:04:05.000Z");
    const id = "11111111-2222-3333-4444-555555555555";
    expect(decodeCursor(encodeCursor(d, id))).toEqual({ createdAt: d, id });
  });

  it("mondayOf finds the Monday of the week", () => {
    expect(mondayOf(new Date("2026-12-12T10:00:00Z"))).toBe("2026-12-07"); // Saturday → Monday
    expect(mondayOf(new Date("2026-12-07T00:00:00Z"))).toBe("2026-12-07");
  });
});
