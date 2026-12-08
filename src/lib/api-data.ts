import "server-only";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db/client";
import { apiTokens, roles, users, webhookDeliveries, webhookEndpoints, webhookReceipts, webhookSources } from "@/db/schema";
import { workspaceInfo } from "./automation/records";
import { openSourceToken } from "./webhooks/sources";

const tokenColumns = {
  id: apiTokens.id,
  name: apiTokens.name,
  kind: apiTokens.kind,
  hint: apiTokens.hint,
  scopes: apiTokens.scopes,
  expiresAt: apiTokens.expiresAt,
  lastUsedAt: apiTokens.lastUsedAt,
  revokedAt: apiTokens.revokedAt,
  createdAt: apiTokens.createdAt,
};

export type TokenState = "active" | "revoked" | "expired";
export const tokenState = (token: { revokedAt: Date | null; expiresAt: Date | null }, now: Date): TokenState =>
  token.revokedAt ? "revoked" : token.expiresAt && token.expiresAt <= now ? "expired" : "active";

/** A person's own tokens, newest first. The token itself is never stored, so it cannot be listed. */
export async function listMyTokens(userId: string) {
  return db
    .select(tokenColumns)
    .from(apiTokens)
    .where(and(eq(apiTokens.userId, userId), eq(apiTokens.kind, "personal")))
    .orderBy(desc(apiTokens.createdAt))
    .limit(100);
}

/** Every token, for admins: service tokens with their role, personal tokens with their owner. */
export async function listAllTokens() {
  const owner = alias(users, "owner");
  return db
    .select({ ...tokenColumns, ownerName: owner.name, roleName: roles.name })
    .from(apiTokens)
    .leftJoin(owner, eq(apiTokens.userId, owner.id))
    .leftJoin(roles, eq(apiTokens.roleId, roles.id))
    .orderBy(asc(apiTokens.kind), desc(apiTokens.createdAt))
    .limit(500);
}

export async function listEndpoints() {
  // In the subqueries the outer table is named in full: a bare "id" there would mean the delivery's own id.
  return db
    .select({
      id: webhookEndpoints.id,
      name: webhookEndpoints.name,
      url: webhookEndpoints.url,
      events: webhookEndpoints.events,
      enabled: webhookEndpoints.enabled,
      includeMoney: webhookEndpoints.includeMoney,
      lastStatus: sql<string | null>`(select d.status from webhook_deliveries d where d.endpoint_id = "webhook_endpoints"."id" order by d.created_at desc limit 1)`,
      lastAt: sql<Date | null>`(select max(d.created_at) from webhook_deliveries d where d.endpoint_id = "webhook_endpoints"."id")`,
      failed: sql<number>`(select count(*)::int from webhook_deliveries d where d.endpoint_id = "webhook_endpoints"."id" and d.status = 'failed')`,
    })
    .from(webhookEndpoints)
    .orderBy(asc(webhookEndpoints.name));
}

export const LOG_PAGE = 50;

export async function getEndpoint(id: string) {
  const [endpoint] = await db.select().from(webhookEndpoints).where(eq(webhookEndpoints.id, id)).limit(1);
  if (!endpoint) return null;
  const deliveries = await db.select().from(webhookDeliveries).where(eq(webhookDeliveries.endpointId, id)).orderBy(desc(webhookDeliveries.createdAt)).limit(LOG_PAGE);
  // The signing secret is never read back, not even in its encrypted form.
  const safe = { id: endpoint.id, name: endpoint.name, url: endpoint.url, events: endpoint.events, enabled: endpoint.enabled, includeMoney: endpoint.includeMoney, createdAt: endpoint.createdAt };
  return { endpoint: safe, deliveries };
}

const addressOf = (appUrl: string, sealed: string): string | null => {
  const token = openSourceToken(sealed);
  return token ? `${appUrl}/api/hooks/${token}` : null;
};

export async function listSources() {
  const { appUrl } = await workspaceInfo();
  const rows = await db.select().from(webhookSources).orderBy(asc(webhookSources.name));
  return rows.map((row) => ({ id: row.id, name: row.name, enabled: row.enabled, signed: row.secretSealed !== null, lastReceivedAt: row.lastReceivedAt, address: addressOf(appUrl, row.tokenSealed) }));
}

export async function getSource(id: string) {
  const [row] = await db.select().from(webhookSources).where(eq(webhookSources.id, id)).limit(1);
  if (!row) return null;
  const { appUrl } = await workspaceInfo();
  const receipts = await db.select().from(webhookReceipts).where(eq(webhookReceipts.sourceId, id)).orderBy(desc(webhookReceipts.createdAt)).limit(LOG_PAGE);
  return { source: { id: row.id, name: row.name, enabled: row.enabled, signed: row.secretSealed !== null, lastReceivedAt: row.lastReceivedAt, address: addressOf(appUrl, row.tokenSealed) }, receipts };
}
