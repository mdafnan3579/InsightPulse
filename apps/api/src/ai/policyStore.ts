// =====================================================================
// ai/policyStore.ts — RAG over company policies: save and search.
// The full RAG flow:
//   upload → extract text → cut into chunks → embed → save   (ingestDocument)
//   question → embed → find closest chunks → give them to Claude (searchPolicies)
// Claude itself is never "trained": it just reads the chunks we find, every
// time, as part of its input. Change a policy → re-upload → answers change.
// =====================================================================
import type { PolicyHit, PolicySearchMode } from "@insightpulse/shared";
import { and, cosineDistance, desc, eq, isNotNull, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { documentChunks, documents } from "../db/schema.js";
import { chunkText } from "../lib/chunking.js";
import type { Embedder } from "./embeddings.js";

// WHY: save one document as chunks (with embeddings when we have a model).
export async function ingestDocument(
  db: Db,
  embedder: Embedder | null,
  doc: { ownerId: string; title: string; filename: string; text: string },
) {
  const chunks = chunkText(doc.text);
  // embed BEFORE opening the transaction: it's a slow network call
  const vectors = embedder ? await embedder.embed(chunks, "document") : null;

  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(documents)
      .values({
        ownerId: doc.ownerId,
        title: doc.title,
        filename: doc.filename,
        chunkCount: chunks.length,
      })
      .returning();
    if (chunks.length > 0) {
      await tx.insert(documentChunks).values(
        chunks.map((content, i) => ({
          documentId: created!.id,
          ownerId: doc.ownerId,
          position: i,
          content,
          embedding: vectors?.[i] ?? null,
        })),
      );
    }
    return created!;
  });
}

// WHY: Postgres keyword search needs a query like "price | refund | policy".
// We keep only plain words, so nothing the user types can break the query.
function toKeywordQuery(question: string): string | null {
  const words = question
    .toLowerCase()
    .match(/[a-z0-9]{3,}/g)
    ?.slice(0, 20);
  return words?.length ? words.join(" | ") : null;
}

// WHY: find the k chunks that best answer the question, for one owner.
// "meaning" search (embeddings) when available, otherwise keyword search.
export async function searchPolicies(
  db: Db,
  embedder: Embedder | null,
  ownerId: string,
  question: string,
  k = 5,
): Promise<{ mode: PolicySearchMode; hits: PolicyHit[] }> {
  const [embedded] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(documentChunks)
    .where(and(eq(documentChunks.ownerId, ownerId), isNotNull(documentChunks.embedding)));

  if (embedder && (embedded?.n ?? 0) > 0) {
    const [queryVector] = await embedder.embed([question], "query");
    // cosine distance: 0 = same meaning, 2 = opposite; similarity = 1 - distance
    const similarity = sql<number>`1 - (${cosineDistance(documentChunks.embedding, queryVector!)})`;
    const rows = await db
      .select({
        documentTitle: documents.title,
        content: documentChunks.content,
        score: similarity,
      })
      .from(documentChunks)
      .innerJoin(documents, eq(documents.id, documentChunks.documentId))
      .where(and(eq(documentChunks.ownerId, ownerId), isNotNull(documentChunks.embedding)))
      .orderBy(desc(similarity))
      .limit(k);
    return { mode: "meaning", hits: rows.map((r) => ({ ...r, score: round(r.score) })) };
  }

  const keywords = toKeywordQuery(question);
  if (!keywords) return { mode: "keyword", hits: [] };
  const vector = sql`to_tsvector('english', ${documentChunks.content})`;
  const query = sql`to_tsquery('english', ${keywords})`;
  const rank = sql<number>`ts_rank(${vector}, ${query})`;
  const rows = await db
    .select({ documentTitle: documents.title, content: documentChunks.content, score: rank })
    .from(documentChunks)
    .innerJoin(documents, eq(documents.id, documentChunks.documentId))
    .where(and(eq(documentChunks.ownerId, ownerId), sql`${vector} @@ ${query}`))
    .orderBy(desc(rank))
    .limit(k);
  return { mode: "keyword", hits: rows.map((r) => ({ ...r, score: round(r.score) })) };
}

const round = (n: number) => Math.round(Number(n) * 1000) / 1000;
