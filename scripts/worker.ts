/**
 * The background worker. One long-running process beside the app that sends
 * queued email, delivers notification emails and pushes, runs automations,
 * delivers webhooks, sends daily digests and reminders, tidies up, and takes
 * the nightly backup.
 *
 *   npm run worker                 run until stopped
 *   npm run worker -- --once all   run every job once and exit (also: emails,
 *                                  notifications, automations, webhooks, recurring,
 *                                  time_alerts, digests, reminders, cleanup, backup)
 */
import "./env";
import { sql } from "drizzle-orm";
import { db, pool } from "../src/db/client";
import { jobRuns } from "../src/db/schema";
import { runBackup, runNightlyBackup } from "../src/jobs/backup";
import { runDailyCleanup } from "../src/jobs/cleanup";
import { deliverInstantEmails, deliverPushes, sendDigests } from "../src/jobs/notifications";
import { runRecurring, runTimeAlerts } from "../src/jobs/projects";
import { runDailyReminders } from "../src/jobs/reminders";
import { automationPass } from "../src/lib/automation/engine";
import { deliverDueEmails } from "../src/lib/email/outbox";
import { deliverDueWebhooks } from "../src/lib/webhooks/deliver";

const POLL_MS = Math.max(500, Number(process.env.WORKER_POLL_MS ?? 5000));
const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);

async function attempt(name: string, work: () => Promise<unknown>, quiet = true): Promise<void> {
  try {
    const result = await work();
    const worth = typeof result === "number" ? result > 0 : typeof result === "object" && result !== null && "did" in result ? (result as { did: string }).did !== "" : typeof result === "object" && result !== null && ("ran" in result ? (result as { ran: boolean }).ran : Object.values(result).some((v) => typeof v === "number" && v > 0));
    if (!quiet || worth) log(`${name}: ${JSON.stringify(result)}`);
  } catch (err) {
    console.error(`${new Date().toISOString()} ${name} failed: ${err instanceof Error ? (err.stack ?? err.message) : err}`);
  }
}

const jobs: Record<string, () => Promise<unknown>> = {
  notifications: async () => ({ emails: await deliverInstantEmails(), pushes: await deliverPushes() }),
  emails: () => deliverDueEmails(),
  automations: async () => ({ did: await automationPass() }),
  webhooks: () => deliverDueWebhooks(),
  recurring: () => runRecurring(),
  time_alerts: () => runTimeAlerts(),
  digests: () => sendDigests(),
  reminders: () => runDailyReminders(new Date(), { force: true }),
  cleanup: () => runDailyCleanup(),
  backup: () => runBackup(),
};

async function once(which: string): Promise<void> {
  const names = which === "all" ? ["recurring", "time_alerts", "automations", "webhooks", "notifications", "digests", "reminders", "emails", "cleanup"] : [which];
  for (const name of names) {
    const job = jobs[name];
    if (!job) throw new Error(`Unknown job "${name}". Use one of: ${Object.keys(jobs).join(", ")}, all.`);
    await attempt(name, job, false);
  }
}

async function forever(): Promise<void> {
  let stopping = false;
  const stop = () => {
    if (!stopping) log("stopping after the current pass");
    stopping = true;
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  log(`worker started, checking every ${POLL_MS} ms`);
  let pass = 0;
  while (!stopping) {
    const minute = pass % Math.max(1, Math.round(60_000 / POLL_MS)) === 0;
    // Every pass: what people are waiting for. Automations go first, because they raise notifications and emails.
    await attempt("automations", async () => ({ did: await automationPass({ timed: minute }) }));
    await attempt("webhooks", jobs.webhooks);
    await attempt("notifications", jobs.notifications);
    await attempt("emails", jobs.emails);
    // Cheap when there is nothing to do; checked every pass so "Back up now" starts within seconds.
    await attempt("backup", () => runNightlyBackup());
    // About once a minute: digests and the worker's sign of life, shown under Admin, Files and backups.
    if (minute) {
      await attempt("recurring", jobs.recurring);
      await attempt("time_alerts", jobs.time_alerts);
      await attempt("digests", jobs.digests);
      await attempt("heartbeat", async () => {
        await db.insert(jobRuns).values({ job: "worker-heartbeat", period: "latest" }).onConflictDoUpdate({ target: [jobRuns.job, jobRuns.period], set: { ranAt: sql`now()` } });
      });
    }
    // About every ten minutes: the once-a-day jobs, each of which checks whether today's run is done.
    if (pass % Math.max(1, Math.round(600_000 / POLL_MS)) === 0) {
      await attempt("reminders", () => runDailyReminders());
      await attempt("cleanup", jobs.cleanup);
    }
    pass += 1;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set.");
  const index = process.argv.indexOf("--once");
  if (index >= 0) await once(process.argv[index + 1] ?? "all");
  else await forever();
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
