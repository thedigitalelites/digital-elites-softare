import { db, type Tx } from "@/db/client";
import { jobRuns } from "@/db/schema";

/**
 * Runs the work once per period, for example once per day. The marker row and
 * the work share a transaction, so a failure leaves no marker and the next
 * tick tries again, and two workers cannot both run it.
 */
export async function oncePer(job: string, period: string, work: (tx: Tx) => Promise<string>): Promise<{ ran: boolean; detail: string }> {
  return db.transaction(async (tx) => {
    const claimed = await tx.insert(jobRuns).values({ job, period }).onConflictDoNothing().returning({ job: jobRuns.job });
    if (claimed.length === 0) return { ran: false, detail: "" };
    const detail = await work(tx);
    return { ran: true, detail };
  });
}
