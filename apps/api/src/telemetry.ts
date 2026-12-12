// =====================================================================
// telemetry.ts — tracing with OpenTelemetry (OTel) and Langfuse.
// WHY: when something is slow, expensive or wrong, logs alone don't show
// the whole story. A "trace" is a timeline of one piece of work: the HTTP
// request, each Claude call (prompt, answer, tokens, cost, time), the queue
// job and the database queries, all nested in one tree.
// - OpenTelemetry is the standard way to record those timelines.
// - Langfuse is a dashboard built for AI apps that reads them.
// - Jaeger (docker-compose) is a general dashboard for the same data.
// Everything here is optional: without keys/endpoint nothing is started and
// the tracing helpers below do nothing (they cost almost nothing).
// =====================================================================
import { type SpanContext, TraceFlags } from "@opentelemetry/api";
import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { NodeSDK } from "@opentelemetry/sdk-node";
import {
  BatchSpanProcessor,
  type ReadableSpan,
  type SpanExporter,
  type SpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { AnthropicInstrumentation } from "@arizeai/openinference-instrumentation-anthropic";
import { isDefaultExportSpan, LangfuseSpanProcessor } from "@langfuse/otel";
import {
  createTraceId,
  propagateAttributes,
  startActiveObservation,
  type LangfuseSpan,
} from "@langfuse/tracing";
import type { LangfuseKeys } from "./config.js";

// ---------------------------------------------------------------------
// Privacy: experts sometimes type their email or phone number. We replace
// them before any data leaves the server.
// ---------------------------------------------------------------------
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// 7+ digits, optionally with +, spaces, dashes, dots or brackets in between.
// (?<![\w-]) and (?![\w-]) mean "not glued to letters, digits or dashes",
// so ids like 8ed64909-7416-4d9d… are never mistaken for phone numbers.
const PHONE_RE = /(?<![\w-])\+?\d[\d\s().-]{6,}\d(?![\w-])/g;

// WHY: one function that masks strings anywhere inside any value
// (strings, arrays, nested objects), so no field is forgotten.
export function maskSensitive(data: unknown): unknown {
  if (typeof data === "string") {
    return data.replace(EMAIL_RE, "[email]").replace(PHONE_RE, (m) => {
      // keep dates (2026-12-12) and decimals (0.475): they are not phones
      if (/^\d{4}-\d{2}-\d{2}$/.test(m) || /^\d+\.\d+$/.test(m)) return m;
      return m.replace(/\D/g, "").length >= 7 ? "[phone]" : m;
    });
  }
  if (Array.isArray(data)) return data.map(maskSensitive);
  if (data && typeof data === "object") {
    return Object.fromEntries(Object.entries(data).map(([k, v]) => [k, maskSensitive(v)]));
  }
  return data;
}

// WHY: Langfuse's own mask only covers Langfuse fields. The Anthropic
// instrumentation stores the full prompt and answer in its own attributes
// (input.value, llm.input_messages.*, output.value …), which would leak an
// expert's email or phone number. This processor runs FIRST on every
// finished span and masks every text attribute in place, before Langfuse or
// Jaeger see it.
export class MaskingSpanProcessor implements SpanProcessor {
  onStart(): void {}
  onEnd(span: ReadableSpan): void {
    const attributes = span.attributes as Record<string, unknown>;
    for (const [key, value] of Object.entries(attributes)) {
      if (typeof value === "string") attributes[key] = maskSensitive(value);
    }
  }
  async forceFlush(): Promise<void> {}
  async shutdown(): Promise<void> {}
}

// WHY (spec rule): Langfuse's default filter keeps its own spans and spans
// from known AI libraries. The Anthropic instrumentation names itself
// "@arizeai/openinference-instrumentation-anthropic", which the default
// list does not match, so without this extra check Claude calls never reach
// Langfuse. We also keep BullMQ spans so the worker job shows in the tree.
// HTTP/database spans still go to Jaeger, just not to Langfuse.
export function shouldExportToLangfuse({ otelSpan }: { otelSpan: ReadableSpan }): boolean {
  const scope = otelSpan.instrumentationScope.name;
  return (
    isDefaultExportSpan(otelSpan) ||
    scope.startsWith("@arizeai/openinference") ||
    scope === "bullmq"
  );
}

// ---------------------------------------------------------------------
// Start / stop
// ---------------------------------------------------------------------
let sdk: NodeSDK | null = null;

export type TelemetryOptions = {
  serviceName: string;
  langfuse: LangfuseKeys | null;
  otlpEndpoint?: string | undefined;
  /** the imported "@anthropic-ai/sdk" module, patched so Claude calls are traced */
  anthropicModule?: object;
  /** HTTP/Express/pg/Redis auto-tracing (off in tests) */
  autoInstrument?: boolean;
  /** tests add an in-memory processor to read the spans back */
  extraSpanProcessors?: SpanProcessor[];
  /** tests pass an in-memory exporter instead of sending to Langfuse */
  langfuseExporter?: SpanExporter;
  environment?: string;
};

// WHY: build the span processors (where finished spans are sent) and start
// the OTel SDK once per process. Returns false when there is nowhere to send
// spans, so nothing is started.
export function startTelemetry(opts: TelemetryOptions): boolean {
  if (sdk) return true;
  const processors: SpanProcessor[] = [];

  if (opts.langfuse) {
    processors.push(
      new LangfuseSpanProcessor({
        ...opts.langfuse,
        exporter: opts.langfuseExporter,
        environment: opts.environment,
        shouldExportSpan: shouldExportToLangfuse,
        mask: ({ data }) => maskSensitive(data),
        // tests need each span right away; a server batches for efficiency
        exportMode: opts.langfuseExporter ? "immediate" : "batched",
      }),
    );
  }
  if (opts.otlpEndpoint) {
    processors.push(
      new BatchSpanProcessor(
        new OTLPTraceExporter({ url: `${opts.otlpEndpoint.replace(/\/$/, "")}/v1/traces` }),
      ),
    );
  }
  if (processors.length === 0 && !opts.extraSpanProcessors?.length) return false;
  // masking must come first so every exporter receives masked data
  processors.unshift(new MaskingSpanProcessor(), ...(opts.extraSpanProcessors ?? []));

  const anthropicInstrumentation = new AnthropicInstrumentation();
  sdk = new NodeSDK({
    serviceName: opts.serviceName,
    spanProcessors: processors,
    instrumentations: [
      anthropicInstrumentation,
      ...(opts.autoInstrument
        ? [
            getNodeAutoInstrumentations({
              // these produce thousands of tiny spans and are not useful here
              "@opentelemetry/instrumentation-fs": { enabled: false },
              "@opentelemetry/instrumentation-dns": { enabled: false },
              "@opentelemetry/instrumentation-net": { enabled: false },
            }),
          ]
        : []),
    ],
  });
  sdk.start();
  // Our code loads the Anthropic SDK with ESM `import`, which the automatic
  // hook (made for `require`) does not see, so we patch it by hand.
  if (opts.anthropicModule)
    anthropicInstrumentation.manuallyInstrument(opts.anthropicModule as never);
  return true;
}

// WHY (spec rule): spans are sent in batches every few seconds. On shutdown
// (SIGTERM from Docker/AWS) we must send the last batch or it is lost.
export async function shutdownTelemetry(): Promise<void> {
  if (!sdk) return;
  const current = sdk;
  sdk = null;
  await current.shutdown().catch(() => undefined);
}

// ---------------------------------------------------------------------
// Helpers used by the AI code
// ---------------------------------------------------------------------

// WHY: each chat message is a separate HTTP request, and extraction runs
// later in another process. To show ONE interview as ONE trace, every part
// derives the same trace id from the interview id ("seed"). The parent
// span id is derived too; it is a virtual root, so Langfuse lists these
// observations at the top of the trace.
export async function seededParent(seed: string): Promise<SpanContext> {
  const traceId = await createTraceId(seed);
  const spanId = (await createTraceId(`root:${seed}`)).slice(0, 16);
  return { traceId, spanId, traceFlags: TraceFlags.SAMPLED, isRemote: true };
}

export type ObserveOptions = {
  asType?: "span" | "agent" | "chain";
  /** same seed → same trace (e.g. the interview id) */
  traceSeed?: string;
  userId?: string;
  sessionId?: string;
  input?: unknown;
  metadata?: Record<string, unknown>;
};

// WHY: one wrapper that (1) opens a Langfuse observation around a piece of
// AI work, (2) attaches user/session ids to every span inside it, and
// (3) records input, output and errors. When tracing is off it just runs fn.
export async function observe<T>(
  name: string,
  options: ObserveOptions,
  fn: (span: LangfuseSpan) => Promise<T>,
): Promise<T> {
  const parentSpanContext = options.traceSeed ? await seededParent(options.traceSeed) : undefined;
  const attrs: { userId?: string; sessionId?: string } = {};
  if (options.userId) attrs.userId = options.userId;
  if (options.sessionId) attrs.sessionId = options.sessionId;

  const run = () =>
    startActiveObservation(
      name,
      async (span: LangfuseSpan) => {
        span.update({ input: options.input, metadata: options.metadata });
        try {
          const output = await fn(span);
          span.update({ output });
          return output;
        } catch (err) {
          span.update({ level: "ERROR", statusMessage: String(err) });
          throw err;
        }
      },
      // the overloads only differ in the type of `span`; all share update()
      { asType: (options.asType ?? "span") as "span", parentSpanContext },
    );

  return attrs.userId || attrs.sessionId ? propagateAttributes(attrs, run) : run();
}
