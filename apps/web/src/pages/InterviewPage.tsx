// =====================================================================
// pages/InterviewPage.tsx — the expert's chat (public, no login).
// Flow: open link → start (or resume) interview → type an answer → the
// interviewer's reply streams in word by word → when the AI writes <<DONE>>
// the chat closes with a thank-you message.
// =====================================================================
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useParams } from "react-router";
import type { Message, StartInterviewResponse } from "@insightpulse/shared";
import { api, ApiRequestError, toApiError } from "../api/client";
import { readTextStream } from "../lib/stream";
import { ErrorState, Loading } from "../components/States";

type ResumeResponse = StartInterviewResponse & { status: "in_progress" | "completed" };

// WHY: remember the interview id per link, so a page refresh resumes the
// same interview instead of starting a new one.
const storageKey = (shareToken: string) => `insightpulse-interview-${shareToken}`;

// WHY: React (in development) runs effects twice on purpose to catch bugs.
// Sharing one in-flight promise per link stops that from creating TWO
// interviews for the same expert.
const inFlight = new Map<string, Promise<ResumeResponse>>();
function startOrResume(shareToken: string): Promise<ResumeResponse> {
  let p = inFlight.get(shareToken);
  if (!p) {
    p = startOrResumeOnce(shareToken).finally(() => inFlight.delete(shareToken));
    inFlight.set(shareToken, p);
  }
  return p;
}

// WHY: resume an existing interview if we have its id, otherwise start one.
async function startOrResumeOnce(shareToken: string): Promise<ResumeResponse> {
  const saved = localStorage.getItem(storageKey(shareToken));
  if (saved) {
    try {
      return await api<ResumeResponse>(`/api/public/interviews/${saved}`);
    } catch {
      localStorage.removeItem(storageKey(shareToken)); // stale id: start fresh
    }
  }
  const started = await api<StartInterviewResponse>("/api/public/interviews", {
    body: { shareToken },
  });
  localStorage.setItem(storageKey(shareToken), started.interviewId);
  return { ...started, status: "in_progress" };
}

const localMessage = (role: Message["role"], content: string): Message => ({
  id: `local-${Math.random().toString(36).slice(2)}`,
  role,
  content,
  createdAt: new Date().toISOString(),
});

export function InterviewPage() {
  const { shareToken = "" } = useParams();
  const [interview, setInterview] = useState<ResumeResponse | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const bottomRef = useRef<HTMLDivElement>(null);

  // WHY: the link is shared with MANY people. Each browser remembers its
  // own interview, so after finishing, a second person on the same computer
  // (or you, while testing) needs a way to start a fresh response.
  const startNewResponse = () => {
    localStorage.removeItem(storageKey(shareToken));
    setInterview(null);
    setMessages([]);
    setDone(false);
    setSendError(null);
    setReloadKey((k) => k + 1); // re-runs the effect below
  };

  // WHY: load (or start) the interview when the page opens (and again
  // after "Start a new response").
  useEffect(() => {
    let cancelled = false;
    startOrResume(shareToken)
      .then((data) => {
        if (cancelled) return;
        setInterview(data);
        setMessages(data.messages);
        setDone(data.status === "completed");
      })
      .catch((err: unknown) => !cancelled && setLoadError(err));
    return () => {
      cancelled = true;
    };
  }, [shareToken, reloadKey]);

  // WHY: keep the newest message in view while text streams in.
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  // WHY: send the answer and stream the reply into a new bubble.
  const send = async (e: FormEvent) => {
    e.preventDefault();
    const content = draft.trim();
    if (!interview || !content || sending || done) return;
    setSending(true);
    setSendError(null);
    setDraft("");
    const userMsg = localMessage("user", content);
    const replyMsg = localMessage("assistant", "");
    setMessages((prev) => [...prev, userMsg, replyMsg]);

    // WHY: on failure the server deleted the answer, so we remove both
    // bubbles and put the text back in the box for an easy retry.
    const rollback = (message: string) => {
      setMessages((prev) => prev.filter((m) => m.id !== userMsg.id && m.id !== replyMsg.id));
      setDraft(content);
      setSendError(message);
    };

    try {
      const res = await fetch(`/api/public/interviews/${interview.interviewId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      if (!res.ok) throw await toApiError(res);
      const final = await readTextStream(res, (state) =>
        setMessages((prev) =>
          prev.map((m) => (m.id === replyMsg.id ? { ...m, content: state.visible } : m)),
        ),
      );
      if (final.error) rollback("The reply was interrupted. Please send your answer again.");
      else if (final.done) setDone(true);
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === "interview_completed") setDone(true);
      rollback(err instanceof Error ? err.message : "Could not send. Please try again.");
    } finally {
      setSending(false);
    }
  };

  if (loadError) {
    const msg =
      loadError instanceof ApiRequestError && loadError.code === "study_not_active"
        ? new Error("This study is not accepting interviews right now.")
        : loadError;
    return (
      <div className="interview-page">
        <ErrorState error={msg} />
      </div>
    );
  }
  if (!interview) {
    return (
      <div className="interview-page">
        <Loading label="Preparing your interview…" />
      </div>
    );
  }

  return (
    <div className="interview-page">
      <header className="interview-header">
        <img src="/favicon.svg" alt="" width={28} height={28} />
        <div>
          <div className="muted small">InsightPulse</div>
          <strong>
            {interview.companyName
              ? `${interview.companyName}: short interview`
              : "Short interview"}
          </strong>
        </div>
      </header>

      <div className="chat" aria-live="polite">
        {messages.map((m) => (
          <div key={m.id} className={`bubble bubble-${m.role}`}>
            {m.content || <span className="typing" aria-label="Interviewer is typing" />}
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      {done ? (
        <div className="done-banner">
          <p>Thank you! Your interview is complete. You can close this page.</p>
          <button type="button" className="btn btn-secondary" onClick={startNewResponse}>
            Start a new response
          </button>
        </div>
      ) : (
        <form className="composer" onSubmit={(e) => void send(e)}>
          {sendError && (
            <div className="alert" role="alert">
              {sendError}
            </div>
          )}
          <textarea
            rows={3}
            value={draft}
            maxLength={4000}
            placeholder="Type your answer…"
            aria-label="Your answer"
            disabled={sending}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) void send(e);
            }}
          />
          <div className="row row-end">
            <span className="muted small">Enter to send · Shift+Enter for a new line</span>
            <button className="btn btn-primary" disabled={sending || draft.trim() === ""}>
              {sending ? "Sending…" : "Send"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
