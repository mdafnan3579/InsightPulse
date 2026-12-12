// =====================================================================
// lib/pagination.ts — keyset ("cursor") pagination helpers.
// WHY: "OFFSET 1000" makes Postgres read and throw away 1000 rows, and rows
// shift when new ones are added. Keyset pagination instead says "give me the
// rows that come AFTER (createdAt, id) of the last row I saw". It stays fast
// and never repeats or skips a row. `id` is the tie-breaker when two rows
// have exactly the same timestamp.
// =====================================================================
import { badRequest } from "../errors.js";

export type Cursor = { createdAt: Date; id: string };

// WHY: turn the last row's (time, id) into an opaque string the browser sends back.
export function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`).toString("base64url");
}

// WHY: read the cursor string back, rejecting anything that was tampered with.
export function decodeCursor(cursor: string | undefined): Cursor | undefined {
  if (!cursor) return undefined;
  const [iso, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  const createdAt = new Date(iso ?? "");
  if (!id || Number.isNaN(createdAt.getTime()) || !/^[0-9a-f-]{36}$/i.test(id)) {
    throw badRequest("Invalid cursor", "invalid_cursor");
  }
  return { createdAt, id };
}

// WHY: we ask the database for limit+1 rows. If we got the extra row, there is
// another page, so we return a cursor; otherwise nextCursor is null.
export function toPage<T>(rows: T[], limit: number, keyOf: (row: T) => Cursor) {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items.at(-1);
  const nextCursor = hasMore && last ? encodeCursor(keyOf(last).createdAt, keyOf(last).id) : null;
  return { items, nextCursor };
}
