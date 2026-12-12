// =====================================================================
// ai/embeddings.ts — turn text into "embeddings" (lists of numbers).
// WHY (RAG step 3): to search by MEANING, every chunk and every question is
// turned into 1024 numbers by an embedding model. Texts that mean similar
// things ("price too high" / "too expensive") get similar numbers, so the
// database can find the closest chunks even when the words differ.
// Anthropic does not make an embedding model; Voyage AI is the provider
// Anthropic recommends. Without VOYAGE_API_KEY this returns null and the
// app falls back to keyword search.
// =====================================================================
import { z } from "zod";
import { EMBEDDING_DIMENSIONS } from "../db/schema.js";
import { AppError } from "../errors.js";

export type Embedder = {
  model: string;
  /** "document" for chunks being stored, "query" for a search question */
  embed(texts: string[], inputType: "document" | "query"): Promise<number[][]>;
};

const responseSchema = z.object({
  data: z.array(z.object({ index: z.number(), embedding: z.array(z.number()) })),
});

const BATCH = 64; // Voyage accepts many texts per request; keep requests small

// WHY: a tiny client for Voyage's REST API (POST /v1/embeddings).
export function createVoyageEmbedder(apiKey: string | undefined, model: string): Embedder | null {
  if (!apiKey) return null;
  return {
    model,
    async embed(texts, inputType) {
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += BATCH) {
        const res = await fetch("https://api.voyageai.com/v1/embeddings", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            input: texts.slice(i, i + BATCH),
            model,
            input_type: inputType,
            output_dimension: EMBEDDING_DIMENSIONS,
          }),
        });
        if (!res.ok) {
          throw new AppError(502, "embedding_failed", `Voyage AI error ${res.status}`);
        }
        const body = responseSchema.parse(await res.json());
        out.push(...body.data.sort((a, b) => a.index - b.index).map((d) => d.embedding));
      }
      return out;
    },
  };
}
