// =====================================================================
// components/Layout.tsx — the frame around researcher pages (top bar).
// WHY: every logged-in page shares the same header with the logo and the
// "Log out" button; <Outlet/> is where the current page is drawn.
// =====================================================================
import { Link, Outlet, useNavigate } from "react-router";
import { useLogout, useMe } from "../api/hooks";

// WHY: header + page content.
export function Layout() {
  const me = useMe();
  const logout = useLogout();
  const navigate = useNavigate();
  return (
    <div className="app">
      <header className="topbar">
        <Link to="/" className="brand">
          <img src="/favicon.svg" alt="" width={24} height={24} />
          InsightPulse
        </Link>
        {me.data && (
          <div className="topbar-right">
            <Link to="/">Studies</Link>
            <Link to="/policies">Policies</Link>
            <span className="muted">{me.data.email}</span>
            <button
              className="btn btn-ghost"
              onClick={() => logout.mutate(undefined, { onSuccess: () => navigate("/login") })}
            >
              Log out
            </button>
          </div>
        )}
      </header>
      <main className="container">
        <Outlet />
      </main>
    </div>
  );
}
