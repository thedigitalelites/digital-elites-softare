"use server";

import { eq } from "drizzle-orm";
import { refresh } from "next/cache";
import { db } from "@/db/client";
import { integrationConnections } from "@/db/schema";
import { audit } from "@/lib/audit";
import { requireCan } from "@/lib/auth";
import { checkResendKey } from "@/lib/email/provider";
import { fail, type FormState } from "@/lib/forms";
import { connectionCredentials, logIntegration, markConnection, saveConnection } from "@/lib/integration-store";
import { integrationInfo, keyLabel, looksLikeResendKey } from "@/lib/integrations";

/**
 * Connects a service with an API key. The key is tried against the provider
 * first, so a wrong key is refused here and not found out when an email fails.
 */
export async function connectIntegrationAction(provider: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  const info = integrationInfo(provider);
  if (!info || info.how !== "key") return fail("That service cannot be connected here.");
  const key = String(formData.get("apiKey") ?? "").trim();
  if (!key) return fail("Paste the API key.");
  if (provider === "resend") {
    if (!looksLikeResendKey(key)) return fail('That does not look like a Resend API key. They start with "re_".');
    const checked = await checkResendKey(key);
    if (!checked.ok) return fail(checked.error);
  }
  await saveConnection({ provider, credentials: key, label: keyLabel(key), userId: user.id });
  await logIntegration(provider, "info", `Connected by ${user.name}. The key was accepted by the provider.`);
  await audit({ actorId: user.id, action: "integration.connect", entityType: "integration", entityId: provider, summary: `connected ${info.name}` });
  refresh();
  return { ok: `${info.name} is connected. The key is stored encrypted and is not shown again.` };
}

export async function disconnectIntegrationAction(provider: string): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  const info = integrationInfo(provider);
  if (!info) return fail("That service could not be found.");
  const rows = await db.delete(integrationConnections).where(eq(integrationConnections.provider, provider)).returning({ provider: integrationConnections.provider });
  if (rows.length === 0) return fail("That service is not connected.");
  await logIntegration(provider, "info", `Disconnected by ${user.name}. The stored key was deleted.`);
  await audit({ actorId: user.id, action: "integration.disconnect", entityType: "integration", entityId: provider, summary: `disconnected ${info.name}` });
  refresh();
  return { ok: `${info.name} is disconnected and its key deleted.` };
}

/** Tries the stored key against the provider again and records the result. */
export async function checkIntegrationAction(provider: string): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  const info = integrationInfo(provider);
  if (!info || info.how !== "key") return fail("That service cannot be checked here.");
  const key = await connectionCredentials(provider);
  if (!key) {
    await markConnection(provider, { ok: false, error: "The stored key can no longer be read. Disconnect and connect again." });
    refresh();
    return fail("The stored key can no longer be read. Disconnect and connect again.");
  }
  const checked = provider === "resend" ? await checkResendKey(key) : { ok: true as const };
  await markConnection(provider, checked);
  if (checked.ok) await logIntegration(provider, "info", `Checked by ${user.name}: the key works.`);
  refresh();
  return checked.ok ? { ok: "Checked: the connection works." } : fail(checked.error);
}
