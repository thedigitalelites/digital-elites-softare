import bcrypt from "bcryptjs";

const COST = 12;
export const PASSWORD_MIN = 10;
// bcrypt only reads the first 72 bytes; refuse longer input instead of silently truncating it.
export const PASSWORD_MAX_BYTES = 72;

export function passwordProblem(password: string): string | null {
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (Buffer.byteLength(password, "utf8") > PASSWORD_MAX_BYTES) return "Use 72 characters or fewer.";
  return null;
}

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, COST);
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

let dummy: Promise<string> | null = null;

/**
 * A hash of an unguessable value, made once per process. Comparing against it
 * when the account does not exist keeps login timing the same for known and
 * unknown emails.
 */
export function dummyHash(): Promise<string> {
  dummy ??= bcrypt.hash(crypto.randomUUID(), COST);
  return dummy;
}
