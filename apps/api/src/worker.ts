// =====================================================================
// worker.ts — the background worker process (needs Redis).
// WHY a separate process: slow AI jobs (extraction, weekly reports) run here
// so they never slow down the API. You can run many workers to go faster.
// Run: npm run worker -w @insightpulse/api
// =====================================================================
import { Queue, Worker } from "bullmq";
import { writeWeeklyReports } from "./ai/reportAgent.js";
import { loadConfig } from "./config.js";
import { processExtraction } from "./jobs/extractionJob.js";
import { bullTelemetry, EXTRACTION_QUEUE, REPORTS_QUEUE } from "./jobs/queue.js";
import { logger } from "./logger.js";
import { createAi, createDb, createRedis } from "./runtime.js";
import { shutdownTelemetry } from "./telemetry.js";

// WHY: set up both workers and the Monday schedule.
async function main() {
  const config = loadConfig();
  if (!config.REDIS_URL)
    throw new Error("The worker needs REDIS_URL (without Redis, the API runs jobs itself)");
  const dbHandle = createDb(config.DATABASE_URL);
  const ai = createAi(config);
  const connection = createRedis(config.REDIS_URL);

  // Extraction: one job per completed interview.
  const extractionWorker = new Worker<{ interviewId: string }>(
    EXTRACTION_QUEUE,
    async (job) => processExtraction(ai, dbHandle.db, job.data.interviewId),
    { connection, concurrency: 4, telemetry: bullTelemetry() },
  );

  // Reports: a repeatable job every Monday at 08:00 UTC.
  const reportsQueue = new Queue(REPORTS_QUEUE, { connection, telemetry: bullTelemetry() });
  await reportsQueue.upsertJobScheduler(
    "weekly-reports",
    { pattern: "0 8 * * 1", tz: "UTC" },
    { name: "weekly" },
  );
  const reportsWorker = new Worker(REPORTS_QUEUE, async () => writeWeeklyReports(ai, dbHandle.db), {
    connection,
    concurrency: 1,
    telemetry: bullTelemetry(),
  });

  for (const w of [extractionWorker, reportsWorker]) {
    w.on("completed", (job) => logger.info("job completed", { queue: w.name, jobId: job.id }));
    w.on("failed", (job, err) =>
      logger.error("job failed", {
        queue: w.name,
        jobId: job?.id,
        attempt: job?.attemptsMade,
        err: err.message,
      }),
    );
  }
  logger.info("worker started", { queues: [EXTRACTION_QUEUE, REPORTS_QUEUE] });

  // WHY: on SIGTERM, finish the current job before exiting.
  const shutdown = async () => {
    logger.info("worker shutting down");
    await Promise.all([extractionWorker.close(), reportsWorker.close(), reportsQueue.close()]);
    await connection.quit();
    await dbHandle.close();
    await shutdownTelemetry(); // send the last traces before exiting
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown());
  process.on("SIGINT", () => void shutdown());
}

main().catch((err: unknown) => {
  logger.error("worker failed to start", { err: err instanceof Error ? err.stack : String(err) });
  process.exit(1);
});
