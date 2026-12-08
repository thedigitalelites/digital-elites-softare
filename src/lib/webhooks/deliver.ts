/**
 * Outgoing webhooks: building the body, signing it, sending it, and trying
 * again when the other side is down. Used by the worker and by server
 * actions, so it imports nothing from Next.js.
 */
import { and, asc, eq, isNull, lte, sql } from "drizzle-orm";
import { db, type Tx } from "@/db/client";
import { customFields, webhookDeliveries, webhookEndpoints } from "@/db/schema";
import { eventOut, recordOut, type DefsByEntity, type EventRow } from "../automation/output";
import type { Bundle } from "../automation/merge";
import type { CustomFieldDef } from "../custom-fields";
import { decrypt, encrypt } from "../secret";
import { postJson } from "./request";
import { DELIVERY_HEADER, EVENT_HEADER, MAX_DELIVERY_ATTEMPTS, SIGNATURE_HEADER, isRetryable, nextAttempt, signPayload } from "./signature";

const PURPOSE = "webhook-endpoint-secret";
export const sealSecret = (secret: string): string => encrypt(secret, PURPOSE);
export const openSecret = (sealed: string): string | null => decrypt(sealed, PURPOSE);

export type Endpoint = typeof webhookEndpoints.$inferSelect;

/** Custom field definitions by kind of record, for labelling custom values in what is sent. */
export async function loadDefsByEntity(): Promise<DefsByEntity> {
  const rows = await db
    .select({ id: customFields.id, entity: customFields.entity, label: customFields.label, type: customFields.type, options: customFields.options })
    .from(customFields)
    .where(isNull(customFields.archivedAt));
  const map = new Map<string, CustomFieldDef[]>();
  for (const row of rows) map.set(row.entity, [...(map.get(row.entity) ?? []), row]);
  return map;
}

/** The JSON sent for an event. Amounts are included only when the endpoint is set to receive them. */
export function buildBody(event: EventRow, bundle: Bundle | null, defs: DefsByEntity, endpoint: Pick<Endpoint, "includeMoney">, workspaceName: string): string {
  const seesMoney = () => endpoint.includeMoney;
  return JSON.stringify({ ...eventOut(event, seesMoney), workspace: workspaceName, record: bundle ? recordOut(bundle, defs, seesMoney) : null });
}

export async function queueDelivery(
  input: { endpointId: string; eventId: string | null; eventType: string; body: string; runId?: string | null },
  tx?: Tx,
): Promise<string> {
  const [row] = await (tx ?? db)
    .insert(webhookDeliveries)
    .values({
      endpointId: input.endpointId,
      eventId: input.eventId,
      eventType: input.eventType,
      body: input.body,
      runId: input.runId ?? null,
      // A delivery owned by an automation run is sent by the run, not by the queue.
      nextAttemptAt: input.runId ? null : new Date(),
    })
    .returning({ id: webhookDeliveries.id });
  return row.id;
}

export type Attempt = { ok: boolean; status: number | null; error: string; retryable: boolean; attempts: number };

/** One attempt at one delivery. Records what happened and plans the next attempt when one is due. */
export async function attemptDelivery(deliveryId: string): Promise<Attempt> {
  const [row] = await db
    .select({ delivery: webhookDeliveries, endpoint: webhookEndpoints })
    .from(webhookDeliveries)
    .innerJoin(webhookEndpoints, eq(webhookDeliveries.endpointId, webhookEndpoints.id))
    .where(eq(webhookDeliveries.id, deliveryId))
    .limit(1);
  if (!row) return { ok: false, status: null, error: "That delivery no longer exists.", retryable: false, attempts: 0 };
  const { delivery, endpoint } = row;
  const attempts = delivery.attempts + 1;
  const secret = openSecret(endpoint.secretSealed);

  let status: number | null = null;
  let snippet = "";
  let error = "";
  if (!secret) error = "The signing secret could not be read. Roll the secret on the endpoint and try again.";
  else {
    const unix = Math.floor(Date.now() / 1000);
    const sent = await postJson(endpoint.url, delivery.body, {
      [SIGNATURE_HEADER]: signPayload(secret, delivery.body, unix),
      [EVENT_HEADER]: delivery.eventType,
      [DELIVERY_HEADER]: delivery.id,
    });
    status = sent.status;
    snippet = sent.snippet;
    error = sent.error || (sent.status !== null && (sent.status < 200 || sent.status >= 300) ? `The endpoint answered ${sent.status}.` : "");
  }
  const ok = error === "";
  const retryable = !ok && secret !== null && isRetryable(status);
  const again = !ok && retryable && !delivery.runId ? nextAttempt(attempts, new Date()) : null;
  await db
    .update(webhookDeliveries)
    .set({
      attempts,
      responseStatus: status,
      responseSnippet: snippet,
      error,
      status: ok ? "delivered" : again || (delivery.runId && retryable && attempts < MAX_DELIVERY_ATTEMPTS) ? "pending" : "failed",
      nextAttemptAt: again,
      deliveredAt: ok ? new Date() : null,
    })
    .where(eq(webhookDeliveries.id, delivery.id));
  return { ok, status, error, retryable, attempts };
}

/** Sends the deliveries that are due. Safe with several workers: each takes its rows under a lock and a short lease. */
export async function deliverDueWebhooks(limit = 20): Promise<{ delivered: number; failed: number; retrying: number }> {
  const claimed = await db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: webhookDeliveries.id })
      .from(webhookDeliveries)
      .where(and(eq(webhookDeliveries.status, "pending"), isNull(webhookDeliveries.runId), lte(webhookDeliveries.nextAttemptAt, sql`now()`)))
      .orderBy(asc(webhookDeliveries.nextAttemptAt))
      .limit(limit)
      .for("update", { skipLocked: true });
    for (const row of rows) {
      await tx
        .update(webhookDeliveries)
        .set({ nextAttemptAt: new Date(Date.now() + 5 * 60_000) })
        .where(eq(webhookDeliveries.id, row.id));
    }
    return rows.map((r) => r.id);
  });
  const tally = { delivered: 0, failed: 0, retrying: 0 };
  for (const id of claimed) {
    const result = await attemptDelivery(id);
    if (result.ok) tally.delivered++;
    else if (result.retryable && result.attempts < MAX_DELIVERY_ATTEMPTS) tally.retrying++;
    else tally.failed++;
  }
  return tally;
}

/** Puts a failed or finished delivery back in the queue, to be sent again now. */
export async function requeueDelivery(deliveryId: string): Promise<boolean> {
  const rows = await db
    .update(webhookDeliveries)
    .set({ status: "pending", nextAttemptAt: new Date(), runId: null, error: "" })
    .where(eq(webhookDeliveries.id, deliveryId))
    .returning({ id: webhookDeliveries.id });
  return rows.length === 1;
}
