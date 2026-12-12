// =====================================================================
// pages/PoliciesPage.tsx — upload company policies and test the search.
// WHY: this is the "R" (retrieval) in RAG. Policies uploaded here are cut
// into chunks and searched whenever the Ask tab's AI needs company rules.
// The "Test search" box shows exactly which passages the AI would receive,
// which is the best way to learn (and debug) how RAG works.
// =====================================================================
import { type ChangeEvent, type FormEvent, useState } from "react";
import { useDeleteDocument, useDocuments, usePolicySearch, useUploadDocument } from "../api/hooks";
import { EmptyState, ErrorState, Loading } from "../components/States";

const ACCEPT = ".pdf,.docx,.txt,.md";

export function PoliciesPage() {
  const docs = useDocuments();
  const upload = useUploadDocument();
  const remove = useDeleteDocument();
  const search = usePolicySearch();
  const [q, setQ] = useState("");

  // WHY: upload as soon as a file is chosen, then clear the picker.
  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) upload.mutate(file);
    e.target.value = "";
  };

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    if (q.trim().length >= 2) search.mutate(q.trim());
  };

  return (
    <div className="stack">
      <div>
        <h1>Company policies</h1>
        <p className="muted">
          Upload your company's policies (PDF, Word, .txt or .md, up to 10 MB). The AI in the{" "}
          <strong>Ask</strong> tab of every study searches them when a question involves company
          rules. People answering interviews never see them.
        </p>
      </div>

      <div className="card stack">
        <label className="label" htmlFor="policyFile">
          Upload a policy
        </label>
        <input id="policyFile" type="file" accept={ACCEPT} onChange={onFile} />
        {upload.isPending && <p className="muted">Reading and indexing the file…</p>}
        {upload.error && (
          <div className="alert" role="alert">
            {upload.error.message}
          </div>
        )}
        <p className="muted small">
          Try it with <code>docs/sample-policies/ai-platform-usage-policy.md</code> from the
          project.
        </p>
      </div>

      <div className="card stack">
        <h2>Your documents</h2>
        {docs.isPending ? (
          <Loading />
        ) : docs.error ? (
          <ErrorState error={docs.error} onRetry={() => void docs.refetch()} />
        ) : docs.data.length === 0 ? (
          <EmptyState title="No policies yet">Upload a file above to get started.</EmptyState>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Title</th>
                <th>Chunks</th>
                <th>Search</th>
                <th>Added</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {docs.data.map((d) => (
                <tr key={d.id}>
                  <td title={d.filename}>{d.title}</td>
                  <td>{d.chunkCount}</td>
                  <td>{d.embedded ? "by meaning" : "by keyword"}</td>
                  <td>{new Date(d.createdAt).toLocaleDateString()}</td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={remove.isPending}
                      onClick={() => remove.mutate(d.id)}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <form className="card stack" onSubmit={onSearch}>
        <h2>Test search</h2>
        <p className="muted small">
          Type a question to see which passages the AI would be given (this is the retrieval step of
          RAG).
        </p>
        <div className="row">
          <input
            aria-label="Search question"
            value={q}
            placeholder="e.g. Can a client get their money back?"
            onChange={(e) => setQ(e.target.value)}
          />
          <button className="btn btn-primary" disabled={search.isPending}>
            {search.isPending ? "Searching…" : "Search"}
          </button>
        </div>
        {search.error && (
          <div className="alert" role="alert">
            {search.error.message}
          </div>
        )}
        {search.data && (
          <div className="stack">
            <p className="muted small">
              Mode:{" "}
              <strong>{search.data.mode === "meaning" ? "search by meaning" : "keyword"}</strong> ·{" "}
              {search.data.hits.length} passage(s)
            </p>
            {search.data.hits.length === 0 && <p className="muted">Nothing matched.</p>}
            {search.data.hits.map((h, i) => (
              <div key={i} className="card">
                <div className="muted small">
                  {h.documentTitle} · score {h.score}
                </div>
                <p style={{ whiteSpace: "pre-wrap" }}>{h.content}</p>
              </div>
            ))}
          </div>
        )}
      </form>
    </div>
  );
}
