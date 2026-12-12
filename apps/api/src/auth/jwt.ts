// =====================================================================
// auth/jwt.ts — login tokens.
// WHY: HTTP is stateless; every request must prove who sent it. After login
// we give the browser a JWT (a signed note saying "this is user X") inside an
// httpOnly cookie. httpOnly means page JavaScript can't read it, which
// protects it from XSS attacks. The signature (JWT_SECRET) means nobody can
// forge or edit the note.
// =====================================================================
import jwt from "jsonwebtoken";
import { z } from "zod";

export const AUTH_COOKIE = "ip_session";
const TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

const payloadSchema = z.object({ sub: z.uuid(), email: z.string() });
export type AuthUser = { id: string; email: string };

// WHY: create the signed token right after signup/login.
export function signToken(user: AuthUser, secret: string): string {
  return jwt.sign({ sub: user.id, email: user.email }, secret, {
    expiresIn: TOKEN_TTL_SECONDS,
    algorithm: "HS256",
  });
}

// WHY: check a token from a cookie. Returns null if it is missing, expired,
// or forged, so callers simply treat the request as "not logged in".
export function verifyToken(token: string | undefined, secret: string): AuthUser | null {
  if (!token) return null;
  try {
    const decoded = payloadSchema.parse(jwt.verify(token, secret, { algorithms: ["HS256"] }));
    return { id: decoded.sub, email: decoded.email };
  } catch {
    return null;
  }
}

// WHY: the same cookie settings on login and logout, so logout really clears it.
export function cookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    secure, // only sent over HTTPS in production
    sameSite: "lax" as const, // blocks most cross-site request forgery
    path: "/",
    maxAge: TOKEN_TTL_SECONDS * 1000,
  };
}
