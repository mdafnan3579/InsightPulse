// =====================================================================
// components/VendorTable.tsx — mentions and sentiment per vendor.
// WHY a table next to the chart: the chart shows trends, the table gives
// exact numbers you can compare and sort mentally.
// =====================================================================
import type { VendorSummary } from "@insightpulse/shared";
import { EmptyState } from "./States";

// WHY: colour the sentiment so good/bad stands out without reading numbers.
function sentimentClass(value: number) {
  if (value >= 0.2) return "pos";
  if (value <= -0.2) return "neg";
  return "neutral";
}

// WHY: draw one row per vendor.
export function VendorTable({ rows }: { rows: VendorSummary[] }) {
  if (rows.length === 0) return <EmptyState title="No vendors mentioned yet" />;
  return (
    <table className="table">
      <thead>
        <tr>
          <th>Vendor</th>
          <th className="num">Mentions</th>
          <th className="num">Avg sentiment</th>
          <th className="num">High intent</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.vendor}>
            <td>{r.vendor}</td>
            <td className="num">{r.mentions}</td>
            <td className={`num sentiment ${sentimentClass(r.avgSentiment)}`}>
              {r.avgSentiment > 0 ? "+" : ""}
              {r.avgSentiment.toFixed(2)}
            </td>
            <td className="num">{r.highIntent}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
