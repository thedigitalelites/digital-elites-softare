import { eq } from "drizzle-orm";
import { db } from "@/db/client";
import { emailMessages } from "@/db/schema";
import { audit } from "@/lib/audit";
import { suppressAddress } from "@/lib/email/outbox";
import { parseEmailEvent, verifySvixSignature } from "@/lib/email/webhook";

/**
 * Delivery reports from the email provider. A hard bounce or a spam complaint
 * puts the address on the do-not-email list, and every report updates the
 * status of the email it is about. Requests without a valid signature are
 * refused, so nobody else can mark addresses as bounced.
 */
export async function POST(request: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET ?? "";
  if (!secret) return new Response("Webhooks are not configured.", { status: 503 });
  const body = await request.text();
  const valid = verifySvixSignature({
    secret,
    id: request.headers.get("svix-id"),
    timestamp: request.headers.get("svix-timestamp"),
    signature: request.headers.get("svix-signature"),
    body,
    now: new Date(),
  });
  if (!valid) return new Response("Invalid signature.", { status: 401 });

  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return new Response("Not JSON.", { status: 400 });
  }
  const event = parseEmailEvent(payload);
  // Events the suite does not use are acknowledged so the provider stops retrying them.
  if (!event) return Response.json({ ok: true, ignored: true });

  const [message] = await db.select({ id: emailMessages.id, toAddress: emailMessages.toAddress, status: emailMessages.status }).from(emailMessages).where(eq(emailMessages.providerId, event.providerId)).limit(1);
  if (message) {
    const status = event.kind === "bounced" && !event.permanent ? message.status : event.kind;
    await db.update(emailMessages).set({ status, lastError: event.kind === "delivered" ? null : event.detail || event.kind }).where(eq(emailMessages.id, message.id));
  }
  if ((event.kind === "bounced" && event.permanent) || event.kind === "complained") {
    const addresses = event.recipients.length > 0 ? event.recipients : message ? [message.toAddress] : [];
    for (const address of addresses) {
      const added = await suppressAddress(address, event.kind === "complained" ? "complaint" : "bounce", event.detail);
      if (added) {
        await audit({ actorId: null, action: "email.suppress", entityType: "email", entityId: message?.id ?? event.providerId, summary: `stopped emailing ${address} after a ${event.kind === "complained" ? "spam complaint" : "bounce"}` });
      }
    }
  }
  return Response.json({ ok: true });
}
