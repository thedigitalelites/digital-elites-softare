import { lt, sql } from "drizzle-orm";
import { intakeHits, jobRuns, sessions } from "@/db/schema";
import { purgeOldEmailBodies } from "@/lib/email/outbox";
import { purgeOldTokens } from "@/lib/tokens";
import { oncePer } from "./once";

/** Housekeeping, once a day: expired sessions and tokens, bodies of unsent emails, old rate-limit rows. */
export async function runDailyCleanup(now: Date = new Date()): Promise<{ ran: boolean; detail: string }> {
  const day = now.toISOString().slice(0, 10);
  return oncePer("daily-cleanup", day, async (tx) => {
    const gone = await tx.delete(sessions).where(lt(sessions.expiresAt, sql`now()`)).returning({ id: sessions.id });
    await tx.delete(intakeHits).where(lt(intakeHits.createdAt, new Date(now.getTime() - 86_400_000)));
    await tx.delete(jobRuns).where(lt(jobRuns.ranAt, new Date(now.getTime() - 90 * 86_400_000)));
    const tokens = await purgeOldTokens();
    const bodies = await purgeOldEmailBodies();
    return `${gone.length} sessions, ${tokens} tokens, ${bodies} email bodies`;
  });
}
