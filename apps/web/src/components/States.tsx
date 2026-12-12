// =====================================================================
// components/States.tsx — loading, empty and error displays.
// WHY: every screen that loads data has these three extra states. Using the
// same small components everywhere makes the app feel consistent and saves
// writing the same markup over and over.
// =====================================================================
import type { ReactNode } from "react";

// WHY: shown while data is on its way.
export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="state" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      {label}
    </div>
  );
}

// WHY: shown when a list is empty, with a hint about what to do next.
export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="state state-empty">
      <strong>{title}</strong>
      {children && <div className="muted">{children}</div>}
    </div>
  );
}

// WHY: shown when a request failed, with an optional "Try again" button.
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof Error ? error.message : "Something went wrong";
  return (
    <div className="state state-error" role="alert">
      <strong>Couldn't load this</strong>
      <span>{message}</span>
      {onRetry && (
        <button className="btn btn-secondary" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}
