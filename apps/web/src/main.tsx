// =====================================================================
// main.tsx — the starting point of the frontend.
// WHY: it creates the React root and wraps the app in the "providers" every
// page needs: the router (URLs) and TanStack Query (server data cache).
// =====================================================================
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiRequestError } from "./api/client";
import { App } from "./App";
import "./styles.css";

// WHY these defaults: data stays "fresh" for 30s (no refetch storms), and
// we don't retry 4xx errors (asking again won't fix "not found").
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: (count, err) => !(err instanceof ApiRequestError && err.status < 500) && count < 2,
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
