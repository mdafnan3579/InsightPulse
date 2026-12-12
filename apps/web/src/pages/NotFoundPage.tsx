// WHY: a friendly page for URLs that don't exist, instead of a blank screen.
import { Link } from "react-router";

export function NotFoundPage() {
  return (
    <div className="state state-empty">
      <strong>Page not found</strong>
      <Link to="/">Go to your studies</Link>
    </div>
  );
}
