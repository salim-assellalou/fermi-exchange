// Password hashing with scrypt from node:crypto. A password is never stored or logged: only
// its salt and the derived key are kept.
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

const KEY_BYTES = 32;
export const MIN_PASSWORD = 8;
export const MAX_PASSWORD = 200;

export interface PasswordHash {
  salt: string;
  hash: string;
}

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // Node's defaults: N = 16384, r = 8, p = 1, about 16 MB and tens of milliseconds a call.
    scrypt(password.normalize("NFKC"), salt, KEY_BYTES, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

export async function hashPassword(password: string): Promise<PasswordHash> {
  const salt = randomBytes(16);
  return { salt: salt.toString("hex"), hash: (await derive(password, salt)).toString("hex") };
}

export async function verifyPassword(password: string, stored: PasswordHash): Promise<boolean> {
  const key = await derive(password, Buffer.from(stored.salt, "hex"));
  const expected = Buffer.from(stored.hash, "hex");
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** Says what is wrong with a password, or null when it can be used. */
export function passwordProblem(password: unknown): string | null {
  if (typeof password !== "string") return "A password is needed.";
  if (password.length < MIN_PASSWORD)
    return `A password needs at least ${MIN_PASSWORD} characters.`;
  if (password.length > MAX_PASSWORD) return `A password has at most ${MAX_PASSWORD} characters.`;
  return null;
}

/** A username as stored: 3 to 20 letters, digits or underscores, compared without case. */
export function cleanUsername(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim();
  return /^[A-Za-z0-9_]{3,20}$/.test(name) ? name : null;
}
