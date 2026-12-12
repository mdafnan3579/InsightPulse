// =====================================================================
// lib/stream.ts — read the interviewer's streamed reply.
// WHY: the server sends the reply as plain text in small pieces. We glue
// the pieces together and, before showing them, remove the hidden markers:
// <<DONE>> (interview finished) and <<ERROR>> (reply broke halfway).
// =====================================================================
import { DONE_MARKER, ERROR_MARKER } from "@insightpulse/shared";

export type StreamState = { visible: string; done: boolean; error: boolean };

// WHY: a pure function (text in → result out) so it is easy to unit-test.
// It also hides a marker that has only PARTLY arrived (e.g. "<<DO"), so the
// expert never sees marker fragments flash on screen.
export function parseStreamText(raw: string): StreamState {
  const done = raw.includes(DONE_MARKER);
  const error = raw.includes(ERROR_MARKER);
  let visible = raw.replaceAll(DONE_MARKER, "").replaceAll(ERROR_MARKER, "");
  for (const marker of [DONE_MARKER, ERROR_MARKER]) {
    for (let len = marker.length - 1; len > 0; len--) {
      if (visible.endsWith(marker.slice(0, len))) {
        visible = visible.slice(0, -len);
        break;
      }
    }
  }
  return { visible: visible.trimEnd(), done, error };
}

// WHY: read a fetch() response body piece by piece and report progress.
// TextDecoder with { stream: true } correctly joins multi-byte characters
// (like emoji) that get split between two pieces.
export async function readTextStream(
  res: Response,
  onUpdate: (state: StreamState) => void,
): Promise<StreamState> {
  if (!res.body) {
    const state = parseStreamText(await res.text());
    onUpdate(state);
    return state;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let raw = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    raw += decoder.decode(value, { stream: true });
    onUpdate(parseStreamText(raw));
  }
  raw += decoder.decode();
  const final = parseStreamText(raw);
  onUpdate(final);
  return final;
}
