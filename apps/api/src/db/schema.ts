// =====================================================================
// db/schema.ts — the database tables, written in TypeScript with Drizzle.
// WHY: describing tables in code (instead of hand-written SQL) gives us
// type-safe queries: if you mistype a column name, the compiler catches it.
// `npm run db:generate` turns this file into SQL migration files.
// See docs/PLAN.md for what each table is for.
// =====================================================================
import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  real,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";

// --- enums: Postgres only accepts these exact values ---
export const studyStatus = pgEnum("study_status", ["draft", "active", "closed"]);
export const interviewStatus = pgEnum("interview_status", ["in_progress", "completed"]);
export const messageRole = pgEnum("message_role", ["user", "assistant"]);
export const purchaseIntent = pgEnum("purchase_intent", ["none", "low", "medium", "high"]);

// Reusable column helpers (every table has a uuid id and a created_at time)
const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

// Researchers who log in.
export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: createdAt(),
});

// A study = a topic + questions + a share link.
export const studies = pgTable(
  "studies",
  {
    id: id(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    topic: text("topic").notNull(),
    // Step 6+: who the study is for, so the AI can ask company-specific
    // follow-ups. Empty string for studies created before these existed.
    companyName: text("company_name").notNull().default(""),
    companyDetails: text("company_details").notNull().default(""),
    status: studyStatus("status").notNull().default("draft"),
    shareToken: text("share_token").notNull().unique(),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  // index for "list my studies, newest first" with keyset pagination
  (t) => [index("studies_owner_created_idx").on(t.ownerId, t.createdAt, t.id)],
);

// The 5–8 questions of a study, in order.
export const questions = pgTable(
  "questions",
  {
    id: id(),
    studyId: uuid("study_id")
      .notNull()
      .references(() => studies.id, { onDelete: "cascade" }),
    position: smallint("position").notNull(),
    text: text("text").notNull(),
    // The same question reworded for customers by the AI (e.g. "why are we
    // losing sales?" → "Why do you think Nike's sales have dropped?").
    // null = not rewritten yet; filled the first time someone opens the link.
    customerText: text("customer_text"),
  },
  (t) => [uniqueIndex("questions_study_position_idx").on(t.studyId, t.position)],
);

// One expert's conversation.
export const interviews = pgTable(
  "interviews",
  {
    id: id(),
    studyId: uuid("study_id")
      .notNull()
      .references(() => studies.id, { onDelete: "cascade" }),
    status: interviewStatus("status").notNull().default("in_progress"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [index("interviews_study_started_idx").on(t.studyId, t.startedAt, t.id)],
);

// Every chat message (expert and AI) — the transcript.
export const messages = pgTable(
  "messages",
  {
    id: id(),
    interviewId: uuid("interview_id")
      .notNull()
      .references(() => interviews.id, { onDelete: "cascade" }),
    role: messageRole("role").notNull(),
    content: text("content").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("messages_interview_created_idx").on(t.interviewId, t.createdAt)],
);

// What the Extraction agent found in a finished interview.
export const signals = pgTable(
  "signals",
  {
    id: id(),
    studyId: uuid("study_id")
      .notNull()
      .references(() => studies.id, { onDelete: "cascade" }),
    interviewId: uuid("interview_id")
      .notNull()
      .references(() => interviews.id, { onDelete: "cascade" }),
    vendor: text("vendor").notNull(),
    sentiment: real("sentiment").notNull(),
    purchaseIntent: purchaseIntent("purchase_intent").notNull(),
    quote: text("quote").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("signals_study_vendor_created_idx").on(t.studyId, t.vendor, t.createdAt),
    // the database itself refuses a sentiment outside -1..1
    check("signals_sentiment_range", sql`${t.sentiment} >= -1 and ${t.sentiment} <= 1`),
  ],
);

// The Monday brief written by the Report agent (one per study per week).
export const reports = pgTable(
  "reports",
  {
    id: id(),
    studyId: uuid("study_id")
      .notNull()
      .references(() => studies.id, { onDelete: "cascade" }),
    weekStart: date("week_start").notNull(),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("reports_study_week_idx").on(t.studyId, t.weekStart)],
);

// Thumbs up / down on Research agent answers.
export const feedback = pgTable("feedback", {
  id: id(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  studyId: uuid("study_id")
    .notNull()
    .references(() => studies.id, { onDelete: "cascade" }),
  answerId: uuid("answer_id").notNull(),
  question: text("question").notNull(),
  value: integer("value").notNull(),
  comment: text("comment"),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------
// RAG (retrieval-augmented generation) over company policy documents.
// WHY two tables: a document (e.g. "AI Platform Usage Policy.pdf") is too
// long to send to the AI every time. We cut it into small "chunks" and, for
// each question, send only the few chunks that match it best.
// ---------------------------------------------------------------------

// Vector size of the embedding model (Voyage "voyage-3.5" → 1024 numbers).
export const EMBEDDING_DIMENSIONS = 1024;

// One uploaded file. Belongs to a researcher; used by all their studies.
export const documents = pgTable(
  "documents",
  {
    id: id(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    filename: text("filename").notNull(),
    chunkCount: integer("chunk_count").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("documents_owner_idx").on(t.ownerId, t.createdAt)],
);

// One small piece of a document, plus its "embedding": a list of 1024
// numbers that captures what the text MEANS. Texts with similar meaning get
// similar numbers, which is how "search by meaning" works.
export const documentChunks = pgTable(
  "document_chunks",
  {
    id: id(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    // copied from the document so searches can filter by owner directly
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    content: text("content").notNull(),
    // null when no embedding model is configured (keyword search is used)
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }),
    createdAt: createdAt(),
  },
  (t) => [
    index("document_chunks_owner_idx").on(t.ownerId),
    // fast "search by meaning" (HNSW = an index for nearest-neighbour search)
    index("document_chunks_embedding_idx").using("hnsw", t.embedding.op("vector_cosine_ops")),
    // fast keyword search (Postgres full-text search)
    index("document_chunks_fts_idx").using("gin", sql`to_tsvector('english', ${t.content})`),
  ],
);
