// =====================================================================
// auth/middleware.ts — protect routes that need a logged-in user.
// =====================================================================
import type { RequestHandler } from "express";
import { unauthorized } from "../errors.js";
import { AUTH_COOKIE, type AuthUser, verifyToken } from "./jwt.js";

// WHY: put this in front of a route and it only runs for logged-in users;
// everyone else gets 401. It also stores the user on res.locals for the route.
export function requireAuth(jwtSecret: string): RequestHandler {
  return (req, res, next) => {
    const user = verifyToken(req.cookies?.[AUTH_COOKIE] as string | undefined, jwtSecret);
    if (!user) return next(unauthorized());
    res.locals.user = user;
    next();
  };
}

// WHY: a typed way for routes to read the user that requireAuth stored.
export function currentUser(res: { locals: Record<string, unknown> }): AuthUser {
  const user = res.locals.user as AuthUser | undefined;
  if (!user) throw unauthorized();
  return user;
}
