/**
 * Keys derived from APP_SECRET, and the encryption and signing built on them.
 * Used by the app and by the worker, so it imports nothing from Next.js.
 *
 * APP_SECRET must be set in production: it protects two-factor secrets at rest
 * and signs file links. Losing or changing it makes everyone set up two-factor
 * sign-in again and invalidates links already handed out.
 */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

const DEV_SECRET = "development-only-secret-do-not-use-in-production";
let warned = false;

function appSecret(): string {
  const secret = process.env.APP_SECRET ?? "";
  if (secret.length >= 32) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("APP_SECRET is not set, or is shorter than 32 characters. Generate one with: openssl rand -base64 48");
  }
  if (!warned) {
    warned = true;
    console.warn("APP_SECRET is not set. Using a fixed development secret; set APP_SECRET before real use.");
  }
  return DEV_SECRET;
}

const keys = new Map<string, Buffer>();

/** A 32-byte key for one purpose, so a key used for one thing can never be replayed for another. */
export function deriveKey(purpose: string): Buffer {
  const cacheKey = `${purpose}\u0000${appSecret()}`;
  let key = keys.get(cacheKey);
  if (!key) {
    key = Buffer.from(hkdfSync("sha256", appSecret(), "tde-suite", purpose, 32));
    keys.set(cacheKey, key);
  }
  return key;
}

/** AES-256-GCM. Returns "v1.<iv>.<tag>.<ciphertext>", each part base64url. */
export function encrypt(plain: string, purpose: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(purpose), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

/** The plain text, or null when the value was not made with this secret and purpose, or was altered. */
export function decrypt(sealed: string, purpose: string): string | null {
  const [version, iv, tag, data] = sealed.split(".");
  if (version !== "v1" || !iv || !tag || data === undefined) return null;
  try {
    const decipher = createDecipheriv("aes-256-gcm", deriveKey(purpose), Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** HMAC-SHA256 of the text, base64url. */
export function sign(text: string, purpose: string): string {
  return createHmac("sha256", deriveKey(purpose)).update(text).digest("base64url");
}

/** Compares two strings without leaking where they differ. */
export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
