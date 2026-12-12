// =====================================================================
// lib/dates.ts — small date helpers.
// =====================================================================

// WHY: the dashboard sends dates like "2026-03-31". We turn them into
// timestamps; the "to" date is inclusive, so we move it to the next midnight.
export function rangeToTimestamps(range: { from?: string; to?: string }) {
  const from = range.from ? new Date(`${range.from}T00:00:00Z`) : undefined;
  const to = range.to
    ? new Date(new Date(`${range.to}T00:00:00Z`).getTime() + 86_400_000)
    : undefined;
  return { from, to };
}

// WHY: reports are stored per week; this finds the Monday (UTC) of a date.
export function mondayOf(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay(); // 0 = Sunday
  d.setUTCDate(d.getUTCDate() - ((day + 6) % 7));
  return d.toISOString().slice(0, 10);
}
