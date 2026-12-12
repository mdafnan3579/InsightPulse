// =====================================================================
// lib/chunking.ts — cut a long document into small, overlapping pieces.
// WHY (RAG step 2): an AI can't read a 50-page policy for every question,
// and search works better on small focused pieces. ~1000 characters (a few
// paragraphs) is a common size. Each chunk repeats the end of the previous
// one ("overlap") so a sentence cut at a boundary is still found whole.
// =====================================================================

export type ChunkOptions = { size?: number; overlap?: number };

// WHY: split text into sentences, so a chunk never ends mid-sentence.
function sentences(paragraph: string): string[] {
  return paragraph.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g)?.map((s) => s.trim()) ?? [];
}

// WHY: the main function. Paragraphs are kept together when they fit;
// a paragraph longer than `size` is split by sentences.
export function chunkText(
  text: string,
  { size = 1000, overlap = 150 }: ChunkOptions = {},
): string[] {
  const paragraphs = text
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/) // blank line = new paragraph
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  // pieces no longer than `size`
  const pieces: string[] = [];
  for (const p of paragraphs) {
    if (p.length <= size) pieces.push(p);
    else {
      let current = "";
      for (const s of sentences(p)) {
        if (current && current.length + s.length + 1 > size) {
          pieces.push(current);
          current = "";
        }
        // a single giant "sentence" is cut hard
        current = current ? `${current} ${s}` : s.slice(0, size);
      }
      if (current) pieces.push(current);
    }
  }

  // join pieces into chunks of up to `size`, each starting with the tail
  // of the previous chunk (the overlap)
  const chunks: string[] = [];
  let current = "";
  for (const piece of pieces) {
    if (current && current.length + piece.length + 2 > size) {
      chunks.push(current);
      const tail = current.slice(-overlap);
      // start the overlap at a word boundary
      current = `…${tail.slice(tail.indexOf(" ") + 1)}\n\n${piece}`;
    } else {
      current = current ? `${current}\n\n${piece}` : piece;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}
