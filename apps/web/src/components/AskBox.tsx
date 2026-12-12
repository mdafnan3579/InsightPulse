// =====================================================================
// components/AskBox.tsx — ask the Research agent a question.
// WHY: charts answer the questions we planned for. The Ask box answers any
// question ("Which vendors are losing customers?") using the same data,
// with quotes as evidence. Thumbs up/down tell us if answers are useful.
// =====================================================================
import { useState, type FormEvent } from "react";
import Markdown from "react-markdown";
import type { AskResponse } from "@insightpulse/shared";
import { useAsk, useFeedback } from "../api/hooks";

const EXAMPLES = [
  "Which vendors are losing customers?",
  "Who has the most purchase intent?",
  "What do experts dislike about pricing?",
];

type Answer = AskResponse & { question: string; vote?: 1 | -1 };

// WHY: thumbs buttons for one answer; disabled after voting once.
function Feedback({
  studyId,
  answer,
  onVote,
}: {
  studyId: string;
  answer: Answer;
  onVote: (v: 1 | -1) => void;
}) {
  const feedback = useFeedback();
  const vote = (value: 1 | -1) => {
    onVote(value);
    feedback.mutate({ studyId, answerId: answer.answerId, question: answer.question, value });
  };
  return (
    <div className="feedback" aria-label="Was this answer helpful?">
      <button
        className={`btn btn-icon ${answer.vote === 1 ? "selected" : ""}`}
        disabled={answer.vote !== undefined}
        onClick={() => vote(1)}
        aria-label="Helpful"
      >
        👍
      </button>
      <button
        className={`btn btn-icon ${answer.vote === -1 ? "selected" : ""}`}
        disabled={answer.vote !== undefined}
        onClick={() => vote(-1)}
        aria-label="Not helpful"
      >
        👎
      </button>
      {answer.vote !== undefined && <span className="muted">Thanks for the feedback</span>}
    </div>
  );
}

// WHY: the question form plus the list of answers (newest first).
export function AskBox({ studyId }: { studyId: string }) {
  const ask = useAsk(studyId);
  const [question, setQuestion] = useState("");
  const [deep, setDeep] = useState(false);
  const [answers, setAnswers] = useState<Answer[]>([]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const q = question.trim();
    if (q.length < 3 || ask.isPending) return;
    ask.mutate(
      { question: q, deep },
      {
        onSuccess: (res) => {
          setAnswers((prev) => [{ ...res, question: q }, ...prev]);
          setQuestion("");
        },
      },
    );
  };

  return (
    <div className="stack">
      <form className="ask-form" onSubmit={submit}>
        <label htmlFor="ask" className="label">
          Ask a question about this study
        </label>
        <textarea
          id="ask"
          rows={2}
          value={question}
          maxLength={1000}
          placeholder="e.g. Which vendors are losing customers?"
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) submit(e);
          }}
        />
        <div className="row">
          <label className="checkbox">
            <input type="checkbox" checked={deep} onChange={(e) => setDeep(e.target.checked)} />
            Deep answer <span className="muted">(slower, uses the strongest model)</span>
          </label>
          <button
            className="btn btn-primary"
            disabled={ask.isPending || question.trim().length < 3}
          >
            {ask.isPending ? "Thinking…" : "Ask"}
          </button>
        </div>
        <div className="chips">
          {EXAMPLES.map((ex) => (
            <button type="button" key={ex} className="chip" onClick={() => setQuestion(ex)}>
              {ex}
            </button>
          ))}
        </div>
      </form>

      {ask.isError && (
        <div className="alert" role="alert">
          {ask.error.message}
        </div>
      )}

      {answers.map((a) => (
        <article key={a.answerId} className="card answer">
          <h3 className="answer-q">{a.question}</h3>
          <div className="markdown">
            <Markdown>{a.answer}</Markdown>
          </div>
          <div className="row">
            <span className="muted small">
              {a.model} · {a.toolCalls} database {a.toolCalls === 1 ? "lookup" : "lookups"}
            </span>
            <Feedback
              studyId={studyId}
              answer={a}
              onVote={(v) =>
                setAnswers((prev) =>
                  prev.map((x) => (x.answerId === a.answerId ? { ...x, vote: v } : x)),
                )
              }
            />
          </div>
        </article>
      ))}
    </div>
  );
}
