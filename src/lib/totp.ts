/**
 * Time-based one-time passwords for authenticator apps (RFC 6238, SHA-1,
 * six digits, 30-second steps), plus recovery codes. Pure apart from the
 * random generators, so the algorithm is unit-tested against the RFC's vectors.
 */
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** Decodes base32, ignoring spaces, dashes, padding and letter case. Null when a character is not base32. */
export function base32Decode(text: string): Buffer | null {
  const clean = text.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) return null;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new 160-bit secret, as base32. */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/** The HOTP code for a counter (RFC 4226). */
export function hotp(secret: Buffer, counter: number, digits = TOTP_DIGITS): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac("sha1", secret).update(message).digest();
  const offset = digest[digest.length - 1] & 15;
  const binary = ((digest[offset] & 127) << 24) | (digest[offset + 1] << 16) | (digest[offset + 2] << 8) | digest[offset + 3];
  return String(binary % 10 ** digits).padStart(digits, "0");
}

export const stepAt = (seconds: number): number => Math.floor(seconds / TOTP_STEP_SECONDS);

/** The code an authenticator app shows for the secret at a moment. */
export function totpAt(secretBase32: string, at: Date): string | null {
  const secret = base32Decode(secretBase32);
  return secret ? hotp(secret, stepAt(at.getTime() / 1000)) : null;
}

/**
 * Checks a typed code. One step either side of now is accepted, to allow for
 * clocks that are a little out. Returns the step that matched, so the caller
 * can refuse a code that was already used, or null.
 */
export function verifyTotp(secretBase32: string, code: string, at: Date, lastUsedStep: number | null = null): number | null {
  const secret = base32Decode(secretBase32);
  const typed = code.replace(/\s/g, "");
  if (!secret || !/^\d{6}$/.test(typed)) return null;
  const current = stepAt(at.getTime() / 1000);
  for (const step of [current, current - 1, current + 1]) {
    if (lastUsedStep !== null && step <= lastUsedStep) continue;
    const expected = hotp(secret, step);
    if (timingSafeEqual(Buffer.from(expected), Buffer.from(typed))) return step;
  }
  return null;
}

/** The address an authenticator app reads from the QR code. */
export function otpauthUri(issuer: string, account: string, secretBase32: string): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  const params = new URLSearchParams({ secret: secretBase32, issuer, algorithm: "SHA1", digits: String(TOTP_DIGITS), period: String(TOTP_STEP_SECONDS) });
  return `otpauth://totp/${label}?${params.toString()}`;
}

/** "ABCD EFGH IJKL ..." for typing the secret by hand. */
export function groupSecret(secretBase32: string): string {
  return secretBase32.replace(/(.{4})/g, "$1 ").trim();
}

// Recovery codes ---------------------------------------------------------------

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no I, O, 0 or 1
export const RECOVERY_CODE_COUNT = 10;

/** Ten codes like "K7QF2-M9XTB", each good for one sign-in. */
export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT): string[] {
  return Array.from({ length: count }, () => {
    const chars = Array.from({ length: 10 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
    return `${chars.slice(0, 5)}-${chars.slice(5)}`;
  });
}

/** Upper case, without spaces or dashes, so a code matches however it is typed. */
export function normalizeRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function hashRecoveryCode(code: string): string {
  return createHash("sha256").update(normalizeRecoveryCode(code)).digest("hex");
}

export const looksLikeRecoveryCode = (text: string): boolean => normalizeRecoveryCode(text).length === 10 && !/^\d{6}$/.test(text.trim());
