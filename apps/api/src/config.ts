// =====================================================================
// config.ts — every setting the backend needs, read from environment vars.
// WHY: settings (database address, secrets, API keys) change between your
// laptop, tests and production, so they must NOT be written in the code.
// They live in environment variables (locally in the .env file, loaded with
// `node --env-file=.env`). zod checks them once at startup so a missing or
// wrong value stops the app immediately with a clear message.
// =====================================================================
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),

  // "postgres://user:pass@host:5432/db" for a real Postgres server, or
  // "pglite:.data/pglite" for an embedded Postgres saved in a folder
  // (handy when Docker is not installed yet).
  DATABASE_URL: z
    .string()
    .refine(
      (v) =>
        v.startsWith("postgres://") || v.startsWith("postgresql://") || v.startsWith("pglite:"),
      {
        message: "must start with postgres:// or pglite:",
      },
    ),

  // Optional: without Redis, jobs run inside the API process and rate limits
  // are kept in memory. With Redis, a separate worker process does the jobs.
  REDIS_URL: z.string().url().optional(),

  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  WEB_ORIGIN: z.string().url().optional(),

  // AI keys. Optional so the app can start without them; AI routes then fail
  // with a clear error.
  ANTHROPIC_API_KEY: z.string().optional(),
  QWEN_BASE_URL: z.string().url().optional(),
  QWEN_API_KEY: z.string().optional(),
  QWEN_MODEL: z.string().optional(),

  // Per-task model overrides, e.g. MODEL_EXTRACTION=qwen
  MODEL_INTERVIEWER: z.string().optional(),
  MODEL_EXTRACTION: z.string().optional(),
  MODEL_REWRITE: z.string().optional(),
  MODEL_AGENT: z.string().optional(),
  MODEL_AGENT_DEEP: z.string().optional(),
  MODEL_REPORT: z.string().optional(),
  MODEL_JUDGE: z.string().optional(),

  // RAG over company policies: Voyage AI turns text into embeddings
  // ("search by meaning"). Optional: without it, keyword search is used.
  VOYAGE_API_KEY: z.string().optional(),
  VOYAGE_MODEL: z.string().default("voyage-3.5"),

  // Step 5 – observability. All optional: without them tracing is off and
  // prompts come from ai/prompts.ts.
  LANGFUSE_PUBLIC_KEY: z.string().optional(),
  LANGFUSE_SECRET_KEY: z.string().optional(),
  LANGFUSE_BASE_URL: z.string().url().default("https://cloud.langfuse.com"),
  LANGFUSE_PROMPT_LABEL: z.string().default("production"),
  // e.g. http://localhost:4318 for Jaeger from docker-compose
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().url().optional(),
  OTEL_SERVICE_NAME: z.string().default("insightpulse-api"),
});

export type Config = z.infer<typeof envSchema>;

// WHY: instrumentation.ts runs before anything else and only needs the
// tracing settings, so it checks just those (and never fails on the rest).
const telemetrySchema = envSchema.pick({
  NODE_ENV: true,
  LANGFUSE_PUBLIC_KEY: true,
  LANGFUSE_SECRET_KEY: true,
  LANGFUSE_BASE_URL: true,
  OTEL_EXPORTER_OTLP_ENDPOINT: true,
  OTEL_SERVICE_NAME: true,
});
export type TelemetryConfig = z.infer<typeof telemetrySchema>;

// WHY: same idea as loadConfig, for the tracing settings only.
export function loadTelemetryConfig(env: NodeJS.ProcessEnv = process.env): TelemetryConfig {
  return telemetrySchema.parse(env);
}

export type LangfuseKeys = { publicKey: string; secretKey: string; baseUrl: string };

// WHY: Langfuse is "on" only when both keys are present.
export function langfuseKeys(c: {
  LANGFUSE_PUBLIC_KEY?: string | undefined;
  LANGFUSE_SECRET_KEY?: string | undefined;
  LANGFUSE_BASE_URL: string;
}): LangfuseKeys | null {
  return c.LANGFUSE_PUBLIC_KEY && c.LANGFUSE_SECRET_KEY
    ? {
        publicKey: c.LANGFUSE_PUBLIC_KEY,
        secretKey: c.LANGFUSE_SECRET_KEY,
        baseUrl: c.LANGFUSE_BASE_URL,
      }
    : null;
}

// WHY: one function that turns raw env text into a typed, checked object.
// Tests pass a fake env object instead of the real process.env.
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid environment variables:\n${problems}`);
  }
  return result.data;
}
