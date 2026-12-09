import { eq, sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db/client";
import { rateWindows, webhookReceipts, webhookSources } from "@/db/schema";
import { rateWindow } from "@/lib/api/tokens";
import { emitEvent } from "@/lib/audit";
import { INCOMING_SIGNATURE_HEADER, verifyIncoming } from "@/lib/webhooks/signature";
import { INCOMING_PER_MINUTE, MAX_INCOMING_BYTES, SOURCE_TOKEN_SHAPE, hashSourceToken, openSourceSecret, parseIncoming, trimForLog } from "@/lib/webhooks/sources";

const answer = (status: number, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });

/**
 * Where a website form, n8n or Zapier posts data in. The long random token in
 * the address says which source it is; a source with a signing secret must
 * also sign the body. An accepted call becomes a "webhook received" event,
 * which automations act on. Nothing is created here directly.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  await connection();
  const { token } = await params;
  // The same answer for a wrong token and a switched-off source, so addresses cannot be probed.
  const unknown = answer(404, { error: { code: "not_found", message: "This webhook address is not in use." } });
  if (!SOURCE_TOKEN_SHAPE.test(token)) return unknown;
  const [source] = await db.select().from(webhookSources).where(eq(webhookSources.tokenHash, hashSourceToken(token))).limit(1);
  if (!source || !source.enabled) return unknown;

  const window = rateWindow(new Date());
  const [counted] = await db
    .insert(rateWindows)
    .values({ key: `hook:${source.id}`, windowStart: window.start, count: 1 })
    .onConflictDoUpdate({ target: [rateWindows.key, rateWindows.windowStart], set: { count: sql`${rateWindows.count} + 1` } })
    .returning({ count: rateWindows.count });
  if ((counted?.count ?? 1) > INCOMING_PER_MINUTE) {
    return answer(429, { error: { code: "rate_limited", message: `This address takes ${INCOMING_PER_MINUTE} calls a minute. Try again in ${window.resetSeconds} seconds.` } }, { "retry-after": String(window.resetSeconds) });
  }

  const reject = async (status: number, code: string, message: string, payload: Record<string, unknown> = {}) => {
    await db.insert(webhookReceipts).values({ sourceId: source.id, status: "rejected", reason: message, payload });
    return answer(status, { error: { code, message } });
  };

  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_INCOMING_BYTES) return reject(413, "too_large", `The body is larger than ${MAX_INCOMING_BYTES / 1024} KB.`);
  const raw = await request.text();
  if (Buffer.byteLength(raw) > MAX_INCOMING_BYTES) return reject(413, "too_large", `The body is larger than ${MAX_INCOMING_BYTES / 1024} KB.`);

  if (source.secretSealed) {
    const secret = openSourceSecret(source.secretSealed);
    if (!secret || !verifyIncoming(secret, raw, request.headers.get(INCOMING_SIGNATURE_HEADER))) {
      return reject(401, "bad_signature", "The signature is missing or does not match. Send X-Signature: the hex HMAC-SHA256 of the raw body, keyed with this source's signing secret.");
    }
  }
  const payload = parseIncoming(raw, request.headers.get("content-type"));
  if (!payload) return reject(422, "invalid", "Send a JSON object, or a form post (application/x-www-form-urlencoded).");

  const logged = trimForLog(payload);
  const eventId = await db.transaction(async (tx) => {
    await tx.insert(webhookReceipts).values({ sourceId: source.id, status: "accepted", payload: logged });
    await tx.update(webhookSources).set({ lastReceivedAt: new Date() }).where(eq(webhookSources.id, source.id));
    return emitEvent({ type: "webhook.received", entityType: "webhook_source", entityId: source.id, payload: { summary: `received by ${source.name}`, data: payload } }, tx);
  });
  return answer(202, { received: true, id: eventId });
}
