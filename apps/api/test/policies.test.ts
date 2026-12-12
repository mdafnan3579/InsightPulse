// Tests for RAG over company policies (upload → chunk → embed → search).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Embedder } from "../src/ai/embeddings.js";
import { runResearchTool } from "../src/ai/researchTools.js";
import { EMBEDDING_DIMENSIONS } from "../src/db/schema.js";
import { chunkText } from "../src/lib/chunking.js";
import { extractDocumentText } from "../src/lib/documentText.js";
import { sampleStudy, setup, signedInAgent, type TestCtx } from "./helpers.js";

const policyFile = fileURLToPath(
  new URL("../../../docs/sample-policies/ai-platform-usage-policy.md", import.meta.url),
);
const policy = readFileSync(policyFile);

// WHY: a FAKE embedding model so tests never call Voyage AI. Each word adds 1
// to a slot chosen by its hash, with a few synonyms mapped to the same word,
// so "money back" lands near "refund" just like a real model would do.
const SYNONYMS: Record<string, string> = { money: "refund", back: "refund", refunds: "refund" };
const fakeEmbedder: Embedder = {
  model: "fake",
  async embed(texts) {
    return texts.map((t) => {
      const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
      for (const raw of t.toLowerCase().match(/[a-z]{3,}/g) ?? []) {
        const w = SYNONYMS[raw] ?? raw;
        let h = 0;
        for (const c of w) h = (h * 31 + c.charCodeAt(0)) % EMBEDDING_DIMENSIONS;
        v[h]! += 1;
      }
      return v;
    });
  },
};

let ctx: TestCtx;
let alice: Awaited<ReturnType<typeof signedInAgent>>;
let bob: Awaited<ReturnType<typeof signedInAgent>>;

beforeAll(async () => {
  ctx = await setup();
  alice = await signedInAgent(ctx.app, "alice-policies@example.com");
  bob = await signedInAgent(ctx.app, "bob-policies@example.com");
});
afterAll(async () => {
  await ctx.handle.close();
});

// WHY: the browser sends the file bytes as the body; name goes in the URL.
function upload(agent: typeof alice, filename: string, bytes: Buffer) {
  return agent
    .post(`/api/documents?filename=${encodeURIComponent(filename)}`)
    .set("content-type", "application/octet-stream")
    .send(bytes);
}

describe("chunking", () => {
  it("cuts a document into overlapping pieces of about the right size", () => {
    const chunks = chunkText(policy.toString("utf8"), { size: 1000, overlap: 150 });
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(1000 + 160);
    // nothing is lost: every section heading appears in some chunk
    for (const heading of ["## 7. Data retention", "## 10. Pricing", "## 14. Changes"]) {
      expect(chunks.some((c) => c.includes(heading))).toBe(true);
    }
  });
});

// WHY: a tiny valid one-page PDF built in code, so the test needs no file.
function tinyPdf(line: string): Buffer {
  const content = `BT /F1 18 Tf 72 720 Td (${line}) Tj ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, "latin1");
}

describe("reading files", () => {
  it("extracts the text of a PDF", async () => {
    const text = await extractDocumentText("p.pdf", tinyPdf("Refunds are given within 30 days."));
    expect(text).toContain("Refunds are given within 30 days.");
  });
});

describe("keyword search (no embedding model)", () => {
  it("uploads a policy, lists it and finds the refund rules", async () => {
    const res = await upload(alice, "ai-platform-usage-policy.md", policy);
    expect(res.status).toBe(201);
    expect(res.body.chunkCount).toBeGreaterThan(3);
    expect(res.body.embedded).toBe(false);

    const list = await alice.get("/api/documents");
    expect(list.body).toHaveLength(1);
    expect(list.body[0].title).toBe("ai-platform-usage-policy");

    const search = await alice.post("/api/documents/search").send({ query: "refund rules" });
    expect(search.body.mode).toBe("keyword");
    expect(search.body.hits[0].content).toContain("Refunds are given");
  });

  it("never shows one company's policies to another account", async () => {
    expect((await bob.get("/api/documents")).body).toHaveLength(0);
    const search = await bob.post("/api/documents/search").send({ query: "refund" });
    expect(search.body.hits).toHaveLength(0);
  });

  it("rejects file types it cannot read", async () => {
    const res = await upload(alice, "photo.png", Buffer.from("not really a png"));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("unsupported_file");
  });

  it("lets the Research agent search policies as the read-only role", async () => {
    const study = await alice.post("/api/studies").send(sampleStudy);
    const out = JSON.parse(
      await runResearchTool(ctx.handle.db, study.body.id, "search_policies", {
        query: "how long is data kept after deleting",
      }),
    );
    expect(out.hits.some((h: { content: string }) => h.content.includes("Data retention"))).toBe(
      true,
    );
  });

  it("deletes a document and its chunks", async () => {
    const [doc] = (await alice.get("/api/documents")).body;
    expect((await alice.delete(`/api/documents/${doc.id}`)).status).toBe(204);
    expect((await alice.get("/api/documents")).body).toHaveLength(0);
    const search = await alice.post("/api/documents/search").send({ query: "refund" });
    expect(search.body.hits).toHaveLength(0);
  });
});

describe("search by meaning (with an embedding model)", () => {
  it("finds the refund section for 'money back' even without the word 'refund'", async () => {
    ctx.ai.embedder = fakeEmbedder;
    const res = await upload(bob, "policy.md", policy);
    expect(res.body.embedded).toBe(true);

    const search = await bob.post("/api/documents/search").send({ query: "money back" });
    expect(search.body.mode).toBe("meaning");
    expect(search.body.hits[0].content).toContain("Refunds are given");
    expect(search.body.hits[0].score).toBeGreaterThan(0);
    ctx.ai.embedder = null;
  });
});
