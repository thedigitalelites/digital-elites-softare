"use server";

import { eq, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/db/client";
import { webhookDeliveries, webhookEndpoints, webhookSources } from "@/db/schema";
import { audit } from "@/lib/audit";
import { requireCan } from "@/lib/auth";
import { isEventType } from "@/lib/automation/catalog";
import { workspaceInfo } from "@/lib/automation/records";
import { fail, firstIssue, zId, zName, type FormState } from "@/lib/forms";
import { checkWebhookUrl } from "@/lib/webhooks/address";
import { attemptDelivery, queueDelivery, requeueDelivery, sealSecret } from "@/lib/webhooks/deliver";
import { allowPrivateHosts } from "@/lib/webhooks/request";
import { newSigningSecret } from "@/lib/webhooks/signature";
import { newSourceToken, sealSourceSecret } from "@/lib/webhooks/sources";

const MAX_ENDPOINTS = 20;
const MAX_SOURCES = 50;

const endpointSchema = z.object({ name: zName("Name", 80), url: z.string().trim().min(1, "Enter the address to send to.").max(500, "Keep the address under 500 characters.") });

function readEndpoint(formData: FormData): { name: string; url: string; events: string[]; includeMoney: boolean } | { error: string } {
  const parsed = endpointSchema.safeParse({ name: formData.get("name") ?? "", url: formData.get("url") ?? "" });
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const checked = checkWebhookUrl(parsed.data.url, allowPrivateHosts());
  if (!checked.ok) return { error: checked.error };
  const events = [...new Set(formData.getAll("events").filter(isEventType))];
  return { name: parsed.data.name, url: checked.url.toString(), events, includeMoney: formData.get("includeMoney") === "on" };
}

export async function createEndpointAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  const input = readEndpoint(formData);
  if ("error" in input) return fail(input.error);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(webhookEndpoints);
  if (n >= MAX_ENDPOINTS) return fail(`That is the limit of ${MAX_ENDPOINTS} endpoints. Delete one that is no longer used.`);
  const secret = newSigningSecret();
  const [row] = await db
    .insert(webhookEndpoints)
    .values({ ...input, secretSealed: sealSecret(secret), createdBy: user.id })
    .returning({ id: webhookEndpoints.id });
  await audit({ actorId: user.id, action: "webhook.endpoint_create", entityType: "webhook", entityId: row.id, summary: `added the webhook endpoint ${input.name}`, meta: { events: input.events, includeMoney: input.includeMoney } });
  refresh();
  return { ok: `Added "${input.name}". Copy the signing secret now: it is not shown again.`, secret: { label: "Signing secret", value: secret } };
}

export async function updateEndpointAction(id: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  if (!zId.safeParse(id).success) return fail("That endpoint could not be found.");
  const input = readEndpoint(formData);
  if ("error" in input) return fail(input.error);
  const rows = await db.update(webhookEndpoints).set(input).where(eq(webhookEndpoints.id, id)).returning({ id: webhookEndpoints.id });
  if (rows.length === 0) return fail("That endpoint no longer exists.");
  await audit({ actorId: user.id, action: "webhook.endpoint_update", entityType: "webhook", entityId: id, summary: `changed the webhook endpoint ${input.name}`, meta: { events: input.events, includeMoney: input.includeMoney } });
  refresh();
  return { ok: "Saved." };
}

export async function setEndpointEnabledAction(id: string, enabled: boolean): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  if (!zId.safeParse(id).success) return fail("That endpoint could not be found.");
  const [row] = await db.update(webhookEndpoints).set({ enabled }).where(eq(webhookEndpoints.id, id)).returning({ name: webhookEndpoints.name });
  if (!row) return fail("That endpoint no longer exists.");
  await audit({ actorId: user.id, action: enabled ? "webhook.endpoint_enable" : "webhook.endpoint_disable", entityType: "webhook", entityId: id, summary: `switched ${enabled ? "on" : "off"} the webhook endpoint ${row.name}` });
  refresh();
  return { ok: enabled ? "Switched on." : "Switched off. Nothing is sent to it." };
}

/** Replaces the signing secret. The old one stops working at once. */
export async function rollEndpointSecretAction(id: string): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  if (!zId.safeParse(id).success) return fail("That endpoint could not be found.");
  const secret = newSigningSecret();
  const [row] = await db
    .update(webhookEndpoints)
    .set({ secretSealed: sealSecret(secret) })
    .where(eq(webhookEndpoints.id, id))
    .returning({ name: webhookEndpoints.name });
  if (!row) return fail("That endpoint no longer exists.");
  await audit({ actorId: user.id, action: "webhook.endpoint_secret", entityType: "webhook", entityId: id, summary: `replaced the signing secret of the webhook endpoint ${row.name}` });
  return { ok: "New secret made. The old one no longer works. Copy this one now: it is not shown again.", secret: { label: "Signing secret", value: secret } };
}

export async function deleteEndpointAction(id: string): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  if (!zId.safeParse(id).success) return fail("That endpoint could not be found.");
  const [row] = await db.delete(webhookEndpoints).where(eq(webhookEndpoints.id, id)).returning({ name: webhookEndpoints.name });
  if (!row) return fail("That endpoint no longer exists.");
  await audit({ actorId: user.id, action: "webhook.endpoint_delete", entityType: "webhook", entityId: id, summary: `deleted the webhook endpoint ${row.name}` });
  redirect("/admin/api");
}

/** Sends a made-up event now, so the receiver and its signature check can be tried without waiting for a real one. */
export async function sendTestEventAction(id: string): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  if (!zId.safeParse(id).success) return fail("That endpoint could not be found.");
  const [endpoint] = await db.select().from(webhookEndpoints).where(eq(webhookEndpoints.id, id)).limit(1);
  if (!endpoint) return fail("That endpoint no longer exists.");
  const ws = await workspaceInfo();
  const body = JSON.stringify({
    id: crypto.randomUUID(),
    type: "test.ping",
    summary: `A test event, sent by ${user.name}.`,
    created_at: new Date().toISOString(),
    workspace: ws.name,
    record: null,
  });
  // Owned by this call rather than the queue, so it is tried once, now, and the answer is shown.
  const deliveryId = await queueDelivery({ endpointId: id, eventId: null, eventType: "test.ping", body, runId: crypto.randomUUID() });
  const result = await attemptDelivery(deliveryId);
  await db.update(webhookDeliveries).set({ runId: null, status: result.ok ? "delivered" : "failed" }).where(eq(webhookDeliveries.id, deliveryId));
  refresh();
  return result.ok ? { ok: `Sent. The endpoint answered ${result.status}.` } : fail(`Not delivered. ${result.error}`);
}

/** Sends a delivery again, now, with the same body and a fresh signature. */
export async function resendDeliveryAction(deliveryId: string): Promise<FormState> {
  await requireCan("settings", "edit");
  if (!zId.safeParse(deliveryId).success || !(await requeueDelivery(deliveryId))) return fail("That delivery no longer exists.");
  const result = await attemptDelivery(deliveryId);
  refresh();
  return result.ok ? { ok: `Sent. The endpoint answered ${result.status}.` } : fail(`Not delivered. ${result.error}${result.retryable ? " It will be tried again by itself." : ""}`);
}

// Incoming -------------------------------------------------------------------------

export async function createSourceAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  const name = zName("Name", 80).safeParse(formData.get("name") ?? "");
  if (!name.success) return fail(firstIssue(name.error));
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(webhookSources);
  if (n >= MAX_SOURCES) return fail(`That is the limit of ${MAX_SOURCES} incoming webhooks. Delete one that is no longer used.`);
  const { hash, sealed } = newSourceToken();
  const signed = formData.get("signed") === "on";
  const secret = signed ? newSigningSecret() : null;
  const [row] = await db
    .insert(webhookSources)
    .values({ name: name.data, tokenHash: hash, tokenSealed: sealed, secretSealed: secret ? sealSourceSecret(secret) : null, createdBy: user.id })
    .returning({ id: webhookSources.id });
  await audit({ actorId: user.id, action: "webhook.source_create", entityType: "webhook", entityId: row.id, summary: `added the incoming webhook ${name.data}`, meta: { signed } });
  refresh();
  return secret
    ? { ok: `Added "${name.data}". Its address is in the list. Copy the signing secret now: it is not shown again.`, secret: { label: "Signing secret", value: secret } }
    : { ok: `Added "${name.data}". Its address is in the list.` };
}

export async function setSourceEnabledAction(id: string, enabled: boolean): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  if (!zId.safeParse(id).success) return fail("That incoming webhook could not be found.");
  const [row] = await db.update(webhookSources).set({ enabled }).where(eq(webhookSources.id, id)).returning({ name: webhookSources.name });
  if (!row) return fail("That incoming webhook no longer exists.");
  await audit({ actorId: user.id, action: enabled ? "webhook.source_enable" : "webhook.source_disable", entityType: "webhook", entityId: id, summary: `switched ${enabled ? "on" : "off"} the incoming webhook ${row.name}` });
  refresh();
  return { ok: enabled ? "Switched on." : "Switched off. Calls to its address are refused." };
}

/** Gives the source a new address. The old address stops working at once. */
export async function rollSourceAddressAction(id: string): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  if (!zId.safeParse(id).success) return fail("That incoming webhook could not be found.");
  const { hash, sealed } = newSourceToken();
  const [row] = await db.update(webhookSources).set({ tokenHash: hash, tokenSealed: sealed }).where(eq(webhookSources.id, id)).returning({ name: webhookSources.name });
  if (!row) return fail("That incoming webhook no longer exists.");
  await audit({ actorId: user.id, action: "webhook.source_address", entityType: "webhook", entityId: id, summary: `replaced the address of the incoming webhook ${row.name}` });
  refresh();
  return { ok: "New address made. The old one no longer works. Update the sender with the address shown on this page." };
}

/** Sets or replaces the signing secret, or removes it so that calls need no signature. */
export async function setSourceSecretAction(id: string, signed: boolean): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  if (!zId.safeParse(id).success) return fail("That incoming webhook could not be found.");
  const secret = signed ? newSigningSecret() : null;
  const [row] = await db
    .update(webhookSources)
    .set({ secretSealed: secret ? sealSourceSecret(secret) : null })
    .where(eq(webhookSources.id, id))
    .returning({ name: webhookSources.name });
  if (!row) return fail("That incoming webhook no longer exists.");
  await audit({ actorId: user.id, action: "webhook.source_secret", entityType: "webhook", entityId: id, summary: `${signed ? "set a new signing secret on" : "removed the signing secret from"} the incoming webhook ${row.name}` });
  refresh();
  return secret ? { ok: "Signing is on. Copy the secret now: it is not shown again.", secret: { label: "Signing secret", value: secret } } : { ok: "Signing is off. Anyone with the address can post to it." };
}

export async function deleteSourceAction(id: string): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  if (!zId.safeParse(id).success) return fail("That incoming webhook could not be found.");
  const [row] = await db.delete(webhookSources).where(eq(webhookSources.id, id)).returning({ name: webhookSources.name });
  if (!row) return fail("That incoming webhook no longer exists.");
  await audit({ actorId: user.id, action: "webhook.source_delete", entityType: "webhook", entityId: id, summary: `deleted the incoming webhook ${row.name}` });
  redirect("/admin/api");
}
