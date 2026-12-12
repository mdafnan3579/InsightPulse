// =====================================================================
// components/ReportsTab.tsx — the weekly briefs written by the Report agent.
// WHY: the latest brief is shown in full; older ones are folded away so the
// page stays short.
// =====================================================================
import Markdown from "react-markdown";
import { useReports } from "../api/hooks";
import { EmptyState, ErrorState, Loading } from "./States";

// WHY: display briefs, newest first.
export function ReportsTab({ studyId }: { studyId: string }) {
  const q = useReports(studyId);
  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (q.data.length === 0) {
    return (
      <EmptyState title="No weekly brief yet">
        Briefs are written every Monday for active studies. To create one now, run{" "}
        <code>npm run report:run</code>.
      </EmptyState>
    );
  }
  const [latest, ...older] = q.data;
  return (
    <div className="stack">
      <article className="card">
        <p className="muted small">Week of {latest!.weekStart}</p>
        <div className="markdown">
          <Markdown>{latest!.body}</Markdown>
        </div>
      </article>
      {older.map((r) => (
        <details key={r.id} className="card">
          <summary>Week of {r.weekStart}</summary>
          <div className="markdown">
            <Markdown>{r.body}</Markdown>
          </div>
        </details>
      ))}
    </div>
  );
}
