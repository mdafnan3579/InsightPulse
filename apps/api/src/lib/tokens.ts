// =====================================================================
// lib/tokens.ts — random tokens.
// WHY: the share link must be impossible to guess, otherwise strangers could
// fill a study with fake interviews. 24 random bytes = 192 bits of randomness.
// =====================================================================
import { randomBytes } from "node:crypto";

// WHY: produces a URL-safe random string for share links.
export function newShareToken(): string {
  return randomBytes(24).toString("base64url");
}
