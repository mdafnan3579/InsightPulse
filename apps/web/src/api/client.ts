// =====================================================================
// api/client.ts — the ONE function every screen uses to call the backend.
// WHY: fetch() needs the same boilerplate on every call (JSON headers,
// sending cookies, turning error responses into exceptions). Doing it once
// here keeps every screen short and handles errors the same way everywhere.
// =====================================================================
import type { ApiError } from "@insightpulse/shared";

// WHY: a real Error subclass that keeps the API's status and code, so
// screens can react differently to 401 (go to login) or 409 (email taken).
export class ApiRequestError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}

type Options = { method?: string; body?: unknown; signal?: AbortSignal };

// WHY: call the API and return parsed JSON (typed as T), or throw ApiRequestError.
export async function api<T>(path: string, options: Options = {}): Promise<T> {
  const res = await fetch(path, {
    method: options.method ?? (options.body === undefined ? "GET" : "POST"),
    headers: options.body === undefined ? undefined : { "Content-Type": "application/json" },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    credentials: "same-origin", // send the login cookie
    signal: options.signal,
  });
  if (res.status === 204) return undefined as T;
  if (!res.ok) throw await toApiError(res);
  return (await res.json()) as T;
}

// WHY: read the { code, message } error body; fall back gracefully if the
// server (or a proxy) sent something else, like an HTML error page.
export async function toApiError(res: Response): Promise<ApiRequestError> {
  try {
    const body = (await res.json()) as Partial<ApiError>;
    return new ApiRequestError(
      res.status,
      body.code ?? "http_error",
      body.message ?? res.statusText,
    );
  } catch {
    return new ApiRequestError(res.status, "http_error", res.statusText || "Request failed");
  }
}

// WHY: build "?from=...&to=..." while skipping empty values.
export function query(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") sp.set(key, String(value));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}
