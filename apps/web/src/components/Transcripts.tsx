// =====================================================================
// components/Transcripts.tsx — list of interviews with "Load more".
// WHY: researchers need to read what experts actually said, not just the
// numbers. Clicking an interview opens its full conversation.
// =====================================================================
import { useState } from "react";
import { useInterview, useInterviews } from "../api/hooks";
import { EmptyState, ErrorState, Loading } from "./States";
import { StatusBadge } from "./StatusBadge";

// WHY: show one opened conversation as chat bubbles.
function TranscriptView({ studyId, interviewId }: { studyId: string; interviewId: string }) {
  const q = useInterview(studyId, interviewId);
  if (q.isPending) return <Loading label="Loading transcript…" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  return (
    <div className="transcript">
      {q.data.messages.map((m) => (
        <div key={m.id} className={`bubble bubble-${m.role}`}>
          <span className="bubble-who">{m.role === "user" ? "Expert" : "Interviewer"}</span>
          {m.content}
        </div>
      ))}
    </div>
  );
}

// WHY: the list; only one transcript is open at a time to keep it readable.
export function Transcripts({ studyId }: { studyId: string }) {
  const q = useInterviews(studyId);
  const [open, setOpen] = useState<string | null>(null);

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const items = q.data.pages.flatMap((p) => p.items);
  if (items.length === 0) {
    return (
      <EmptyState title="No interviews yet">
        Share the interview link with experts to get started.
      </EmptyState>
    );
  }

  return (
    <div className="stack">
      <ul className="list">
        {items.map((it) => (
          <li key={it.id} className="list-item">
            <button
              className="list-button"
              aria-expanded={open === it.id}
              onClick={() => setOpen(open === it.id ? null : it.id)}
            >
              <span>{new Date(it.startedAt).toLocaleString()}</span>
              <span className="muted">{it.messageCount} messages</span>
              <StatusBadge status={it.status} />
            </button>
            {open === it.id && <TranscriptView studyId={studyId} interviewId={it.id} />}
          </li>
        ))}
      </ul>
      {q.hasNextPage && (
        <button
          className="btn btn-secondary"
          disabled={q.isFetchingNextPage}
          onClick={() => void q.fetchNextPage()}
        >
          {q.isFetchingNextPage ? "Loading…" : "Load more"}
        </button>
      )}
    </div>
  );
}
