// =====================================================================
// ai/grounding.ts — throw away quotes the AI made up.
// WHY: language models sometimes "hallucinate" — they invent a quote that
// sounds right but was never said. A dashboard full of fake quotes would be
// worse than useless. So we keep a signal ONLY if its quote really appears
// in what the expert typed.
// =====================================================================
import type { ExtractedSignal } from "@insightpulse/shared";

// WHY: compare text fairly: ignore case, curly vs straight quotes, extra
// spaces and surrounding punctuation, which models often change slightly.
export function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, " ")
    .replace(/^[\s"'.,!?;:…-]+|[\s"'.,!?;:…-]+$/g, "")
    .trim();
}

// WHY: split signals into "kept" (quote found in the expert's words) and
// "dropped" (not found), so we can save the first and log the second.
export function filterGroundedSignals(signals: ExtractedSignal[], expertText: string) {
  const haystack = normalizeForMatch(expertText);
  const kept: ExtractedSignal[] = [];
  const dropped: ExtractedSignal[] = [];
  for (const signal of signals) {
    const needle = normalizeForMatch(signal.quote);
    if (needle.length >= 3 && haystack.includes(needle)) kept.push(signal);
    else dropped.push(signal);
  }
  return { kept, dropped };
}
