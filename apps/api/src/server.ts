// =====================================================================
// server.ts — starts the HTTP API.
// Run: npm run dev -w @insightpulse/api   (or npm start after a build)
// =====================================================================
import { loadConfig } from "./config.js";
import { createApp } from "./app.js";
import { processExtraction } from "./jobs/extractionJob.js";
import { createBullJobQueue, createInlineJobQueue, type JobQueue } from "./jobs/queue.js";
import { logger } from "./logger.js";
import { createAi, createDb, createRedis } from "./runtime.js";
import { shutdownTelemetry } from "./telemetry.js";

// WHY: an async main() so we can await setup steps in order.
async function main() {
  const config = loadConfig();
  const dbHandle = createDb(config.DATABASE_URL);
  const ai = createAi(config);

  // With an embedded PGlite database, migrate automatically on start so a
  // beginner can run the app with zero setup.
  if (config.DATABASE_URL.startsWith("pglite:")) await dbHandle.migrate();

  // With Redis: real queue (a separate worker process does the jobs).
  // Without Redis: jobs run inside this process.
  const redis = config.REDIS_URL ? createRedis(config.REDIS_URL) : null;
  const jobs: JobQueue = redis
    ? createBullJobQueue(redis)
    : createInlineJobQueue((id) => processExtraction(ai, dbHandle.db, id));
  if (!redis) logger.warn("REDIS_URL not set: jobs run in-process and rate limits are in memory");
  if (!ai.anthropic) logger.warn("ANTHROPIC_API_KEY not set: AI routes will answer 503");

  const app = createApp({
    config,
    db: dbHandle.db,
    ai,
    jobs,
    rateLimitRedis: redis
      ? (...args: string[]) => redis.call(args[0]!, ...args.slice(1))
      : undefined,
  });

  const server = app.listen(config.PORT, () => {
    logger.info("api listening", { port: config.PORT, env: config.NODE_ENV });
  });

  // WHY graceful shutdown: when Docker/AWS stops the container it sends
  // SIGTERM. We stop accepting new requests, let running ones finish, then
  // close the queue and database cleanly, so nothing is cut off halfway.
  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info("shutting down", { signal });
    const force = setTimeout(() => process.exit(1), 10_000); // give up after 10s
    force.unref();
    server.close(async () => {
      await jobs.close();
      await redis?.quit();
      await dbHandle.close();
      await shutdownTelemetry(); // send the last batch of traces
      logger.info("shutdown complete");
      process.exit(0);
    });
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err: unknown) => {
  logger.error("failed to start", { err: err instanceof Error ? err.stack : String(err) });
  process.exit(1);
});
