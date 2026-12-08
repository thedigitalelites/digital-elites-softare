/**
 * Signing and checking webhooks. Pure, so the exact scheme is unit-tested and
 * can be copied into a receiver.
 *
 * Outgoing: every request carries
 *   X-TDE-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">
 * keyed with the endpoint's signing secret. The timestamp is part of what is
 * signed, so a captured request cannot be replayed later.
 *
 * Incoming: a source with a signing secret expects
 *   X-Signature: <hex HMAC-SHA256 of the raw body>   (a "sha256=" prefix is accepted)
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const SIGNATURE_HEADER = "x-tde-signature";
export const EVENT_HEADER = "x-tde-event";
export const DELIVERY_HEADER = "x-tde-delivery";
export const INCOMING_SIGNATURE_HEADER = "x-signature";
/** How far a receiver should let the timestamp drift before refusing. */
export const TOLERANCE_SECONDS = 300;

export const newSigningSecret = (): string => `whsec_${randomBytes(24).toString("base64url")}`;

const hmac = (secret: string, text: string): string => createHmac("sha256", secret).update(text).digest("hex");

function equalHex(a: string, b: string): boolean {
  if (!/^[0-9a-f]+$/i.test(a) || !/^[0-9a-f]+$/i.test(b) || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

/** The value of the signature header for a body sent at a time. */
export function signPayload(secret: string, body: string, unixSeconds: number): string {
  return `t=${unixSeconds},v1=${hmac(secret, `${unixSeconds}.${body}`)}`;
}

export type SignatureCheck = { ok: true } | { ok: false; reason: "missing" | "malformed" | "stale" | "mismatch" };

/** What a receiver does: parse the header, refuse old timestamps, compare in constant time. */
export function verifyPayload(secret: string, body: string, header: string | null | undefined, nowSeconds: number, tolerance = TOLERANCE_SECONDS): SignatureCheck {
  if (!header) return { ok: false, reason: "missing" };
  const parts = Object.fromEntries(
    header.split(",").map((part) => {
      const at = part.indexOf("=");
      return at < 0 ? [part.trim(), ""] : [part.slice(0, at).trim(), part.slice(at + 1).trim()];
    }),
  );
  const t = Number(parts.t);
  if (!Number.isInteger(t) || !parts.v1) return { ok: false, reason: "malformed" };
  if (Math.abs(nowSeconds - t) > tolerance) return { ok: false, reason: "stale" };
  return equalHex(parts.v1, hmac(secret, `${t}.${body}`)) ? { ok: true } : { ok: false, reason: "mismatch" };
}

/** The signature an incoming source's sender must put in X-Signature. */
export const signIncoming = (secret: string, body: string): string => hmac(secret, body);

export function verifyIncoming(secret: string, body: string, header: string | null | undefined): boolean {
  if (!header) return false;
  const given = header.trim().replace(/^sha256=/i, "");
  return equalHex(given, hmac(secret, body));
}

/** Minutes to wait before each further attempt. Six attempts in all, the last about nine hours after the first. */
export const RETRY_MINUTES = [1, 5, 30, 120, 360];
export const MAX_DELIVERY_ATTEMPTS = RETRY_MINUTES.length + 1;

/** When to try again after a failed attempt, or null when the attempts are used up. */
export function nextAttempt(attemptsSoFar: number, now: Date): Date | null {
  const minutes = RETRY_MINUTES[attemptsSoFar - 1];
  return minutes === undefined ? null : new Date(now.getTime() + minutes * 60_000);
}

/** Server errors, timeouts and "slow down" are worth another try; a 4xx means the request itself is wrong. */
export function isRetryable(status: number | null): boolean {
  return status === null || status >= 500 || status === 408 || status === 425 || status === 429;
}
