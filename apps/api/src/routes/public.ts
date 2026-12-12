// =====================================================================
// routes/public.ts — the expert's interview. NO login needed.
// WHY public: experts are outside people who just click a share link.
// Asking them to create an account would lose most of them. The share
// token (random, unguessable) is what grants access instead.
// =====================================================================
import { Router, type Response } from "express";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  DONE_MARKER,
  ERROR_MARKER,
  sendMessageSchema,
  startInterviewSchema,
  type StartInterviewResponse,
} from "@insightpulse/shared";
import { requireAnthropic } from "../ai/claude.js";
import { streamInterviewerReply } from "../ai/interviewer.js";
import { ensureCustomerQuestions } from "../ai/questionRewriter.js";
import type { Db } from "../db/client.js";
import { interviews, messages, questions, studies } from "../db/schema.js";
import type { AppDeps } from "../deps.js";
import { AppError, notFound } from "../errors.js";
import { logger } from "../logger.js";
import { toMessage } from "./serializers.js";

// Safety cap: stop runaway conversations (and runaway AI bills).
const MAX_EXPERT_MESSAGES = 40;

// WHY: the first message is fixed text, not AI. It costs nothing, can't fail,
// and greets the expert instantly. No topic on purpose: people only see the
// questions, never the researcher's internal topic (it could bias answers).
function openingMessage(firstQuestion: string, companyName: string): string {
  const about = companyName ? ` about your experience with ${companyName}` : "";
  return `Hi, and thank you for taking part in this short interview${about}. There are no right or wrong answers — your honest experience is what matters.\n\nFirst question: ${firstQuestion}`;
}

// WHY: load an interview together with its study and questions, or 404.
async function loadInterview(db: Db, interviewId: string | undefined) {
  if (!z.uuid().safeParse(interviewId).success) throw notFound("Interview not found");
  const [row] = await db
    .select({ interview: interviews, study: studies })
    .from(interviews)
    .innerJoin(studies, eq(studies.id, interviews.studyId))
    .where(eq(interviews.id, interviewId!));
  if (!row) throw notFound("Interview not found");
  const qs = await db
    .select({ text: questions.text, customerText: questions.customerText })
    .from(questions)
    .where(eq(questions.studyId, row.study.id))
    .orderBy(asc(questions.position));
  // the interviewer asks the customer-facing wording when we have it
  return { ...row, questions: qs.map((q) => q.customerText ?? q.text) };
}

// WHY: the transcript in order (oldest first).
function loadMessages(db: Db, interviewId: string) {
  return db
    .select()
    .from(messages)
    .where(eq(messages.interviewId, interviewId))
    .orderBy(asc(messages.createdAt), asc(messages.id));
}

// WHY: start the streamed HTTP response only when the first text arrives.
// Until then we can still answer with a normal JSON error (502).
function startStream(res: Response) {
  if (res.headersSent) return;
  res.status(200);
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("X-Accel-Buffering", "no"); // stop proxies from buffering the stream
  res.flushHeaders();
}

export function publicRouter({ db, ai, jobs }: AppDeps): Router {
  const router = Router();

  // WHY: the expert opens the share link → create an interview + greeting.
  router.post("/interviews", async (req, res) => {
    const { shareToken } = startInterviewSchema.parse(req.body);
    const [study] = await db.select().from(studies).where(eq(studies.shareToken, shareToken));
    if (!study) throw notFound("This interview link is not valid");
    if (study.status !== "active")
      throw new AppError(409, "study_not_active", "This study is not accepting interviews");

    // Customer-facing wording (rewritten by the AI once per study, then saved).
    const [firstQuestion] = await ensureCustomerQuestions(ai, db, study);

    const created = await db.transaction(async (tx) => {
      const [interview] = await tx.insert(interviews).values({ studyId: study.id }).returning();
      const [greeting] = await tx
        .insert(messages)
        .values({
          interviewId: interview!.id,
          role: "assistant",
          content: openingMessage(
            firstQuestion ?? "Tell me about your experience.",
            study.companyName,
          ),
        })
        .returning();
      return { interview: interview!, greeting: greeting! };
    });

    const body: StartInterviewResponse = {
      interviewId: created.interview.id,
      companyName: study.companyName,
      messages: [toMessage(created.greeting)],
    };
    res.status(201).json(body);
  });

  // WHY: lets the expert refresh the page and continue where they were.
  router.get("/interviews/:id", async (req, res) => {
    const { interview, study } = await loadInterview(db, req.params.id);
    const msgs = await loadMessages(db, interview.id);
    res.json({
      interviewId: interview.id,
      companyName: study.companyName,
      status: interview.status,
      messages: msgs.map(toMessage),
    });
  });

  // WHY: the expert sends an answer; the interviewer's reply streams back.
  router.post("/interviews/:id/messages", async (req, res) => {
    const { content } = sendMessageSchema.parse(req.body);
    const { interview, study, questions: questionList } = await loadInterview(db, req.params.id);
    if (interview.status !== "in_progress")
      throw new AppError(409, "interview_completed", "This interview is finished");
    if (study.status !== "active")
      throw new AppError(409, "study_not_active", "This study is closed");
    const anthropic = requireAnthropic(ai.anthropic);

    const [{ count }] = (await db
      .select({ count: sql<number>`count(*)::int` })
      .from(messages)
      .where(and(eq(messages.interviewId, interview.id), eq(messages.role, "user")))) as [
      { count: number },
    ];
    if (count >= MAX_EXPERT_MESSAGES)
      throw new AppError(409, "interview_too_long", "This interview has reached its limit");

    // 1) Save the expert's message first, so it is never lost.
    const [userMessage] = await db
      .insert(messages)
      .values({ interviewId: interview.id, role: "user", content })
      .returning();
    const history = (await loadMessages(db, interview.id)).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    // 2) Ask Claude and stream the reply.
    let reply: { text: string; model: string };
    try {
      reply = await streamInterviewerReply({
        anthropic,
        prompts: ai.prompts,
        interviewId: interview.id,
        model: ai.models.interviewer,
        topic: study.topic,
        companyName: study.companyName,
        companyDetails: study.companyDetails,
        questions: questionList,
        history,
        onText: (chunk) => {
          startStream(res);
          res.write(chunk);
        },
      });
    } catch (err) {
      // Spec fix: if the AI call fails, DELETE the message we just saved.
      // Otherwise the expert's retry would store the same answer twice.
      await db.delete(messages).where(eq(messages.id, userMessage!.id));
      logger.error("interviewer failed", { interviewId: interview.id, err: String(err) });
      if (!res.headersSent) {
        throw new AppError(502, "llm_failed", "The interviewer is unavailable, please try again");
      }
      res.end(ERROR_MARKER); // stream already started: tell the browser with the marker
      return;
    }

    // 3) Save the reply (without the marker). If <<DONE>> appeared, close the
    //    interview and queue extraction in the background.
    const done = reply.text.includes(DONE_MARKER);
    const clean = reply.text.replaceAll(DONE_MARKER, "").trim();
    await db
      .insert(messages)
      .values({ interviewId: interview.id, role: "assistant", content: clean });
    if (done) {
      await db
        .update(interviews)
        .set({ status: "completed", completedAt: new Date() })
        .where(eq(interviews.id, interview.id));
      await jobs.enqueueExtraction(interview.id);
    }
    startStream(res);
    res.end();
  });

  return router;
}
