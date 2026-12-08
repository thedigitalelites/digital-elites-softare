/**
 * The nightly database backup. `pg_dump` output is streamed straight to the
 * backup store, which should be a bucket away from the server. A small JSON
 * file with row counts sits beside each dump, so a restore can be checked
 * against it. Old backups are pruned by the rule in lib/backup-plan.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { desc, eq, sql } from "drizzle-orm";
import { db, pool } from "@/db/client";
import { backupRuns, jobRuns, workspace } from "@/db/schema";
import { backupKey, COUNTED_TABLES, expiredBackups, isWeeklyDay, manifestKey, type BackupManifest } from "@/lib/backup-plan";
import { todayInZone } from "@/lib/format";
import { localClock } from "@/lib/notifications";
import { backupStore, type ObjectStore } from "@/lib/storage";

/** Row counts of the main tables and the number of migrations applied, read from a database. */
export async function databaseFingerprint(query: (text: string) => Promise<{ rows: Record<string, unknown>[] }>): Promise<{ migrations: number; counts: Record<string, number> }> {
  const counts: Record<string, number> = {};
  for (const table of COUNTED_TABLES) {
    const result = await query(`select count(*)::int as n from "${table}"`);
    counts[table] = Number(result.rows[0]?.n ?? 0);
  }
  const migrations = await query(`select count(*)::int as n from drizzle.__drizzle_migrations`);
  return { migrations: Number(migrations.rows[0]?.n ?? 0), counts };
}

function dump(databaseUrl: string): { stream: Readable; done: Promise<void> } {
  const child = spawn("pg_dump", ["--format=custom", "--no-owner", "--no-acl", "--dbname", databaseUrl], { stdio: ["ignore", "pipe", "pipe"] });
  let errors = "";
  child.stderr.on("data", (chunk: Buffer) => (errors += chunk.toString()));
  const done = new Promise<void>((resolve, reject) => {
    child.on("error", (err) => reject(new Error(`pg_dump could not be started: ${err.message}. Is the PostgreSQL client installed where the worker runs?`)));
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`pg_dump failed (${code}): ${errors.trim().slice(0, 400)}`))));
  });
  return { stream: child.stdout, done };
}

async function copy(store: ObjectStore, from: string, to: string, contentType: string): Promise<void> {
  await store.put(to, await store.get(from), { contentType });
}

export type BackupResult = { ok: true; key: string; sizeBytes: number; sha256: string; pruned: number } | { ok: false; error: string };

/** Takes a backup now, stores it, prunes old ones and records the run. */
export async function runBackup(now: Date = new Date()): Promise<BackupResult> {
  const databaseUrl = process.env.DATABASE_URL;
  const setup = backupStore();
  const [run] = await db.insert(backupRuns).values({ status: "running" }).returning({ id: backupRuns.id });
  const fail = async (error: string): Promise<BackupResult> => {
    await db.update(backupRuns).set({ status: "failed", error: error.slice(0, 600), finishedAt: new Date() }).where(eq(backupRuns.id, run.id));
    return { ok: false, error };
  };
  if (!databaseUrl) return fail("DATABASE_URL is not set.");
  if (!setup.ready) return fail(setup.reason);
  const store = setup.store;

  const [ws] = await db.select({ timezone: workspace.timezone }).from(workspace).where(eq(workspace.id, 1)).limit(1);
  const date = todayInZone(ws?.timezone ?? "UTC", now);
  const key = backupKey("daily", date);
  try {
    // The counts are read just before the dump. A change in the seconds between shows up as a mismatch on restore, which is the safe direction.
    const fingerprint = await databaseFingerprint((text) => pool.query(text));
    const hash = createHash("sha256");
    let sizeBytes = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        sizeBytes += chunk.length;
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    const { stream, done } = dump(databaseUrl);
    await Promise.all([store.put(key, stream.pipe(meter), { contentType: "application/octet-stream" }), done]);
    if (sizeBytes === 0) throw new Error("pg_dump produced no data.");
    const sha256 = hash.digest("hex");
    const manifest: BackupManifest = { createdAt: now.toISOString(), date, sizeBytes, sha256, ...fingerprint };
    await store.put(manifestKey("daily", date), Readable.from([JSON.stringify(manifest, null, 2)]), { contentType: "application/json" });
    if (isWeeklyDay(date)) {
      await copy(store, key, backupKey("weekly", date), "application/octet-stream");
      await copy(store, manifestKey("daily", date), manifestKey("weekly", date), "application/json");
    }
    const all = [...(await store.list("daily/")), ...(await store.list("weekly/"))].map((o) => o.key);
    const expired = expiredBackups(all, date);
    for (const old of expired) await store.remove(old);
    await db
      .update(backupRuns)
      .set({ status: "ok", location: `${store.where}: ${key}`, sizeBytes, sha256, pruned: expired.length, finishedAt: new Date() })
      .where(eq(backupRuns.id, run.id));
    return { ok: true, key, sizeBytes, sha256, pruned: expired.length };
  } catch (err) {
    await store.remove(key).catch(() => undefined);
    return fail(err instanceof Error ? err.message : String(err));
  }
}

const BACKUP_HOUR = Math.min(23, Math.max(0, Number(process.env.BACKUP_HOUR ?? 2)));

/**
 * Called by the worker every few minutes. Runs the backup once per night,
 * after the backup hour in the workspace's time zone (02:00 unless BACKUP_HOUR
 * says otherwise), and at once when someone asked for one from the app. After
 * a failure it waits an hour before trying again.
 */
export async function runNightlyBackup(now: Date = new Date()): Promise<{ ran: boolean; detail: string }> {
  const [ws] = await db.select({ timezone: workspace.timezone }).from(workspace).where(eq(workspace.id, 1)).limit(1);
  if (!ws) return { ran: false, detail: "no workspace yet" };
  const { minutes, date } = localClock(now, ws.timezone);
  const requested = await db.delete(jobRuns).where(eq(jobRuns.job, "backup-request")).returning({ period: jobRuns.period });
  if (requested.length === 0) {
    if (minutes < BACKUP_HOUR * 60) return { ran: false, detail: "before the backup hour" };
    const [done] = await db.select({ job: jobRuns.job }).from(jobRuns).where(sql`${jobRuns.job} = 'nightly-backup' and ${jobRuns.period} = ${date}`).limit(1);
    if (done) return { ran: false, detail: "already done today" };
    const [last] = await db.select({ status: backupRuns.status, startedAt: backupRuns.startedAt }).from(backupRuns).orderBy(desc(backupRuns.startedAt)).limit(1);
    if (last && last.status !== "ok" && now.getTime() - last.startedAt.getTime() < 3_600_000) return { ran: false, detail: "waiting before retrying a failed backup" };
  }
  // One backup at a time, even with two workers: a session-level lock on its own connection.
  const client = await pool.connect();
  try {
    const lock = await client.query("select pg_try_advisory_lock(7300451) as locked");
    if (!lock.rows[0]?.locked) return { ran: false, detail: "another worker is backing up" };
    try {
      const result = await runBackup(now);
      if (result.ok) await db.insert(jobRuns).values({ job: "nightly-backup", period: date, detail: result.key }).onConflictDoNothing();
      return { ran: true, detail: result.ok ? `${result.key}, ${result.sizeBytes} bytes, pruned ${result.pruned}` : `failed: ${result.error}` };
    } finally {
      await client.query("select pg_advisory_unlock(7300451)");
    }
  } finally {
    client.release();
  }
}
