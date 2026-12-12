// =====================================================================
// App.tsx — which page shows for which URL (the "router").
// WHY: a single-page app has one HTML page; the router swaps components when
// the URL changes, so moving between pages is instant and needs no reload.
// =====================================================================
import { Route, Routes } from "react-router";
import { Layout } from "./components/Layout";
import { RequireAuth } from "./components/RequireAuth";
import { InterviewPage } from "./pages/InterviewPage";
import { LoginPage } from "./pages/LoginPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { StudiesPage } from "./pages/StudiesPage";
import { PoliciesPage } from "./pages/PoliciesPage";
import { StudyPage } from "./pages/StudyPage";

// WHY: the URL map. /i/:shareToken is public; everything inside
// <RequireAuth> needs a logged-in researcher.
export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/i/:shareToken" element={<InterviewPage />} />
      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={<StudiesPage />} />
        <Route path="studies/:id" element={<StudyPage />} />
        <Route path="policies" element={<PoliciesPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
