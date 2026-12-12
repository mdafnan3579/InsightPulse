// =====================================================================
// @insightpulse/shared
// WHY THIS FILE EXISTS: the backend (apps/api) and the frontend (apps/web)
// must agree on the shape of every request and response. We describe each
// shape ONCE here with zod. The backend uses the schemas to validate input,
// and both sides use the inferred TypeScript types, so a change here is
// checked everywhere by the compiler.
// =====================================================================
import { z } from "zod";

// ---------------------------------------------------------------------
// Markers the AI writes into its text
// ---------------------------------------------------------------------

// WHY: the Interviewer agent writes this at the very end when every question
// is covered. The server sees it and marks the interview "completed"; the
// browser hides it from the expert.
export const DONE_MARKER = "<<DONE>>";

// WHY: if the AI call breaks halfway through a streamed reply, the server
// cannot send an HTTP error any more (headers are already sent), so it writes
// this marker instead. The browser shows "something went wrong, retry".
export const ERROR_MARKER = "<<ERROR>>";

// ---------------------------------------------------------------------
// Enums (fixed lists of allowed values)
// ---------------------------------------------------------------------

// WHY: a study moves draft → active → closed. Only "active" studies accept interviews.
export const studyStatusSchema = z.enum(["draft", "active", "closed"]);
export type StudyStatus = z.infer<typeof studyStatusSchema>;

// WHY: an interview is either still running or finished (then it gets extracted).
export const interviewStatusSchema = z.enum(["in_progress", "completed"]);
export type InterviewStatus = z.infer<typeof interviewStatusSchema>;

// WHY: chat messages come from the expert ("user") or the AI ("assistant").
export const messageRoleSchema = z.enum(["user", "assistant"]);
export type MessageRole = z.infer<typeof messageRoleSchema>;

// WHY: how likely the expert is to buy from a vendor. A small fixed list is
// easy to chart and easy for the AI to pick from.
export const purchaseIntentSchema = z.enum(["none", "low", "medium", "high"]);
export type PurchaseIntent = z.infer<typeof purchaseIntentSchema>;

// ---------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------

// WHY: every API error has the same shape, so the frontend handles all of
// them with one piece of code.
export const apiErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

// ---------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------

// WHY: sign up and log in need the same two fields; we trim and lower-case the
// email so "Bob@X.com" and "bob@x.com" are the same account.
export const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(8, "Password must be at least 8 characters").max(200),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export type User = { id: string; email: string };

// ---------------------------------------------------------------------
// Studies
// ---------------------------------------------------------------------

// WHY: the spec says a study has a topic and 5 to 8 questions. The company
// name and details tell the AI interviewer who the study is for, so its
// follow-up questions can mention the company's products and situation.
const companyNameSchema = z.string().trim().min(2).max(120);
const companyDetailsSchema = z.string().trim().max(1000);

export const createStudySchema = z.object({
  topic: z.string().trim().min(3).max(200),
  companyName: companyNameSchema,
  companyDetails: companyDetailsSchema.default(""),
  questions: z.array(z.string().trim().min(5).max(500)).min(5).max(8),
});
export type CreateStudyInput = z.infer<typeof createStudySchema>;

// WHY: a researcher can rename a study or move it through its lifecycle.
export const updateStudySchema = z
  .object({
    topic: z.string().trim().min(3).max(200).optional(),
    companyName: companyNameSchema.optional(),
    companyDetails: companyDetailsSchema.optional(),
    status: studyStatusSchema.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: "Send at least one field to change",
  });
export type UpdateStudyInput = z.infer<typeof updateStudySchema>;

export type Study = {
  id: string;
  topic: string;
  companyName: string;
  companyDetails: string;
  status: StudyStatus;
  shareToken: string;
  createdAt: string;
};

// customerText = the AI's customer-facing wording (null until the first
// person opens the interview link). Only researchers see both versions.
export type Question = { id: string; position: number; text: string; customerText: string | null };

export type StudyDetail = Study & { questions: Question[] };

// ---------------------------------------------------------------------
// Pagination
// ---------------------------------------------------------------------

// WHY: lists can grow large, so we return them a page at a time. The
// "cursor" points just after the last item of the previous page (keyset
// pagination), which stays fast and never repeats or skips rows.
export const pageQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type PageQuery = z.infer<typeof pageQuerySchema>;

export type Page<T> = { items: T[]; nextCursor: string | null };

// ---------------------------------------------------------------------
// Interviews and messages
// ---------------------------------------------------------------------

// WHY: the expert starts an interview from the share link's token.
export const startInterviewSchema = z.object({
  shareToken: z.string().min(10).max(100),
});

// WHY: limit message length so one huge paste can't blow up the AI bill.
export const sendMessageSchema = z.object({
  content: z.string().trim().min(1).max(4000),
});

export type Message = {
  id: string;
  role: MessageRole;
  content: string;
  createdAt: string;
};

export type InterviewSummary = {
  id: string;
  status: InterviewStatus;
  startedAt: string;
  completedAt: string | null;
  messageCount: number;
};

export type InterviewDetail = InterviewSummary & { messages: Message[] };

// WHY no topic: the topic is the researcher's internal question (e.g. "why
// are we losing customers"). Showing it to people could bias their answers,
// so the public interview never sends it. The company NAME is sent, so
// people know which company the survey is for ("" when not set).
export type StartInterviewResponse = {
  interviewId: string;
  companyName: string;
  messages: Message[];
};

// ---------------------------------------------------------------------
// Signals (what the Extraction agent finds)
// ---------------------------------------------------------------------

// WHY: this is the exact shape the Extraction agent must return. zod checks
// the AI's output against it, so bad AI output never reaches the database.
export const extractedSignalSchema = z.object({
  vendor: z.string().trim().min(1).max(100),
  sentiment: z.number().min(-1).max(1),
  purchaseIntent: purchaseIntentSchema,
  quote: z.string().trim().min(3).max(1000),
});
export type ExtractedSignal = z.infer<typeof extractedSignalSchema>;

export const extractionResultSchema = z.object({
  signals: z.array(extractedSignalSchema).max(30),
});
export type ExtractionResult = z.infer<typeof extractionResultSchema>;

export type Signal = ExtractedSignal & {
  id: string;
  interviewId: string;
  createdAt: string;
};

// WHY: the dashboard filters by date range (?from=2026-01-01&to=2026-03-31).
export const dateRangeSchema = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});
export type DateRange = z.infer<typeof dateRangeSchema>;

export type VendorSummary = {
  vendor: string;
  mentions: number;
  avgSentiment: number;
  highIntent: number;
};

// WHY: the chart needs one row per (week, vendor) with the average sentiment.
export type WeeklySignal = {
  week: string; // ISO date of the Monday that starts the week
  vendor: string;
  avgSentiment: number;
  mentions: number;
};

// ---------------------------------------------------------------------
// Ask (Research agent) and feedback
// ---------------------------------------------------------------------

// WHY: the researcher's question; "deep" switches to the strongest model.
export const askSchema = z.object({
  question: z.string().trim().min(3).max(1000),
  deep: z.boolean().default(false),
});
export type AskInput = z.infer<typeof askSchema>;

export type AskResponse = {
  answerId: string;
  answer: string;
  model: string;
  toolCalls: number;
};

// WHY: thumbs up (+1) / down (-1) on an AI answer, used later to judge quality.
export const feedbackSchema = z.object({
  studyId: z.uuid(),
  answerId: z.uuid(),
  question: z.string().max(1000),
  value: z.union([z.literal(1), z.literal(-1)]),
  comment: z.string().max(1000).optional(),
});
export type FeedbackInput = z.infer<typeof feedbackSchema>;

// ---------------------------------------------------------------------
// Reports (weekly brief)
// ---------------------------------------------------------------------

export type Report = {
  id: string;
  weekStart: string;
  body: string;
  createdAt: string;
};

// ---------------------------------------------------------------------
// Company policy documents (RAG)
// ---------------------------------------------------------------------

// WHY: one uploaded policy file, as shown in the Policies page list.
export type PolicyDocument = {
  id: string;
  title: string;
  filename: string;
  chunkCount: number;
  /** true when its chunks have embeddings ("search by meaning") */
  embedded: boolean;
  createdAt: string;
};

// "meaning" = embeddings (Voyage AI); "keyword" = Postgres full-text search
export type PolicySearchMode = "meaning" | "keyword";

// One matching piece of a policy document, with how well it matched.
export type PolicyHit = { documentTitle: string; content: string; score: number };

// WHY: the "Test search" box on the Policies page.
export const policySearchSchema = z.object({ query: z.string().trim().min(2).max(500) });
export type PolicySearchResponse = { mode: PolicySearchMode; hits: PolicyHit[] };
