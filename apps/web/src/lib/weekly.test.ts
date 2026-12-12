// Tests for the weekly grouping used by the sentiment chart.
import { describe, expect, it } from "vitest";
import { daysAgo, toChartRows } from "./weekly";

describe("toChartRows", () => {
  it("pivots (week, vendor) rows into one row per week", () => {
    const { data, vendors } = toChartRows([
      { week: "2026-01-12", vendor: "Snowflake", avgSentiment: 0.4, mentions: 1 },
      { week: "2026-01-05", vendor: "Snowflake", avgSentiment: 0.5, mentions: 2 },
      { week: "2026-01-05", vendor: "Redshift", avgSentiment: -0.2, mentions: 1 },
    ]);
    expect(vendors).toEqual(["Snowflake", "Redshift"]); // most mentions first
    expect(data).toEqual([
      { week: "2026-01-05", Snowflake: 0.5, Redshift: -0.2 },
      { week: "2026-01-12", Snowflake: 0.4 },
    ]);
  });

  it("keeps only the top N vendors", () => {
    const rows = ["A", "B", "C"].map((v, i) => ({
      week: "2026-01-05",
      vendor: v,
      avgSentiment: 0,
      mentions: 3 - i,
    }));
    expect(toChartRows(rows, 2).vendors).toEqual(["A", "B"]);
  });

  it("handles no data", () => {
    expect(toChartRows([])).toEqual({ data: [], vendors: [] });
  });
});

describe("daysAgo", () => {
  it("computes a from-date, or undefined for all time", () => {
    expect(daysAgo(30, new Date("2026-03-31T12:00:00Z"))).toBe("2026-03-01");
    expect(daysAgo(null)).toBeUndefined();
  });
});
