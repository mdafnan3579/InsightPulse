// =====================================================================
// lib/weekly.ts — reshape weekly rows for the chart.
// WHY: the API returns one row per (week, vendor):
//   { week: "2026-01-05", vendor: "Snowflake", avgSentiment: 0.5 }
// but a line chart wants one row per WEEK with a column per vendor:
//   { week: "2026-01-05", Snowflake: 0.5, Redshift: -0.2 }
// =====================================================================
import type { WeeklySignal } from "@insightpulse/shared";

export type ChartRow = { week: string } & Record<string, number | string>;

// WHY: pivot rows into chart rows, sorted by week, plus the vendor list
// (most-mentioned first, so the important lines get the first colours).
export function toChartRows(
  rows: WeeklySignal[],
  maxVendors = 6,
): { data: ChartRow[]; vendors: string[] } {
  const mentions = new Map<string, number>();
  for (const r of rows) mentions.set(r.vendor, (mentions.get(r.vendor) ?? 0) + r.mentions);
  const vendors = [...mentions.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, maxVendors)
    .map(([v]) => v);
  const keep = new Set(vendors);

  const byWeek = new Map<string, ChartRow>();
  for (const r of rows) {
    if (!keep.has(r.vendor)) continue;
    const row = byWeek.get(r.week) ?? { week: r.week };
    row[r.vendor] = r.avgSentiment;
    byWeek.set(r.week, row);
  }
  const data = [...byWeek.values()].sort((a, b) => a.week.localeCompare(b.week));
  return { data, vendors };
}

// WHY: show "Jan 5" instead of "2026-01-05" on the chart axis.
export function formatWeek(week: string): string {
  return new Date(`${week}T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

// WHY: the date-range picker sends a "from" date; this computes it.
export function daysAgo(days: number | null, now = new Date()): string | undefined {
  if (days === null) return undefined;
  return new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
}
