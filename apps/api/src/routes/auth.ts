// =====================================================================
// routes/auth.ts — sign up, log in, log out, "who am I".
// =====================================================================
import { Router } from "express";
import { eq } from "drizzle-orm";
import { credentialsSchema } from "@insightpulse/shared";
import { hashPassword, verifyPassword } from "../auth/password.js";
import { AUTH_COOKIE, cookieOptions, signToken } from "../auth/jwt.js";
import { currentUser, requireAuth } from "../auth/middleware.js";
import { users } from "../db/schema.js";
import type { AppDeps } from "../deps.js";
import { AppError, conflict } from "../errors.js";
import { isUniqueViolation } from "../lib/pgErrors.js";

// WHY: a Router groups related URLs; app.ts mounts it at /api/auth.
export function authRouter({ db, config }: AppDeps): Router {
  const router = Router();
  const secure = config.NODE_ENV === "production";

  // WHY: create an account and log the user in straight away.
  router.post("/signup", async (req, res) => {
    const { email, password } = credentialsSchema.parse(req.body);
    const passwordHash = await hashPassword(password);
    let user: { id: string; email: string } | undefined;
    try {
      [user] = await db
        .insert(users)
        .values({ email, passwordHash })
        .returning({ id: users.id, email: users.email });
    } catch (err) {
      // Spec fix: a duplicate email hits the unique index (Postgres 23505).
      // Answer 409 "email_taken" instead of crashing with a 500.
      if (isUniqueViolation(err))
        throw conflict("email_taken", "An account with this email already exists");
      throw err;
    }
    if (!user) throw new Error("insert returned no row");
    res.cookie(AUTH_COOKIE, signToken(user, config.JWT_SECRET), cookieOptions(secure));
    res.status(201).json(user);
  });

  // WHY: check email + password and set the login cookie. The error message
  // is the same for "no such email" and "wrong password" so attackers can't
  // discover which emails have accounts.
  router.post("/login", async (req, res) => {
    const { email, password } = credentialsSchema.parse(req.body);
    const [row] = await db.select().from(users).where(eq(users.email, email));
    const ok = row ? await verifyPassword(password, row.passwordHash) : false;
    if (!row || !ok) throw new AppError(401, "invalid_credentials", "Email or password is wrong");
    const user = { id: row.id, email: row.email };
    res.cookie(AUTH_COOKIE, signToken(user, config.JWT_SECRET), cookieOptions(secure));
    res.json(user);
  });

  // WHY: delete the cookie so the browser is no longer logged in.
  router.post("/logout", (_req, res) => {
    const { maxAge: _ignored, ...opts } = cookieOptions(secure);
    res.clearCookie(AUTH_COOKIE, opts);
    res.status(204).end();
  });

  // WHY: the frontend calls this on page load to know if someone is logged in.
  router.get("/me", requireAuth(config.JWT_SECRET), (_req, res) => {
    res.json(currentUser(res));
  });

  return router;
}
