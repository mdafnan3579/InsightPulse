// =====================================================================
// logger.ts — tiny structured logger.
// WHY: console.log("something happened") is hard to search in production.
// Writing one JSON object per line ({"level":"info","msg":"...","userId":...})
// lets log tools (CloudWatch, etc.) filter and count by any field.
// =====================================================================

type Level = "debug" | "info" | "warn" | "error";
type Fields = Record<string, unknown>;

// WHY: one place that formats and prints a log line, so every log looks the same.
function write(level: Level, msg: string, fields: Fields = {}): void {
  if (process.env.NODE_ENV === "test" && level !== "error") return; // keep test output clean
  const line = JSON.stringify({ time: new Date().toISOString(), level, msg, ...fields });
  if (level === "error" || level === "warn") console.error(line);
  else console.log(line);
}

export const logger = {
  // WHY: very detailed messages, useful only while debugging.
  debug: (msg: string, fields?: Fields) => write("debug", msg, fields),
  // WHY: normal events (server started, job done).
  info: (msg: string, fields?: Fields) => write("info", msg, fields),
  // WHY: something odd but the app keeps working (AI dropped a fake quote).
  warn: (msg: string, fields?: Fields) => write("warn", msg, fields),
  // WHY: something failed and someone should look at it.
  error: (msg: string, fields?: Fields) => write("error", msg, fields),
};
