// =====================================================================
// errors.ts — one error type and one error handler for the whole API.
// WHY: the spec says every error is { code, message }. Instead of each route
// building its own error JSON, routes just `throw new AppError(...)` and the
// handler below turns it into the right HTTP response.
// =====================================================================
import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import { logger } from "./logger.js";

// WHY: carries an HTTP status (404, 409...) and a short machine-readable code
// ("not_found", "email_taken") that the frontend can switch on.
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}

// WHY: shortcuts so routes read nicely: `throw notFound("Study not found")`.
export const badRequest = (message: string, code = "bad_request") =>
  new AppError(400, code, message);
export const unauthorized = (message = "Please log in") =>
  new AppError(401, "unauthorized", message);
export const notFound = (message = "Not found") => new AppError(404, "not_found", message);
export const conflict = (code: string, message: string) => new AppError(409, code, message);

// WHY: any URL that matches no route gets a proper JSON 404 instead of HTML.
export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(notFound("Route not found"));
};

// WHY: Express calls this for every thrown error. Known errors keep their
// status; zod validation errors become 400; anything unexpected becomes a
// 500 WITHOUT leaking internal details to the browser (they go to the log).
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof AppError) {
    res.status(err.status).json({ code: err.code, message: err.message });
    return;
  }
  if (err instanceof ZodError) {
    const message = err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
    res.status(400).json({ code: "validation_error", message });
    return;
  }
  // express.json() throws this when the body is not valid JSON
  if (
    typeof err === "object" &&
    err !== null &&
    "type" in err &&
    err.type === "entity.parse.failed"
  ) {
    res.status(400).json({ code: "invalid_json", message: "Request body is not valid JSON" });
    return;
  }
  logger.error("unhandled error", {
    path: req.path,
    err: err instanceof Error ? err.stack : String(err),
  });
  if (res.headersSent) {
    res.end();
    return;
  }
  res.status(500).json({ code: "internal_error", message: "Something went wrong" });
};
