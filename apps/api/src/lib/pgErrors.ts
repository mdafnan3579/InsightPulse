// =====================================================================
// lib/pgErrors.ts — recognise specific Postgres errors.
// WHY: Postgres reports problems with 5-character codes. "23505" means
// "unique value already exists" (e.g. a duplicate email). Drizzle wraps the
// original error, so the code may be on the error itself or on `.cause`.
// =====================================================================

// WHY: read the Postgres error code no matter how deeply it is wrapped.
export function pgErrorCode(err: unknown): string | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

// WHY: signup must answer 409 "email_taken" (not a 500 crash) on a duplicate email.
export function isUniqueViolation(err: unknown): boolean {
  return pgErrorCode(err) === "23505";
}
