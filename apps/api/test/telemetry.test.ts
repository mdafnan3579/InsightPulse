// Tests for Step 5 tracing.
// WHY a fake Anthropic SERVER (not the fake client used elsewhere): tracing
// works by patching the real Anthropic SDK. So here the real SDK talks over
// HTTP to a tiny local server that answers like Claude's streaming API, and
// we read back the spans that would have been sent to Langfuse.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import * as anthropicModule from "@anthropic-ai/sdk";
import Anthropic from "@anthropic-ai/sdk";
import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { createTraceId } from "@langfuse/tracing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { maskSensitive, shutdownTelemetry, startTelemetry } from "../src/telemetry.js";
import { sampleStudy, setup, signedInAgent, type TestCtx } from "./helpers.js";

// WHY: the exact event sequence Claude's streaming API sends (SSE format).
function sse(text: string): string {
  const events: [string, unknown][] = [
    [
      "message_start",
      {
        type: "message_start",
        message: {
          id: "msg_fake",
          type: "message",
          role: "assistant",
          model: "claude-sonnet-5-5",
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 42, output_tokens: 1 },
        },
      },
    ],
    [
      "content_block_start",
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    ],
    [
      "content_block_delta",
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
    ],
    ["content_block_stop", { type: "content_block_stop", index: 0 }],
    [
      "message_delta",
      {
        type: "message_delta",
        delta: { stop_reason: "end_turn", stop_sequence: null },
        usage: { output_tokens: 7 },
      },
    ],
    ["message_stop", { type: "message_stop" }],
  ];
  return events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join("");
}

let fakeClaude: Server;
let ctx: TestCtx;
const allSpans = new InMemorySpanExporter(); // everything (what Jaeger would get)
const langfuseSpans = new InMemorySpanExporter(); // only what passes the Langfuse filter

beforeAll(async () => {
  fakeClaude = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(sse("Thanks! Which vendor do you use? Reach me at jo@example.com"));
    });
  });
  await new Promise<void>((resolve) => fakeClaude.listen(0, "127.0.0.1", resolve));
  const port = (fakeClaude.address() as AddressInfo).port;

  startTelemetry({
    serviceName: "insightpulse-test",
    langfuse: { publicKey: "pk-test", secretKey: "sk-test", baseUrl: "http://127.0.0.1:9" },
    langfuseExporter: langfuseSpans,
    extraSpanProcessors: [new SimpleSpanProcessor(allSpans)],
    anthropicModule,
  });

  const anthropic = new Anthropic({ apiKey: "test-key", baseURL: `http://127.0.0.1:${port}` });
  ctx = await setup(anthropic);
});

afterAll(async () => {
  await shutdownTelemetry();
  await ctx.handle.close();
  await new Promise((resolve) => fakeClaude.close(resolve));
});

describe("tracing", () => {
  it("one interview message produces an interview-turn trace with the Claude call inside", async () => {
    const researcher = await signedInAgent(ctx.app, "trace@example.com");
    const created = await researcher.post("/api/studies").send(sampleStudy);
    await researcher.patch(`/api/studies/${created.body.id}`).send({ status: "active" });
    const start = await request(ctx.app)
      .post("/api/public/interviews")
      .send({ shareToken: created.body.shareToken });
    const interviewId = start.body.interviewId as string;

    const res = await request(ctx.app)
      .post(`/api/public/interviews/${interviewId}/messages`)
      .send({ content: "We use Snowflake, call me on +1 415 555 0100" });
    expect(res.status).toBe(200);
    expect(res.text).toContain("Which vendor");

    const names = allSpans.getFinishedSpans().map((s) => s.name);
    const exported = langfuseSpans.getFinishedSpans();
    // "list the exported span names" (spec) – visible with --reporter=verbose
    console.info("all spans:", names);
    console.info(
      "sent to Langfuse:",
      exported.map((s) => `${s.name} [${s.instrumentationScope.name}]`),
    );

    // our wrapper span and the Anthropic SDK span both reached Langfuse
    const turn = exported.find((s) => s.name === "interview-turn");
    // (the question-rewrite call at interview start is a separate Claude
    // span, so pick the one that belongs to this turn)
    const claude = exported.find(
      (s) =>
        s.instrumentationScope.name.startsWith("@arizeai/openinference") &&
        s.spanContext().traceId === turn?.spanContext().traceId,
    );
    expect(turn).toBeDefined();
    expect(claude).toBeDefined();

    // one interview = one trace: the id is derived from the interview id
    const expectedTraceId = await createTraceId(interviewId);
    expect(turn!.spanContext().traceId).toBe(expectedTraceId);
    expect(claude!.spanContext().traceId).toBe(expectedTraceId);
    // the Claude call is nested under the turn
    expect(claude!.parentSpanContext?.spanId).toBe(turn!.spanContext().spanId);
    // the session id groups all turns of the interview in Langfuse
    expect(turn!.attributes["session.id"]).toBe(interviewId);

    // privacy: the email and phone number never leave the server
    const sent = JSON.stringify(exported.map((s) => s.attributes));
    expect(sent).toContain("[phone]");
    expect(sent).not.toContain("jo@example.com");
    expect(sent).not.toContain("555 0100");
  });
});

describe("masking", () => {
  it("hides emails and phone numbers but keeps dates, decimals and ids", () => {
    const kept = "on 2026-12-12 sentiment 0.475 id 8ed64909-7416-4d9d-b71a-1f4c6a5cea70";
    expect(
      maskSensitive({ a: "mail jo@example.com or call +1 (415) 555-0100", b: [kept] }),
    ).toEqual({ a: "mail [email] or call [phone]", b: [kept] });
  });
});
