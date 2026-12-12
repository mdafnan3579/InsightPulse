// =====================================================================
// test/helpers.ts — shared test setup.
// WHY: every test needs a fresh database, the app, and a FAKE Claude.
// The fake lets us decide exactly what "Claude" answers, so tests are
// fast, free, repeatable, and never call the real API.
// =====================================================================
import type Anthropic from "@anthropic-ai/sdk";
import request from "supertest";
import { createApp } from "../src/app.js";
import { buildModelRegistry } from "../src/ai/models.js";
import { localPromptStore } from "../src/ai/prompts.js";
import { loadConfig } from "../src/config.js";
import { createDb, type DbHandle } from "../src/db/client.js";
import type { AiDeps } from "../src/deps.js";
import type { JobQueue } from "../src/jobs/queue.js";

export const testConfig = loadConfig({
  NODE_ENV: "test",
  DATABASE_URL: "pglite:memory",
  JWT_SECRET: "test-secret-test-secret-test-secret-123",
});

type Params = Record<string, unknown>;
type FakeMessage = Partial<Anthropic.Beta.BetaMessage> & {
  content: Anthropic.Beta.BetaContentBlock[];
};

// WHY: build a reply object that looks like the real SDK's response.
export function fakeMessage(
  content: FakeMessage["content"],
  stopReason: string = "end_turn",
): Anthropic.Beta.BetaMessage {
  return {
    id: "msg_fake",
    type: "message",
    role: "assistant",
    model: "fake-model",
    content,
    stop_reason: stopReason,
    usage: { input_tokens: 10, output_tokens: 5 },
  } as unknown as Anthropic.Beta.BetaMessage;
}

export const text = (t: string) =>
  ({ type: "text", text: t, citations: null }) as Anthropic.Beta.BetaContentBlock;
export const toolUse = (
  name: string,
  input: unknown,
  id = `tu_${Math.random().toString(36).slice(2)}`,
) => ({ type: "tool_use", id, name, input }) as Anthropic.Beta.BetaContentBlock;

// WHY: a stand-in for `new Anthropic()`. `create` and `stream` are functions
// the test provides; every call's params are recorded for assertions.
export function fakeAnthropic(handlers: {
  create?: (params: Params) => Anthropic.Beta.BetaMessage | Promise<Anthropic.Beta.BetaMessage>;
  stream?: (params: Params) => string[]; // chunks to stream; throw to simulate failure
}) {
  const calls: { kind: "create" | "stream"; params: Params }[] = [];
  const client = {
    beta: {
      messages: {
        create: async (params: Params) => {
          calls.push({ kind: "create", params });
          if (!handlers.create) throw new Error("no fake create handler");
          return handlers.create(params);
        },
        stream: (params: Params) => {
          calls.push({ kind: "stream", params });
          if (!handlers.stream) throw new Error("no fake stream handler");
          const chunks = handlers.stream(params);
          return {
            async *[Symbol.asyncIterator]() {
              for (const chunk of chunks) {
                yield {
                  type: "content_block_delta",
                  index: 0,
                  delta: { type: "text_delta", text: chunk },
                };
              }
            },
            finalMessage: async () => fakeMessage([text(chunks.join(""))]),
          };
        },
      },
    },
  };
  return { client: client as unknown as Anthropic, calls };
}

// WHY: a job queue that just records which interviews were queued.
export function recordingQueue(): JobQueue & { queued: string[] } {
  const queued: string[] = [];
  return { queued, enqueueExtraction: async (id) => void queued.push(id), close: async () => {} };
}

export type TestCtx = {
  handle: DbHandle;
  app: ReturnType<typeof createApp>;
  ai: AiDeps;
  jobs: ReturnType<typeof recordingQueue>;
};

// WHY: one call gives a migrated in-memory database + app wired to fakes.
export async function setup(anthropic: Anthropic | null = null): Promise<TestCtx> {
  const handle = createDb("pglite:memory");
  await handle.migrate();
  const ai: AiDeps = {
    anthropic,
    qwen: null,
    models: buildModelRegistry(testConfig),
    prompts: localPromptStore,
    langfuse: null,
    embedder: null,
  };
  const jobs = recordingQueue();
  const app = createApp({ config: testConfig, db: handle.db, ai, jobs });
  return { handle, app, ai, jobs };
}

// WHY: sign up a user and return a supertest "agent" that keeps the cookie,
// so later requests are logged in as that user.
export async function signedInAgent(app: TestCtx["app"], email: string) {
  const agent = request.agent(app);
  const res = await agent.post("/api/auth/signup").send({ email, password: "password-123" });
  if (res.status !== 201)
    throw new Error(`signup failed: ${res.status} ${JSON.stringify(res.body)}`);
  return agent;
}

export const sampleStudy = {
  topic: "Data warehouse buying",
  companyName: "Acme Retail",
  companyDetails: "Online shop, moving from Redshift",
  questions: [
    "Which vendors do you use?",
    "Why did you choose them?",
    "What frustrates you most?",
    "How has your view changed?",
    "Will you spend more next year?",
  ],
};
