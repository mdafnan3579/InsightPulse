// =====================================================================
// app.ts — builds the Express app (but does not start listening).
// WHY separate from server.ts: tests can call createApp() with fake
// dependencies and send requests to it with Supertest, without opening a
// real network port or connecting to real services.
// =====================================================================
import express, { type Express } from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import { sql } from "drizzle-orm";
import type { AppDeps } from "./deps.js";
import { errorHandler, notFoundHandler } from "./errors.js";
import { createLimiter } from "./middleware/rateLimit.js";
import { authRouter } from "./routes/auth.js";
import { documentsRouter } from "./routes/documents.js";
import { feedbackRouter } from "./routes/feedback.js";
import { publicRouter } from "./routes/public.js";
import { studiesRouter } from "./routes/studies.js";

// WHY: wire middleware and routes together in the right order.
export function createApp(deps: AppDeps): Express {
  const app = express();
  const limitsOff = deps.config.NODE_ENV === "test";

  // Behind a load balancer (AWS) the real client IP is in X-Forwarded-For;
  // this makes rate limiting count the real IP, not the load balancer's.
  app.set("trust proxy", 1);
  app.disable("x-powered-by"); // don't advertise which framework we use

  // CORS: only needed if the web app is served from a different origin.
  if (deps.config.WEB_ORIGIN) app.use(cors({ origin: deps.config.WEB_ORIGIN, credentials: true }));
  app.use(express.json({ limit: "100kb" })); // parse JSON bodies, reject huge ones
  app.use(cookieParser()); // read the login cookie

  // WHY: Docker/AWS ping this to know the app is alive and can reach the DB.
  app.get("/health", async (_req, res) => {
    await deps.db.execute(sql`select 1`);
    res.json({ status: "ok" });
  });

  // Rate limits: strict on login (password guessing), looser on the
  // public interview routes (real experts send many messages).
  const authLimiter = createLimiter({
    name: "auth",
    windowMs: 15 * 60_000,
    limit: 20,
    sendCommand: deps.rateLimitRedis,
    disabled: limitsOff,
  });
  const publicLimiter = createLimiter({
    name: "public",
    windowMs: 60_000,
    limit: 30,
    sendCommand: deps.rateLimitRedis,
    disabled: limitsOff,
  });

  app.use("/api/auth", authLimiter, authRouter(deps));
  app.use("/api/public", publicLimiter, publicRouter(deps));
  app.use("/api/studies", studiesRouter(deps));
  app.use("/api/feedback", feedbackRouter(deps));
  app.use("/api/documents", documentsRouter(deps)); // company policies (RAG)

  app.use(notFoundHandler); // anything else → 404 JSON
  app.use(errorHandler); // must be last: turns thrown errors into JSON
  return app;
}
