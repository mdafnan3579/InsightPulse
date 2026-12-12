// =====================================================================
// components/RequireAuth.tsx — guard for researcher-only pages.
// WHY: if nobody is logged in, send them to /login instead of showing a
// page full of 401 errors. The backend still checks every request; this is
// only for a nicer experience.
// =====================================================================
import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
import { useMe } from "../api/hooks";
import { ErrorState, Loading } from "./States";

// WHY: render children only for logged-in users.
export function RequireAuth({ children }: { children: ReactNode }) {
  const me = useMe();
  const location = useLocation();
  if (me.isPending) return <Loading />;
  if (me.isError) return <ErrorState error={me.error} onRetry={() => void me.refetch()} />;
  if (!me.data) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <>{children}</>;
}
