/**
 * Stored connections to outside services. Read by the worker as well as the
 * screens, so it imports nothing from Next.js. Credentials are encrypted with
 * the application secret and never leave the server.
 */
import { desc, eq } from "drizzle-orm";
import { db } from "@/db/client";
import { integrationConnections, integrationLogs } from "@/db/schema";
import { decrypt, encrypt } from "./secret";

const PURPOSE = "integration-credentials";

export async function saveConnection(input: { provider: string; credentials: string; label: string; userId: string | null }): Promise<void> {
  const values = { status: "connected", credentialsSealed: encrypt(input.credentials, PURPOSE), label: input.label, lastSyncAt: new Date(), lastError: "", connectedBy: input.userId, connectedAt: new Date() };
  await db
    .insert(integrationConnections)
    .values({ provider: input.provider, ...values })
    .onConflictDoUpdate({ target: integrationConnections.provider, set: values });
}

/** The stored credentials of a provider, or null when it is not connected or the secret can no longer be read. */
export async function connectionCredentials(provider: string): Promise<string | null> {
  const [row] = await db.select({ sealed: integrationConnections.credentialsSealed }).from(integrationConnections).where(eq(integrationConnections.provider, provider)).limit(1);
  return row ? decrypt(row.sealed, PURPOSE) : null;
}

export async function logIntegration(provider: string, level: "info" | "error", message: string): Promise<void> {
  await db.insert(integrationLogs).values({ provider, level, message: message.slice(0, 500) });
}

/** Records how the last use of a connection went. Does nothing when the provider is not connected here. */
export async function markConnection(provider: string, outcome: { ok: true } | { ok: false; error: string }): Promise<void> {
  if (outcome.ok) {
    await db.update(integrationConnections).set({ status: "connected", lastSyncAt: new Date(), lastError: "" }).where(eq(integrationConnections.provider, provider));
    return;
  }
  const rows = await db
    .update(integrationConnections)
    .set({ status: "error", lastError: outcome.error.slice(0, 500) })
    .where(eq(integrationConnections.provider, provider))
    .returning({ provider: integrationConnections.provider });
  if (rows.length > 0) await logIntegration(provider, "error", outcome.error);
}

export async function listConnections() {
  return db
    .select({ provider: integrationConnections.provider, status: integrationConnections.status, label: integrationConnections.label, lastSyncAt: integrationConnections.lastSyncAt, lastError: integrationConnections.lastError, connectedAt: integrationConnections.connectedAt })
    .from(integrationConnections);
}

export async function recentIntegrationLogs(provider: string, limit = 20) {
  return db.select().from(integrationLogs).where(eq(integrationLogs.provider, provider)).orderBy(desc(integrationLogs.createdAt)).limit(limit);
}
