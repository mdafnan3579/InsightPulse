// =====================================================================
// routes/documents.ts — upload, list, delete and test-search policies.
// WHY: the researcher's company policies (PDF, Word, text) feed the RAG
// search that the Research agent uses in the Ask tab. All routes need login
// and only ever touch the logged-in user's own documents.
// =====================================================================
import express, { Router } from "express";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  type PolicyDocument,
  type PolicySearchResponse,
  policySearchSchema,
} from "@insightpulse/shared";
import { ingestDocument, searchPolicies } from "../ai/policyStore.js";
import { currentUser, requireAuth } from "../auth/middleware.js";
import { documentChunks, documents } from "../db/schema.js";
import type { AppDeps } from "../deps.js";
import { notFound } from "../errors.js";
import { extractDocumentText } from "../lib/documentText.js";

const MAX_UPLOAD = "10mb";

// The file arrives as the raw request body; name and title come in the URL.
const uploadQuerySchema = z.object({
  filename: z.string().trim().min(1).max(200),
  title: z.string().trim().min(1).max(200).optional(),
});

export function documentsRouter({ db, ai, config }: AppDeps): Router {
  const router = Router();
  router.use(requireAuth(config.JWT_SECRET));

  // WHY: the Policies page list, newest first, with whether each one can be
  // searched by meaning (has embeddings) or only by keywords.
  router.get("/", async (_req, res) => {
    const user = currentUser(res);
    const rows = await db
      .select({
        id: documents.id,
        title: documents.title,
        filename: documents.filename,
        chunkCount: documents.chunkCount,
        createdAt: documents.createdAt,
        embedded: sql<boolean>`exists (select 1 from ${documentChunks} where ${documentChunks.documentId} = ${documents.id} and ${documentChunks.embedding} is not null)`,
      })
      .from(documents)
      .where(eq(documents.ownerId, user.id))
      .orderBy(desc(documents.createdAt));
    const body: PolicyDocument[] = rows.map((r) => ({
      ...r,
      embedded: Boolean(r.embedded),
      createdAt: r.createdAt.toISOString(),
    }));
    res.json(body);
  });

  // WHY: upload one file. express.raw() reads the bytes as they are (no
  // form parsing library needed); the 10 MB limit stops huge uploads.
  router.post("/", express.raw({ type: () => true, limit: MAX_UPLOAD }), async (req, res) => {
    const user = currentUser(res);
    const { filename, title } = uploadQuerySchema.parse(req.query);
    const bytes = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const text = await extractDocumentText(filename, bytes);
    const doc = await ingestDocument(db, ai.embedder, {
      ownerId: user.id,
      title: title ?? filename.replace(/\.[^.]+$/, ""),
      filename,
      text,
    });
    const body: PolicyDocument = {
      id: doc.id,
      title: doc.title,
      filename: doc.filename,
      chunkCount: doc.chunkCount,
      embedded: Boolean(ai.embedder) && doc.chunkCount > 0,
      createdAt: doc.createdAt.toISOString(),
    };
    res.status(201).json(body);
  });

  // WHY: remove a document; its chunks are deleted with it (cascade).
  router.delete("/:id", async (req, res) => {
    const user = currentUser(res);
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) throw notFound("Document not found");
    const deleted = await db
      .delete(documents)
      .where(and(eq(documents.id, id.data), eq(documents.ownerId, user.id)))
      .returning({ id: documents.id });
    if (deleted.length === 0) throw notFound("Document not found");
    res.status(204).end();
  });

  // WHY: for learning and debugging. Shows exactly which chunks RAG would
  // hand to the AI for a question, and how well each one matched.
  router.post("/search", async (req, res) => {
    const user = currentUser(res);
    const { query } = policySearchSchema.parse(req.body);
    const body: PolicySearchResponse = await searchPolicies(db, ai.embedder, user.id, query);
    res.json(body);
  });

  return router;
}
