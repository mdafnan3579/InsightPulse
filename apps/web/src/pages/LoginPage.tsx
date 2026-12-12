// =====================================================================
// pages/LoginPage.tsx — log in or create an account (one form, two modes).
// =====================================================================
import { useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router";
import { credentialsSchema } from "@insightpulse/shared";
import { useAuthAction, useMe } from "../api/hooks";
import { ApiRequestError } from "../api/client";

// WHY: turn API error codes into friendly sentences.
function friendly(err: unknown): string {
  if (err instanceof ApiRequestError) {
    if (err.code === "email_taken") return "That email already has an account. Try logging in.";
    if (err.code === "invalid_credentials") return "Email or password is wrong.";
    if (err.code === "rate_limited") return "Too many attempts. Please wait a few minutes.";
    return err.message;
  }
  return "Something went wrong. Please try again.";
}

// WHY: the page component: validates in the browser first (instant
// feedback), then calls the API (which validates again — never trust the browser).
export function LoginPage() {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const action = useAuthAction(mode);
  const me = useMe();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? "/";

  if (me.data) return <Navigate to={from} replace />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const parsed = credentialsSchema.safeParse({ email, password });
    if (!parsed.success) {
      setFormError(parsed.error.issues[0]?.message ?? "Check your input");
      return;
    }
    setFormError(null);
    action.mutate(parsed.data, { onSuccess: () => navigate(from, { replace: true }) });
  };

  const error = formError ?? (action.isError ? friendly(action.error) : null);
  return (
    <div className="auth-page">
      <form className="card auth-card" onSubmit={submit} noValidate>
        <div className="brand brand-lg">
          <img src="/favicon.svg" alt="" width={32} height={32} />
          InsightPulse
        </div>
        <h1>{mode === "login" ? "Log in" : "Create your account"}</h1>
        <label className="label" htmlFor="email">
          Email
        </label>
        <input
          id="email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <label className="label" htmlFor="password">
          Password
        </label>
        <input
          id="password"
          type="password"
          autoComplete={mode === "login" ? "current-password" : "new-password"}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {mode === "signup" && <p className="muted small">At least 8 characters.</p>}
        {error && (
          <div className="alert" role="alert">
            {error}
          </div>
        )}
        <button className="btn btn-primary btn-block" disabled={action.isPending}>
          {action.isPending ? "Please wait…" : mode === "login" ? "Log in" : "Sign up"}
        </button>
        <p className="muted small center">
          {mode === "login" ? "New here?" : "Already have an account?"}{" "}
          <button
            type="button"
            className="link"
            onClick={() => {
              setMode(mode === "login" ? "signup" : "login");
              setFormError(null);
              action.reset();
            }}
          >
            {mode === "login" ? "Create an account" : "Log in"}
          </button>
        </p>
        <p className="muted small center">
          Demo: demo@insightpulse.dev / demo-password-123 (after npm run db:seed)
        </p>
      </form>
    </div>
  );
}
