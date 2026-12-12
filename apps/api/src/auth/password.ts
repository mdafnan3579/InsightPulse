// =====================================================================
// auth/password.ts — password hashing.
// WHY: we NEVER store real passwords. bcrypt turns a password into a slow,
// salted hash. If the database leaks, attackers still can't read passwords,
// and the slowness makes guessing millions of passwords impractical.
// =====================================================================
import bcrypt from "bcryptjs";

const COST = 10; // 2^10 rounds: slow for attackers, still fast enough for login

// WHY: called on signup, turns "hunter22" into "$2b$10$...".
export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, COST);
}

// WHY: called on login, checks a typed password against the stored hash.
export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}
