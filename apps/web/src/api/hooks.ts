// =====================================================================
// api/hooks.ts — React hooks for every API call, using TanStack Query.
// WHY TanStack Query: it caches server data, shows loading/error states,
// avoids fetching the same thing twice, and refreshes data after changes
// ("invalidate"). Without it, every screen would need its own useEffect +
// useState + error handling for each request.
// =====================================================================
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AskInput,
  AskResponse,
  CreateStudyInput,
  Credentials,
  FeedbackInput,
  InterviewDetail,
  InterviewSummary,
  Page,
  PolicyDocument,
  PolicySearchResponse,
  Report,
  Study,
  StudyDetail,
  UpdateStudyInput,
  User,
  VendorSummary,
  WeeklySignal,
} from "@insightpulse/shared";
import { api, ApiRequestError, query, toApiError } from "./client";

// Query keys: names for cached data. Invalidating a key refetches it.
export const keys = {
  me: ["me"] as const,
  studies: ["studies"] as const,
  study: (id: string) => ["study", id] as const,
  vendors: (id: string, from?: string) => ["study", id, "vendors", from] as const,
  weekly: (id: string, from?: string) => ["study", id, "weekly", from] as const,
  interviews: (id: string) => ["study", id, "interviews"] as const,
  interview: (id: string, interviewId: string) => ["study", id, "interview", interviewId] as const,
  reports: (id: string) => ["study", id, "reports"] as const,
  documents: ["documents"] as const,
};

// ---------------------------------------------------------------- auth

// WHY: "who is logged in?" — null means nobody (401 is not an error here).
export function useMe() {
  return useQuery({
    queryKey: keys.me,
    queryFn: async () => {
      try {
        return await api<User>("/api/auth/me");
      } catch (err) {
        if (err instanceof ApiRequestError && err.status === 401) return null;
        throw err;
      }
    },
    staleTime: 5 * 60_000,
  });
}

// WHY: log in or sign up, then store the user so the app re-renders logged in.
export function useAuthAction(kind: "login" | "signup") {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Credentials) => api<User>(`/api/auth/${kind}`, { body }),
    onSuccess: (user) => qc.setQueryData(keys.me, user),
  });
}

// WHY: log out and forget ALL cached data (it belonged to that user).
export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>("/api/auth/logout", { method: "POST" }),
    onSuccess: () => {
      qc.clear();
      qc.setQueryData(keys.me, null);
    },
  });
}

// ------------------------------------------------------------- studies

// WHY: the studies list with "Load more" (each page carries the next cursor).
export function useStudies() {
  return useInfiniteQuery({
    queryKey: keys.studies,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api<Page<Study>>(`/api/studies${query({ limit: 20, cursor: pageParam })}`),
    getNextPageParam: (last) => last.nextCursor,
  });
}

// WHY: create a study, then refresh the list so it appears.
export function useCreateStudy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateStudyInput) => api<StudyDetail>("/api/studies", { body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.studies }),
  });
}

// WHY: one study with its questions.
export function useStudy(id: string) {
  return useQuery({
    queryKey: keys.study(id),
    queryFn: () => api<StudyDetail>(`/api/studies/${id}`),
  });
}

// WHY: change topic/status, then refresh the study and the list.
export function useUpdateStudy(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateStudyInput) =>
      api<Study>(`/api/studies/${id}`, { method: "PATCH", body }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.study(id) });
      void qc.invalidateQueries({ queryKey: keys.studies });
    },
  });
}

// ----------------------------------------------------------- dashboard

// WHY: rows for the vendor table, filtered by the chosen date range.
export function useVendors(id: string, from?: string) {
  return useQuery({
    queryKey: keys.vendors(id, from),
    queryFn: () => api<VendorSummary[]>(`/api/studies/${id}/vendors${query({ from })}`),
  });
}

// WHY: weekly averages for the sentiment chart.
export function useWeekly(id: string, from?: string) {
  return useQuery({
    queryKey: keys.weekly(id, from),
    queryFn: () => api<WeeklySignal[]>(`/api/studies/${id}/signals/weekly${query({ from })}`),
  });
}

// WHY: transcripts list with "Load more".
export function useInterviews(id: string) {
  return useInfiniteQuery({
    queryKey: keys.interviews(id),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api<Page<InterviewSummary>>(
        `/api/studies/${id}/interviews${query({ limit: 10, cursor: pageParam })}`,
      ),
    getNextPageParam: (last) => last.nextCursor,
  });
}

// WHY: one full transcript; only fetched when the user opens it (enabled).
export function useInterview(id: string, interviewId: string | null) {
  return useQuery({
    queryKey: keys.interview(id, interviewId ?? ""),
    queryFn: () => api<InterviewDetail>(`/api/studies/${id}/interviews/${interviewId}`),
    enabled: interviewId !== null,
  });
}

// WHY: weekly briefs for the Reports tab.
export function useReports(id: string) {
  return useQuery({
    queryKey: keys.reports(id),
    queryFn: () => api<Report[]>(`/api/studies/${id}/reports`),
  });
}

// ------------------------------------------------------ ask & feedback

// WHY: send a question to the Research agent.
export function useAsk(id: string) {
  return useMutation({
    mutationFn: (body: AskInput) => api<AskResponse>(`/api/studies/${id}/ask`, { body }),
  });
}

// WHY: thumbs up / down on an answer.
export function useFeedback() {
  return useMutation({
    mutationFn: (body: FeedbackInput) => api<{ ok: true }>("/api/feedback", { body }),
  });
}

// ------------------------------------------------------ policies (RAG)

// WHY: the list on the Policies page.
export function useDocuments() {
  return useQuery({
    queryKey: keys.documents,
    queryFn: () => api<PolicyDocument[]>("/api/documents"),
  });
}

// WHY: upload one file. The file's bytes are the request body (not JSON),
// so this uses fetch directly instead of the api() helper.
export function useUploadDocument() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (file: File) => {
      const res = await fetch(`/api/documents${query({ filename: file.name })}`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: file,
        credentials: "same-origin",
      });
      if (!res.ok) throw await toApiError(res);
      return (await res.json()) as PolicyDocument;
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.documents }),
  });
}

// WHY: remove a document (and its chunks).
export function useDeleteDocument() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>(`/api/documents/${id}`, { method: "DELETE" }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.documents }),
  });
}

// WHY: "Test search": see exactly which passages RAG would give the AI.
export function usePolicySearch() {
  return useMutation({
    mutationFn: (q: string) =>
      api<PolicySearchResponse>("/api/documents/search", { body: { query: q } }),
  });
}
