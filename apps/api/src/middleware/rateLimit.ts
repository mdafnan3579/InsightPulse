// =====================================================================
// middleware/rateLimit.ts — limit how often one IP can call a route.
// WHY: without limits, a bot could try thousands of passwords on /login,
// or spam the public interview route and run up a huge AI bill.
// With Redis the counters are shared by every API server; without Redis
// each process keeps its own counters in memory.
// =====================================================================
import { rateLimit } from "express-rate-limit";
import { RedisStore, type RedisReply } from "rate-limit-redis";

type LimiterOptions = {
  name: string; // used as the Redis key prefix
  windowMs: number; // length of the time window
  limit: number; // max requests per IP per window
  sendCommand?: (...args: string[]) => Promise<unknown>;
  disabled?: boolean; // tests turn limits off
};

// WHY: one factory so every limiter has the same JSON error shape.
export function createLimiter(opts: LimiterOptions) {
  return rateLimit({
    windowMs: opts.windowMs,
    limit: opts.limit,
    standardHeaders: "draft-8", // tells clients how many requests are left
    legacyHeaders: false,
    skip: () => opts.disabled === true,
    store: opts.sendCommand
      ? new RedisStore({
          prefix: `rl:${opts.name}:`,
          sendCommand: (...args: string[]) => opts.sendCommand!(...args) as Promise<RedisReply>,
        })
      : undefined,
    handler: (_req, res) => {
      res
        .status(429)
        .json({ code: "rate_limited", message: "Too many requests, please slow down" });
    },
  });
}
