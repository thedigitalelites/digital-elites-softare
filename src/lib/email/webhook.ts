/**
 * Reading the email provider's delivery webhooks. Pure, so signature checking
 * and event parsing are unit-tested. Resend signs with the Svix scheme:
 * base64 HMAC-SHA256 of "<id>.<timestamp>.<body>" using the bytes after "whsec_".
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export function verifySvixSignature(input: {
  secret: string;
  id: string | null;
  timestamp: string | null;
  signature: string | null;
  body: string;
  now: Date;
  toleranceSeconds?: number;
}): boolean {
  const { secret, id, timestamp, signature, body, now } = input;
  if (!secret || !id || !timestamp || !signature) return false;
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds)) return false;
  // Old or far-future deliveries are refused, so a captured request cannot be replayed later.
  if (Math.abs(now.getTime() / 1000 - seconds) > (input.toleranceSeconds ?? 300)) return false;
  const key = Buffer.from(secret.startsWith("whsec_") ? secret.slice(6) : secret, "base64");
  if (key.length === 0) return false;
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest();
  // The header may carry several signatures, separated by spaces, each as "v1,<base64>".
  return signature.split(/\s+/).some((entry) => {
    const [version, value] = entry.split(",");
    if (version !== "v1" || !value) return false;
    const given = Buffer.from(value, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

export type EmailEvent = {
  /** delivered, bounced, complained or failed. Other event types are ignored. */
  kind: "delivered" | "bounced" | "complained" | "failed";
  providerId: string;
  recipients: string[];
  /** For a bounce: false when the provider says it is temporary (a full mailbox, a busy server). */
  permanent: boolean;
  detail: string;
};

/** The parts of a provider event the suite acts on, or null for events it does not use. */
export function parseEmailEvent(payload: unknown): EmailEvent | null {
  if (!payload || typeof payload !== "object") return null;
  const { type, data } = payload as { type?: unknown; data?: Record<string, unknown> };
  if (typeof type !== "string" || !data || typeof data !== "object") return null;
  const kinds: Record<string, EmailEvent["kind"]> = {
    "email.delivered": "delivered",
    "email.bounced": "bounced",
    "email.complained": "complained",
    "email.failed": "failed",
  };
  const kind = kinds[type];
  const providerId = typeof data.email_id === "string" ? data.email_id : "";
  if (!kind || !providerId) return null;
  const to = Array.isArray(data.to) ? data.to : typeof data.to === "string" ? [data.to] : [];
  const bounce = (data.bounce ?? {}) as { type?: unknown; subType?: unknown; message?: unknown };
  const bounceType = typeof bounce.type === "string" ? bounce.type.toLowerCase() : "";
  return {
    kind,
    providerId,
    recipients: to.filter((v): v is string => typeof v === "string").map((v) => v.trim().toLowerCase()),
    // Anything not explicitly temporary is treated as permanent: a wrongly kept address costs reputation.
    permanent: kind === "bounced" ? !["transient", "temporary", "soft"].includes(bounceType) : kind === "complained",
    detail: [bounce.type, bounce.subType, bounce.message].filter((v) => typeof v === "string").join(": ").slice(0, 300),
  };
}
