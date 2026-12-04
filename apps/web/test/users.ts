/**
 * Test accounts. seedUser() writes a user row directly (no argon2, so it's
 * fast); its password hash is not usable for signing in. Use lib/users
 * createUser() where a real password is needed.
 */
import { now, run } from "@/lib/db";

export function seedUser(id: number, o: { email?: string; verified?: boolean; admin?: boolean } = {}): number {
  run(
    "INSERT OR IGNORE INTO users (id, email, pass_hash, role, email_verified_at, created_at) VALUES (?, ?, 'x', ?, ?, ?)",
    id,
    o.email ?? `user${id}@test.local`,
    o.admin || id === 1 ? "admin" : "user",
    o.verified === false ? null : now(),
    now(),
  );
  return id;
}
