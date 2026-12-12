// =====================================================================
// instrumentation.ts — turns tracing on BEFORE the app loads.
// WHY "before": OpenTelemetry works by wrapping libraries (http, express,
// pg, ioredis, the Anthropic SDK) as they are loaded. If the app loaded them
// first, the wrapping would come too late and nothing would be traced.
// So Node loads this file first:
//   node --import ./dist/instrumentation.js dist/server.js
// WHY compiled JS even in dev: tsx (which runs .ts directly) installs its own
// module hooks that clash with OTel's, so in dev we compile with tsc and run
// plain node --watch on the output instead.
// =====================================================================
import * as anthropicModule from "@anthropic-ai/sdk";
import { langfuseKeys, loadTelemetryConfig } from "./config.js";
import { logger } from "./logger.js";
import { startTelemetry } from "./telemetry.js";

const config = loadTelemetryConfig();
const langfuse = langfuseKeys(config);

const started = startTelemetry({
  serviceName: config.OTEL_SERVICE_NAME,
  langfuse,
  otlpEndpoint: config.OTEL_EXPORTER_OTLP_ENDPOINT,
  anthropicModule,
  autoInstrument: true,
  environment: config.NODE_ENV,
});

logger.info(started ? "tracing on" : "tracing off (no Langfuse keys or OTLP endpoint)", {
  langfuse: Boolean(langfuse),
  otlp: config.OTEL_EXPORTER_OTLP_ENDPOINT ?? null,
});
