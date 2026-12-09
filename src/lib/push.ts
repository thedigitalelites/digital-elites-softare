/**
 * Browser push through the Web Push protocol. Needs a VAPID key pair in the
 * environment (make one with `npm run push:keys`); without it the push channel
 * is simply not offered. Used by the app and the worker.
 */
import { sendNotification } from "web-push";

export type PushTarget = { endpoint: string; p256dh: string; auth: string };
export type PushMessage = { title: string; body: string; url: string; tag?: string };

export function pushPublicKey(): string | null {
  const key = process.env.VAPID_PUBLIC_KEY ?? "";
  return key && process.env.VAPID_PRIVATE_KEY ? key : null;
}

export const pushConfigured = (): boolean => pushPublicKey() !== null;

/**
 * Sends one push. Returns "gone" when the browser no longer accepts pushes for
 * this subscription (it was removed or expired), so the caller can delete it.
 */
export async function sendPush(target: PushTarget, message: PushMessage): Promise<"sent" | "gone"> {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) throw new Error("Push is not configured: set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY.");
  const subject = process.env.VAPID_SUBJECT || process.env.APP_URL || "mailto:admin@example.com";
  try {
    await sendNotification(
      { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } },
      JSON.stringify(message),
      { vapidDetails: { subject, publicKey, privateKey }, TTL: 24 * 3600, urgency: "normal", timeout: 15_000 },
    );
    return "sent";
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) return "gone";
    throw err;
  }
}
