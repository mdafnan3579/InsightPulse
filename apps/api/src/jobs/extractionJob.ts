// =====================================================================
// jobs/extractionJob.ts — what happens to a finished interview.
// WHY it is a background job: extraction takes several seconds of AI time.
// If the expert's last request had to wait for it, their browser would hang
// (and a timeout would lose the work). So the API only adds a job to a
// queue and answers immediately; a worker does the slow part later.
// =====================================================================
import { asc, eq } from "drizzle-orm";
import { extractSignals } from "../ai/extraction.js";
import type { AiDeps } from "../deps.js";
import type { Db } from "../db/client.js";
import { interviews, messages, signals } from "../db/schema.js";
import { logger } from "../logger.js";
import { observe } from "../telemetry.js";

// WHY: wrap the job in a span that uses the interview id as trace seed, so
// in Langfuse the extraction appears in the SAME trace as the chat turns,
// even though it runs later (and, with Redis, in another process).
export function processExtraction(ai: AiDeps, db: Db, interviewId: string) {
  return observe(
    "extraction-job",
    { traceSeed: interviewId, sessionId: interviewId, input: { interviewId } },
    () => runExtractionJob(ai, db, interviewId),
  );
}

// WHY: load the transcript, run the Extraction agent, and save the signals.
async function runExtractionJob(ai: AiDeps, db: Db, interviewId: string) {
  const [interview] = await db.select().from(interviews).where(eq(interviews.id, interviewId));
  if (!interview) {
    logger.warn("extraction skipped: interview not found", { interviewId });
    return { saved: 0 };
  }
  if (interview.status !== "completed") {
    logger.warn("extraction skipped: interview not completed", { interviewId });
    return { saved: 0 };
  }

  const turns = await db
    .select({ role: messages.role, content: messages.content })
    .from(messages)
    .where(eq(messages.interviewId, interviewId))
    .orderBy(asc(messages.createdAt), asc(messages.id));

  const result = await extractSignals(ai, turns);
  const when = interview.completedAt ?? new Date();

  // A transaction means "all or nothing": we delete any old signals for this
  // interview and insert the new ones together. If anything fails, nothing
  // changes — and running the job twice gives the same result (idempotent).
  await db.transaction(async (tx) => {
    await tx.delete(signals).where(eq(signals.interviewId, interviewId));
    if (result.signals.length > 0) {
      await tx.insert(signals).values(
        result.signals.map((s) => ({
          studyId: interview.studyId,
          interviewId,
          vendor: s.vendor,
          sentiment: s.sentiment,
          purchaseIntent: s.purchaseIntent,
          quote: s.quote,
          createdAt: when,
        })),
      );
    }
  });

  logger.info("extraction saved", {
    interviewId,
    saved: result.signals.length,
    dropped: result.dropped,
  });
  return { saved: result.signals.length };
}
