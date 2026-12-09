/**
 * True when the database refused a write because the value must be unique
 * and already exists (PostgreSQL error 23505). The query layer wraps the
 * driver's error, so the code is looked for on the error and on its causes.
 */
export function isUniqueViolation(err: unknown): boolean {
  let current: unknown = err;
  for (let depth = 0; current && depth < 5; depth++) {
    if ((current as { code?: unknown }).code === "23505") return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}
