// =====================================================================
// routes/serializers.ts — turn database rows into API JSON.
// WHY: database rows have Date objects and internal columns (ownerId,
// passwordHash). The API should send a clean, stable shape with ISO date
// strings, matching the types in @insightpulse/shared.
// =====================================================================
import type { Message, Question, Study } from "@insightpulse/shared";
import type { messages, questions, studies } from "../db/schema.js";

// WHY: never leak ownerId; dates become strings the browser can parse.
export function toStudy(row: typeof studies.$inferSelect): Study {
  return {
    id: row.id,
    topic: row.topic,
    companyName: row.companyName,
    companyDetails: row.companyDetails,
    status: row.status,
    shareToken: row.shareToken,
    createdAt: row.createdAt.toISOString(),
  };
}

// WHY: a question with both wordings (the researcher's and the customer's).
export function toQuestion(row: typeof questions.$inferSelect): Question {
  return { id: row.id, position: row.position, text: row.text, customerText: row.customerText };
}

// WHY: same idea for chat messages.
export function toMessage(
  row: Pick<typeof messages.$inferSelect, "id" | "role" | "content" | "createdAt">,
): Message {
  return {
    id: row.id,
    role: row.role,
    content: row.content,
    createdAt: row.createdAt.toISOString(),
  };
}
