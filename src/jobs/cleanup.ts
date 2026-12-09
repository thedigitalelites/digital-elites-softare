import { and, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { automationRuns, events, intakeHits, integrationLogs, jobRuns, rateWindows, sessions, webhookDeliveries, webhookReceipts } from "@/db/schema";
import { purgeOldEmailBodies } from "@/lib/email/outbox";
import { purgeOldTokens } from "@/lib/tokens";
import { oncePer } from "./once";

/**
 * Housekeeping, once a day: expired sessions and tokens, bodies of unsent
 * emails, old rate-limit rows, and the logs of automations and webhooks
 * (events, deliveries and receipts after 30 days, finished runs after 90).
 */
export async function runDailyCleanup(now: Date = new Date()): Promise<{ ran: boolean; detail: string }> {
  const day = now.toISOString().slice(0, 10);
  return oncePer("daily-cleanup", day, async (tx) => {
    const gone = await tx.delete(sessions).where(lt(sessions.expiresAt, sql`now()`)).returning({ id: sessions.id });
    await tx.delete(intakeHits).where(lt(intakeHits.createdAt, new Date(now.getTime() - 86_400_000)));
    await tx.delete(jobRuns).where(lt(jobRuns.ranAt, new Date(now.getTime() - 90 * 86_400_000)));
    const days = (n: number) => new Date(now.getTime() - n * 86_400_000);
    await tx.delete(rateWindows).where(lt(rateWindows.windowStart, days(1)));
    await tx.delete(events).where(and(isNotNull(events.dispatchedAt), lt(events.createdAt, days(30))));
    await tx.delete(webhookDeliveries).where(and(inArray(webhookDeliveries.status, ["delivered", "failed"]), lt(webhookDeliveries.createdAt, days(30))));
    await tx.delete(webhookReceipts).where(lt(webhookReceipts.createdAt, days(30)));
    await tx.delete(integrationLogs).where(lt(integrationLogs.createdAt, days(90)));
    await tx.delete(automationRuns).where(and(inArray(automationRuns.status, ["succeeded", "failed", "stopped"]), lt(automationRuns.createdAt, days(90))));
    const tokens = await purgeOldTokens();
    const bodies = await purgeOldEmailBodies();
    return `${gone.length} sessions, ${tokens} tokens, ${bodies} email bodies`;
  });
}
