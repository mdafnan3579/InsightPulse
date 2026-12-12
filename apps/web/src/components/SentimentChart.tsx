// =====================================================================
// components/SentimentChart.tsx — sentiment over time, one line per vendor.
// WHY a line chart: the question is "is opinion of each vendor going up or
// down over time?" — lines over weeks show trends best.
// =====================================================================
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { WeeklySignal } from "@insightpulse/shared";
import { formatWeek, toChartRows } from "../lib/weekly";
import { EmptyState } from "./States";

// A colour-blind-friendly palette (distinct hues, similar strength).
const COLORS = ["#4f46e5", "#0d9488", "#dc2626", "#d97706", "#7c3aed", "#0284c7"];

// WHY: turn API rows into chart rows and draw them.
export function SentimentChart({ rows }: { rows: WeeklySignal[] }) {
  const { data, vendors } = toChartRows(rows);
  if (data.length === 0) {
    return (
      <EmptyState title="No signals yet">
        They appear here after interviews are completed.
      </EmptyState>
    );
  }
  return (
    <div className="chart" aria-label="Average sentiment per vendor per week">
      <ResponsiveContainer width="100%" height={300}>
        <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: -16 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis
            dataKey="week"
            tickFormatter={formatWeek}
            tick={{ fontSize: 12 }}
            stroke="var(--muted)"
          />
          <YAxis
            domain={[-1, 1]}
            ticks={[-1, -0.5, 0, 0.5, 1]}
            tick={{ fontSize: 12 }}
            stroke="var(--muted)"
          />
          <ReferenceLine y={0} stroke="var(--muted)" strokeDasharray="4 4" />
          <Tooltip
            labelFormatter={(w) => `Week of ${formatWeek(String(w))}`}
            formatter={(v) => (typeof v === "number" ? v.toFixed(2) : String(v))}
          />
          <Legend />
          {vendors.map((vendor, i) => (
            <Line
              key={vendor}
              type="monotone"
              dataKey={vendor}
              stroke={COLORS[i % COLORS.length]}
              strokeWidth={2}
              dot={{ r: 3 }}
              connectNulls
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
