// =====================================================================
// routes/studies.ts — everything a logged-in researcher does with studies.
// Every route here first checks the study belongs to the current user
// (ownership). Someone else's study answers 404, so users can't even learn
// that another study id exists.
// =====================================================================
import { randomUUID } from "node:crypto";
import { Router } from "express";
import { and, asc, desc, eq, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  askSchema,
  createStudySchema,
  dateRangeSchema,
  pageQuerySchema,
  updateStudySchema,
  type AskResponse,
  type InterviewDetail,
  type InterviewSummary,
  type Page,
  type Report,
  type Signal,
  type Study,
  type StudyDetail,
} from "@insightpulse/shared";
import { askResearchAgent } from "../ai/researchAgent.js";
import { currentUser, requireAuth } from "../auth/middleware.js";
import type { Db } from "../db/client.js";
import { vendorSummary, weeklySentiment } from "../db/queries.js";
import { interviews, messages, questions, reports, signals, studies } from "../db/schema.js";
import type { AppDeps } from "../deps.js";
import { notFound } from "../errors.js";
import { rangeToTimestamps } from "../lib/dates.js";
import { decodeCursor, toPage } from "../lib/pagination.js";
import { newShareToken } from "../lib/tokens.js";
import { toMessage, toQuestion, toStudy } from "./serializers.js";

const uuidParam = z.uuid();

// WHY: the ownership check used by every route below. A malformed id, a
// missing study and someone else's study all give the same 404.
async function loadOwnedStudy(db: Db, studyId: string | undefined, userId: string) {
  if (!uuidParam.safeParse(studyId).success) throw notFound("Study not found");
  const [study] = await db
    .select()
    .from(studies)
    .where(and(eq(studies.id, studyId!), eq(studies.ownerId, userId)));
  if (!study) throw notFound("Study not found");
  return study;
}

// WHY: Express gives route params as string | string[]; we only use strings.
function param(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

export function studiesRouter({ db, config, ai }: AppDeps): Router {
  const router = Router();
  router.use(requireAuth(config.JWT_SECRET)); // every route here needs login

  // WHY: list my studies, newest first, one page at a time (keyset pagination).
  router.get("/", async (req, res) => {
    const user = currentUser(res);
    const { cursor, limit } = pageQuerySchema.parse(req.query);
    const after = decodeCursor(cursor);
    const rows = await db
      .select()
      .from(studies)
      .where(
        and(
          eq(studies.ownerId, user.id),
          // "older than the cursor": earlier time, or same time and smaller id
          after
            ? or(
                lt(studies.createdAt, after.createdAt),
                and(eq(studies.createdAt, after.createdAt), lt(studies.id, after.id)),
              )
            : undefined,
        ),
      )
      .orderBy(desc(studies.createdAt), desc(studies.id))
      .limit(limit + 1);
    const page = toPage(rows, limit, (r) => ({ createdAt: r.createdAt, id: r.id }));
    const body: Page<Study> = { items: page.items.map(toStudy), nextCursor: page.nextCursor };
    res.json(body);
  });

  // WHY: create a study and its questions together in one transaction, so we
  // never end up with a study that has no questions.
  router.post("/", async (req, res) => {
    const user = currentUser(res);
    const input = createStudySchema.parse(req.body);
    const result = await db.transaction(async (tx) => {
      const [study] = await tx
        .insert(studies)
        .values({
          ownerId: user.id,
          topic: input.topic,
          companyName: input.companyName,
          companyDetails: input.companyDetails,
          shareToken: newShareToken(),
        })
        .returning();
      if (!study) throw new Error("insert returned no row");
      const qs = await tx
        .insert(questions)
        .values(input.questions.map((text, i) => ({ studyId: study.id, position: i + 1, text })))
        .returning();
      return { study, qs };
    });
    const body: StudyDetail = {
      ...toStudy(result.study),
      questions: result.qs.map(toQuestion),
    };
    res.status(201).json(body);
  });

  // WHY: one study with its questions (the study page header).
  router.get("/:id", async (req, res) => {
    const study = await loadOwnedStudy(db, param(req.params.id), currentUser(res).id);
    const qs = await db
      .select()
      .from(questions)
      .where(eq(questions.studyId, study.id))
      .orderBy(asc(questions.position));
    const body: StudyDetail = {
      ...toStudy(study),
      questions: qs.map(toQuestion),
    };
    res.json(body);
  });

  // WHY: rename a study or change its status (draft → active → closed).
  router.patch("/:id", async (req, res) => {
    const study = await loadOwnedStudy(db, param(req.params.id), currentUser(res).id);
    const input = updateStudySchema.parse(req.body);
    // The customer-facing questions mention the company, so if the company
    // changes they must be rewritten: clearing them makes the next interview
    // start rewrite them.
    if (input.companyName !== undefined || input.companyDetails !== undefined) {
      await db.update(questions).set({ customerText: null }).where(eq(questions.studyId, study.id));
    }
    const [updated] = await db
      .update(studies)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(studies.id, study.id))
      .returning();
    res.json(toStudy(updated!));
  });

  // WHY: the transcripts list, newest first, with a "Load more" cursor.
  router.get("/:id/interviews", async (req, res) => {
    const study = await loadOwnedStudy(db, param(req.params.id), currentUser(res).id);
    const { cursor, limit } = pageQuerySchema.parse(req.query);
    const after = decodeCursor(cursor);
    const rows = await db
      .select({
        id: interviews.id,
        status: interviews.status,
        startedAt: interviews.startedAt,
        completedAt: interviews.completedAt,
        messageCount: sql<number>`(select count(*)::int from ${messages} where ${messages.interviewId} = ${interviews.id})`,
      })
      .from(interviews)
      .where(
        and(
          eq(interviews.studyId, study.id),
          after
            ? or(
                lt(interviews.startedAt, after.createdAt),
                and(eq(interviews.startedAt, after.createdAt), lt(interviews.id, after.id)),
              )
            : undefined,
        ),
      )
      .orderBy(desc(interviews.startedAt), desc(interviews.id))
      .limit(limit + 1);
    const page = toPage(rows, limit, (r) => ({ createdAt: r.startedAt, id: r.id }));
    const body: Page<InterviewSummary> = {
      items: page.items.map((r) => ({
        id: r.id,
        status: r.status,
        startedAt: r.startedAt.toISOString(),
        completedAt: r.completedAt?.toISOString() ?? null,
        messageCount: r.messageCount,
      })),
      nextCursor: page.nextCursor,
    };
    res.json(body);
  });

  // WHY: open one transcript to read the full conversation.
  router.get("/:id/interviews/:interviewId", async (req, res) => {
    const study = await loadOwnedStudy(db, param(req.params.id), currentUser(res).id);
    const interviewId = param(req.params.interviewId);
    if (!uuidParam.safeParse(interviewId).success) throw notFound("Interview not found");
    const [interview] = await db
      .select()
      .from(interviews)
      .where(and(eq(interviews.id, interviewId!), eq(interviews.studyId, study.id)));
    if (!interview) throw notFound("Interview not found");
    const msgs = await db
      .select()
      .from(messages)
      .where(eq(messages.interviewId, interview.id))
      .orderBy(asc(messages.createdAt), asc(messages.id));
    const body: InterviewDetail = {
      id: interview.id,
      status: interview.status,
      startedAt: interview.startedAt.toISOString(),
      completedAt: interview.completedAt?.toISOString() ?? null,
      messageCount: msgs.length,
      messages: msgs.map(toMessage),
    };
    res.json(body);
  });

  // WHY: raw signals for a date range (newest first, max 500).
  router.get("/:id/signals", async (req, res) => {
    const study = await loadOwnedStudy(db, param(req.params.id), currentUser(res).id);
    const { from, to } = rangeToTimestamps(dateRangeSchema.parse(req.query));
    const rows = await db
      .select()
      .from(signals)
      .where(
        and(
          eq(signals.studyId, study.id),
          from ? sql`${signals.createdAt} >= ${from}` : undefined,
          to ? sql`${signals.createdAt} < ${to}` : undefined,
        ),
      )
      .orderBy(desc(signals.createdAt))
      .limit(500);
    const body: Signal[] = rows.map((r) => ({
      id: r.id,
      interviewId: r.interviewId,
      vendor: r.vendor,
      sentiment: r.sentiment,
      purchaseIntent: r.purchaseIntent,
      quote: r.quote,
      createdAt: r.createdAt.toISOString(),
    }));
    res.json(body);
  });

  // WHY: the vendor table (mentions, average sentiment, high intent).
  router.get("/:id/vendors", async (req, res) => {
    const study = await loadOwnedStudy(db, param(req.params.id), currentUser(res).id);
    res.json(
      await vendorSummary(db, study.id, rangeToTimestamps(dateRangeSchema.parse(req.query))),
    );
  });

  // WHY: the sentiment chart — one row per week per vendor (date_trunc).
  router.get("/:id/signals/weekly", async (req, res) => {
    const study = await loadOwnedStudy(db, param(req.params.id), currentUser(res).id);
    res.json(
      await weeklySentiment(db, study.id, rangeToTimestamps(dateRangeSchema.parse(req.query))),
    );
  });

  // WHY: the "Ask" box. Runs the Research agent; deep: true uses the strongest model.
  router.post("/:id/ask", async (req, res) => {
    const user = currentUser(res);
    const study = await loadOwnedStudy(db, param(req.params.id), user.id);
    const input = askSchema.parse(req.body);
    const answerId = randomUUID();
    const result = await askResearchAgent({
      ai,
      db,
      answerId,
      userId: user.id,
      studyId: study.id,
      topic: study.topic,
      company: study.companyName,
      question: input.question,
      deep: input.deep,
    });
    const body: AskResponse = { answerId, ...result };
    res.json(body);
  });

  // WHY: the Reports tab — weekly briefs, newest first.
  router.get("/:id/reports", async (req, res) => {
    const study = await loadOwnedStudy(db, param(req.params.id), currentUser(res).id);
    const rows = await db
      .select()
      .from(reports)
      .where(eq(reports.studyId, study.id))
      .orderBy(desc(reports.weekStart))
      .limit(12);
    const body: Report[] = rows.map((r) => ({
      id: r.id,
      weekStart: r.weekStart,
      body: r.body,
      createdAt: r.createdAt.toISOString(),
    }));
    res.json(body);
  });

  return router;
}
