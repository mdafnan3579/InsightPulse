// =====================================================================
// jobs/queue.ts — the job queue.
// WHY two versions:
// - BullMQ (needs Redis): the real setup. Jobs survive restarts, failed jobs
//   are retried, and a separate worker process does the work.
// - Inline (no Redis): for learning without Docker. The job runs inside the
//   API process a moment later. Simpler, but a crash loses the job.
// Routes only see the small `JobQueue` interface, so they work with both.
// =====================================================================
import { Queue } from "bullmq";
import { BullMQOtel } from "bullmq-otel";
import type { Redis } from "ioredis";
import { logger } from "../logger.js";

export const EXTRACTION_QUEUE = "extraction";
export const REPORTS_QUEUE = "reports";

// WHY: BullMQOtel records a span when a job is added and another when a
// worker runs it, and carries the trace context inside the job, so the
// worker's span is linked to the API request that queued it. Pass it to
// every Queue and Worker.
export function bullTelemetry(): BullMQOtel {
  return new BullMQOtel({ tracerName: "bullmq" });
}

export interface JobQueue {
  enqueueExtraction(interviewId: string): Promise<void>;
  close(): Promise<void>;
}

// WHY: production queue. jobId = interviewId means the same interview can
// never be queued twice (BullMQ ignores a duplicate id).
export function createBullJobQueue(connection: Redis): JobQueue {
  const queue = new Queue(EXTRACTION_QUEUE, { connection, telemetry: bullTelemetry() });
  return {
    async enqueueExtraction(interviewId) {
      await queue.add(
        "extract",
        { interviewId },
        {
          jobId: interviewId,
          attempts: 3, // retry a failed extraction up to 3 times
          backoff: { type: "exponential", delay: 5_000 }, // wait 5s, 10s, 20s
          removeOnComplete: 1000,
          removeOnFail: 5000,
        },
      );
    },
    close: () => queue.close(),
  };
}

// WHY: no-Redis queue. setImmediate runs the handler right after the HTTP
// response is sent, so the request still returns quickly.
export function createInlineJobQueue(handler: (interviewId: string) => Promise<unknown>): JobQueue {
  const running = new Set<Promise<unknown>>();
  return {
    async enqueueExtraction(interviewId) {
      setImmediate(() => {
        const p = handler(interviewId)
          .catch((err: unknown) =>
            logger.error("inline extraction failed", { interviewId, err: String(err) }),
          )
          .finally(() => running.delete(p));
        running.add(p);
      });
    },
    // wait for running jobs so shutdown doesn't cut them off
    async close() {
      await Promise.allSettled([...running]);
    },
  };
}
