/**
 * Incoming webhooks: the secret address each source posts to. Imports nothing
 * from Next.js.
 */
import { createHash, randomBytes } from "node:crypto";
import { decrypt, encrypt } from "../secret";

const TOKEN_PURPOSE = "webhook-source-token";
const SECRET_PURPOSE = "webhook-source-secret";

/** The token in a source's address. Long and random: knowing the address is what lets a sender in. */
export function newSourceToken(): { token: string; hash: string; sealed: string } {
  const token = `whk_${randomBytes(24).toString("base64url")}`;
  return { token, hash: hashSourceToken(token), sealed: encrypt(token, TOKEN_PURPOSE) };
}

export const hashSourceToken = (token: string): string => createHash("sha256").update(token).digest("hex");
export const openSourceToken = (sealed: string): string | null => decrypt(sealed, TOKEN_PURPOSE);
export const sealSourceSecret = (secret: string): string => encrypt(secret, SECRET_PURPOSE);
export const openSourceSecret = (sealed: string): string | null => decrypt(sealed, SECRET_PURPOSE);

export const SOURCE_TOKEN_SHAPE = /^whk_[A-Za-z0-9_-]{32}$/;

/** The largest body an incoming webhook may carry. */
export const MAX_INCOMING_BYTES = 256 * 1024;
/** Calls a source may make each minute before it is told to slow down. */
export const INCOMING_PER_MINUTE = 60;

/**
 * Reads the body of an incoming call into a flat-ish object. JSON objects are
 * taken as they are; form posts become an object of strings. Anything else is
 * refused, because steps would have nothing to read.
 */
export function parseIncoming(raw: string, contentType: string | null): Record<string, unknown> | null {
  const type = (contentType ?? "").toLowerCase();
  if (type.includes("application/x-www-form-urlencoded")) {
    const out: Record<string, unknown> = {};
    for (const [key, value] of new URLSearchParams(raw)) out[key] = value;
    return Object.keys(out).length > 0 ? out : null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    return null;
  } catch {
    return null;
  }
}

/** Shortens what is kept in the log: long strings are cut and deep nesting is flattened to text. */
export function trimForLog(payload: Record<string, unknown>, maxKeys = 40, maxLength = 500): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload).slice(0, maxKeys)) {
    const text = typeof value === "string" ? value : value === null || typeof value === "number" || typeof value === "boolean" ? value : JSON.stringify(value);
    out[key.slice(0, 80)] = typeof text === "string" && text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
  }
  return out;
}
