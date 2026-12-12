// =====================================================================
// pages/StudiesPage.tsx — the researcher's home: list + create a study.
// =====================================================================
import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { createStudySchema } from "@insightpulse/shared";
import { useCreateStudy, useStudies } from "../api/hooks";
import { EmptyState, ErrorState, Loading } from "../components/States";
import { StatusBadge } from "../components/StatusBadge";

// WHY: form to create a study. Starts with 5 empty questions (the minimum)
// and lets you add up to 8.
function CreateStudyForm({ onClose }: { onClose: () => void }) {
  const [topic, setTopic] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [companyDetails, setCompanyDetails] = useState("");
  const [questions, setQuestions] = useState<string[]>(["", "", "", "", ""]);
  const [error, setError] = useState<string | null>(null);
  const create = useCreateStudy();
  const navigate = useNavigate();

  const setQuestion = (i: number, value: string) =>
    setQuestions((qs) => qs.map((q, j) => (j === i ? value : q)));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = createStudySchema.safeParse({
      topic,
      companyName,
      companyDetails,
      questions: questions.filter((q) => q.trim() !== ""),
    });
    if (!parsed.success) {
      // WHY: zod's raw messages ("Too small: expected string…") don't say which
      // box is wrong, so we translate them into plain sentences per field.
      const issue = parsed.error.issues[0];
      setError(
        issue?.path[0] === "questions"
          ? "Write 5 to 8 questions (at least 5 characters each)."
          : issue?.path[0] === "topic"
            ? "Topic must be 3 to 200 characters."
            : issue?.path[0] === "companyName"
              ? "Enter the company name (2 to 120 characters)."
              : issue?.path[0] === "companyDetails"
                ? "Company details can be at most 1000 characters."
                : (issue?.message ?? "Check the form"),
      );
      return;
    }
    setError(null);
    create.mutate(parsed.data, { onSuccess: (study) => navigate(`/studies/${study.id}`) });
  };

  return (
    <form className="card stack" onSubmit={submit}>
      <h2>New study</h2>
      <label className="label" htmlFor="topic">
        Topic
      </label>
      <input
        id="topic"
        value={topic}
        placeholder="e.g. Cloud data warehouse buying decisions"
        onChange={(e) => setTopic(e.target.value)}
      />
      <p className="muted small">Only you see the topic. People answering never see it.</p>
      <label className="label" htmlFor="companyName">
        Company name
      </label>
      <input
        id="companyName"
        value={companyName}
        placeholder="e.g. Coca-Cola"
        onChange={(e) => setCompanyName(e.target.value)}
      />
      <label className="label" htmlFor="companyDetails">
        Company details (optional)
      </label>
      <textarea
        id="companyDetails"
        rows={3}
        maxLength={1000}
        value={companyDetails}
        placeholder="e.g. Soft-drink brand sold in supermarkets and vending machines. Main products: Coca-Cola, Diet Coke, Sprite. We raised prices in November."
        onChange={(e) => setCompanyDetails(e.target.value)}
      />
      <p className="muted small">
        The AI uses these details to ask more specific follow-up questions. They are never shown to
        the people answering.
      </p>
      <span className="label">Questions (5–8, asked in this order)</span>
      {questions.map((q, i) => (
        <div className="row" key={i}>
          <span className="q-number">{i + 1}</span>
          <input
            aria-label={`Question ${i + 1}`}
            value={q}
            onChange={(e) => setQuestion(i, e.target.value)}
          />
          {questions.length > 5 && (
            <button
              type="button"
              className="btn btn-ghost"
              aria-label={`Remove question ${i + 1}`}
              onClick={() => setQuestions((qs) => qs.filter((_, j) => j !== i))}
            >
              ✕
            </button>
          )}
        </div>
      ))}
      {questions.length < 8 && (
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => setQuestions((qs) => [...qs, ""])}
        >
          + Add question
        </button>
      )}
      {(error ?? create.error?.message) && (
        <div className="alert" role="alert">
          {error ?? create.error?.message}
        </div>
      )}
      <div className="row row-end">
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button className="btn btn-primary" disabled={create.isPending}>
          {create.isPending ? "Creating…" : "Create study"}
        </button>
      </div>
    </form>
  );
}

// WHY: the page: header, optional form, and the list with "Load more".
export function StudiesPage() {
  const q = useStudies();
  const [creating, setCreating] = useState(false);

  return (
    <div className="stack">
      <div className="page-header">
        <h1>Your studies</h1>
        {!creating && (
          <button className="btn btn-primary" onClick={() => setCreating(true)}>
            New study
          </button>
        )}
      </div>
      {creating && <CreateStudyForm onClose={() => setCreating(false)} />}
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.pages[0]?.items.length === 0 ? (
        <EmptyState title="No studies yet">
          Create your first study to get a share link for experts.
        </EmptyState>
      ) : (
        <>
          <ul className="list">
            {q.data.pages
              .flatMap((p) => p.items)
              .map((s) => (
                <li key={s.id} className="list-item">
                  <Link to={`/studies/${s.id}`} className="list-button">
                    <span className="list-title">{s.topic}</span>
                    <span className="muted">{new Date(s.createdAt).toLocaleDateString()}</span>
                    <StatusBadge status={s.status} />
                  </Link>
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
        </>
      )}
    </div>
  );
}
