// =====================================================================
// pages/StudyPage.tsx — one study: share link, status, and four tabs.
// WHY tabs: Dashboard, Transcripts, Ask and Reports are four different
// jobs. Tabs keep each one uncluttered while staying one click away.
// =====================================================================
import { type FormEvent, useState } from "react";
import { Link, useParams } from "react-router";
import type { StudyDetail, StudyStatus } from "@insightpulse/shared";
import { useStudy, useUpdateStudy, useVendors, useWeekly } from "../api/hooks";
import { AskBox } from "../components/AskBox";
import { ReportsTab } from "../components/ReportsTab";
import { SentimentChart } from "../components/SentimentChart";
import { ErrorState, Loading } from "../components/States";
import { StatusBadge } from "../components/StatusBadge";
import { Transcripts } from "../components/Transcripts";
import { VendorTable } from "../components/VendorTable";
import { daysAgo } from "../lib/weekly";

const TABS = ["Dashboard", "Transcripts", "Ask", "Reports"] as const;
type Tab = (typeof TABS)[number];

const RANGES: { label: string; days: number | null }[] = [
  { label: "Last 30 days", days: 30 },
  { label: "Last 90 days", days: 90 },
  { label: "Last year", days: 365 },
  { label: "All time", days: null },
];

// WHY: the share link box with a Copy button (the main thing a researcher
// needs after creating a study).
function ShareLink({ study }: { study: StudyDetail }) {
  const [copied, setCopied] = useState(false);
  const url = `${window.location.origin}/i/${study.shareToken}`;
  const copy = async () => {
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="share">
      <input readOnly value={url} aria-label="Interview link" onFocus={(e) => e.target.select()} />
      <button className="btn btn-secondary" onClick={() => void copy()}>
        {copied ? "Copied!" : "Copy link"}
      </button>
    </div>
  );
}

// WHY: buttons to move the study through draft → active → closed.
// WHY: the AI interviewer uses the company name and details to ask
// company-specific follow-ups. Studies created before these fields existed
// have them empty, so the researcher can fill them in or change them here.
function CompanyInfo({ study }: { study: StudyDetail }) {
  const update = useUpdateStudy(study.id);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(study.companyName);
  const [details, setDetails] = useState(study.companyDetails);

  const save = (e: FormEvent) => {
    e.preventDefault();
    update.mutate(
      { companyName: name, companyDetails: details },
      { onSuccess: () => setEditing(false) },
    );
  };

  if (!editing) {
    return (
      <p className="muted">
        {study.companyName ? (
          <>
            For <strong>{study.companyName}</strong>
            {study.companyDetails && <> · {study.companyDetails}</>}
          </>
        ) : (
          "No company set yet: the AI can ask more specific questions if you add one."
        )}{" "}
        <button type="button" className="btn btn-ghost" onClick={() => setEditing(true)}>
          {study.companyName ? "Edit company" : "Add company"}
        </button>
      </p>
    );
  }
  return (
    <form className="card stack" onSubmit={save}>
      <label className="label" htmlFor="editCompanyName">
        Company name
      </label>
      <input
        id="editCompanyName"
        value={name}
        placeholder="e.g. Coca-Cola"
        onChange={(e) => setName(e.target.value)}
      />
      <label className="label" htmlFor="editCompanyDetails">
        Company details (optional, never shown to people answering)
      </label>
      <textarea
        id="editCompanyDetails"
        rows={3}
        maxLength={1000}
        value={details}
        onChange={(e) => setDetails(e.target.value)}
      />
      {update.error && (
        <div className="alert" role="alert">
          {update.error.message.includes("companyName") || name.trim().length < 2
            ? "Enter the company name (2 to 120 characters)."
            : update.error.message}
        </div>
      )}
      <div className="row row-end">
        <button type="button" className="btn btn-ghost" onClick={() => setEditing(false)}>
          Cancel
        </button>
        <button className="btn btn-primary" disabled={update.isPending}>
          {update.isPending ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}

function StatusActions({ study }: { study: StudyDetail }) {
  const update = useUpdateStudy(study.id);
  const next: Record<StudyStatus, { to: StudyStatus; label: string } | null> = {
    draft: { to: "active", label: "Activate (start accepting interviews)" },
    active: { to: "closed", label: "Close study" },
    closed: { to: "active", label: "Reopen" },
  };
  const action = next[study.status];
  if (!action) return null;
  return (
    <button
      className={`btn ${study.status === "draft" ? "btn-primary" : "btn-secondary"}`}
      disabled={update.isPending}
      onClick={() => update.mutate({ status: action.to })}
    >
      {update.isPending ? "Saving…" : action.label}
    </button>
  );
}

// WHY: the Dashboard tab — date range, chart and vendor table.
function Dashboard({ studyId }: { studyId: string }) {
  const [days, setDays] = useState<number | null>(90);
  const from = daysAgo(days);
  const weekly = useWeekly(studyId, from);
  const vendors = useVendors(studyId, from);
  return (
    <div className="stack">
      <div className="row">
        <label className="label" htmlFor="range">
          Date range
        </label>
        <select
          id="range"
          value={days ?? "all"}
          onChange={(e) => setDays(e.target.value === "all" ? null : Number(e.target.value))}
        >
          {RANGES.map((r) => (
            <option key={r.label} value={r.days ?? "all"}>
              {r.label}
            </option>
          ))}
        </select>
      </div>
      <section className="card">
        <h2>Sentiment over time</h2>
        <p className="muted small">
          Average sentiment per vendor per week (−1 very negative, +1 very positive).
        </p>
        {weekly.isPending ? (
          <Loading />
        ) : weekly.isError ? (
          <ErrorState error={weekly.error} onRetry={() => void weekly.refetch()} />
        ) : (
          <SentimentChart rows={weekly.data} />
        )}
      </section>
      <section className="card">
        <h2>Vendors</h2>
        {vendors.isPending ? (
          <Loading />
        ) : vendors.isError ? (
          <ErrorState error={vendors.error} onRetry={() => void vendors.refetch()} />
        ) : (
          <VendorTable rows={vendors.data} />
        )}
      </section>
    </div>
  );
}

// WHY: the page itself.
export function StudyPage() {
  const { id = "" } = useParams();
  const study = useStudy(id);
  const [tab, setTab] = useState<Tab>("Dashboard");

  if (study.isPending) return <Loading />;
  if (study.isError) return <ErrorState error={study.error} onRetry={() => void study.refetch()} />;
  const s = study.data;

  return (
    <div className="stack">
      <Link to="/" className="muted small">
        ← All studies
      </Link>
      <div className="page-header">
        <div>
          <h1>{s.topic}</h1>
          <CompanyInfo key={s.id} study={s} />
          <StatusBadge status={s.status} />
        </div>
        <StatusActions study={s} />
      </div>

      {s.status === "active" ? (
        <ShareLink study={s} />
      ) : (
        <p className="muted">
          {s.status === "draft"
            ? "Activate the study to share the interview link."
            : "This study is closed; the link no longer accepts interviews."}
        </p>
      )}

      <details className="card">
        <summary>{s.questions.length} questions</summary>
        <ol>
          {s.questions.map((q) => (
            <li key={q.id}>
              {q.text}
              {/* WHY: show what customers actually read (AI-reworded) */}
              {q.customerText && q.customerText !== q.text && (
                <div className="muted small">Customers see: {q.customerText}</div>
              )}
            </li>
          ))}
        </ol>
        <p className="muted small">
          Customers see the questions reworded for them, naming the company. The AI rewrites them
          when the first person opens the link, and again after you change the company.
        </p>
      </details>

      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            className={`tab ${tab === t ? "active" : ""}`}
            onClick={() => setTab(t)}
          >
            {t}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {tab === "Dashboard" && <Dashboard studyId={s.id} />}
        {tab === "Transcripts" && <Transcripts studyId={s.id} />}
        {tab === "Ask" && <AskBox studyId={s.id} />}
        {tab === "Reports" && <ReportsTab studyId={s.id} />}
      </div>
    </div>
  );
}
