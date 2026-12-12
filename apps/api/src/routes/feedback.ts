// =====================================================================
// routes/feedback.ts — thumbs up / down on AI answers.
// WHY: the only way to know if the Research agent is actually helpful is
// to ask the people using it. We store every vote; Step 5 also sends it to
// Langfuse as a "score" next to the AI trace.
// =====================================================================
import { Router } from "express";
import { and, eq } from "drizzle-orm";
import { feedbackSchema } from "@insightpulse/shared";
import { scoreAnswer } from "../ai/langfuse.js";
import { currentUser, requireAuth } from "../auth/middleware.js";
import { feedback, studies } from "../db/schema.js";
import type { AppDeps } from "../deps.js";
import { notFound } from "../errors.js";

export function feedbackRouter({ db, config, ai }: AppDeps): Router {
  const router = Router();

  // WHY: save one vote, only for a study the user owns.
  router.post("/", requireAuth(config.JWT_SECRET), async (req, res) => {
    const user = currentUser(res);
    const input = feedbackSchema.parse(req.body);
    const [study] = await db
      .select({ id: studies.id })
      .from(studies)
      .where(and(eq(studies.id, input.studyId), eq(studies.ownerId, user.id)));
    if (!study) throw notFound("Study not found");
    await db.insert(feedback).values({ ...input, userId: user.id });
    // Also send it to Langfuse as a score on the answer's trace (if set up).
    await scoreAnswer(ai.langfuse, input);
    res.status(201).json({ ok: true });
  });

  return router;
}
