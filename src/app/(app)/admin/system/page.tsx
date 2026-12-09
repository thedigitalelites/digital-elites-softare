import { desc, eq, sql } from "drizzle-orm";
import type { Metadata } from "next";
import { requestBackupAction } from "@/actions/email";
import { ResultButton } from "@/components/forms";
import { UploadLimitForm } from "@/components/system-forms";
import { Editable, PageHeader, ViewOnlyNote } from "@/components/ui";
import { db } from "@/db/client";
import { backupRuns, files, jobRuns } from "@/db/schema";
import { can } from "@/lib/access";
import { requireCan } from "@/lib/auth";
import { DEFAULT_MAX_UPLOAD_MB, formatBytes } from "@/lib/files";
import { relativeTime } from "@/lib/format";
import { backupStore, fileStore } from "@/lib/storage";
import { getWorkspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Files and backups" };

export default async function SystemPage() {
  const user = await requireCan("settings");
  const canEdit = can(user, "settings", "edit");
  const [ws, runs, [usage], [heartbeat]] = await Promise.all([
    getWorkspace(),
    db.select().from(backupRuns).orderBy(desc(backupRuns.startedAt)).limit(15),
    db.select({ n: sql<number>`count(*)::int`, bytes: sql<number>`coalesce(sum(${files.size}), 0)::float` }).from(files),
    db.select({ ranAt: jobRuns.ranAt }).from(jobRuns).where(eq(jobRuns.job, "worker-heartbeat")).limit(1),
  ]);
  const storage = fileStore();
  const backups = backupStore();
  const now = new Date();
  const lastGood = runs.find((r) => r.status === "ok");
  const workerAlive = heartbeat ? now.getTime() - heartbeat.ranAt.getTime() < 5 * 60_000 : false;
  const backupLate = !lastGood || now.getTime() - lastGood.startedAt.getTime() > 36 * 3_600_000;

  return (
    <div className="max-w-5xl">
      <PageHeader title="Files and backups" description="Where attached files are kept, how large they may be, and whether last night's backup ran." />
      {canEdit ? null : <ViewOnlyNote what="these settings" />}

      <section className="mb-12" aria-labelledby="sys-worker">
        <h2 id="sys-worker" className="section-title mb-2">
          Background worker
        </h2>
        <p className={`alert ${workerAlive ? "alert-ok" : "alert-error"}`} data-worker-alive={workerAlive}>
          {workerAlive
            ? `Running. Last seen ${relativeTime(heartbeat.ranAt, now)}.`
            : heartbeat
              ? `Not running. Last seen ${relativeTime(heartbeat.ranAt, now)}. Email, reminders and backups wait until it is started again.`
              : "Never seen. Start the worker beside the app (npm run worker, or the worker service in Docker Compose): it sends email and takes the backups."}
        </p>
      </section>

      <section className="mb-12" aria-labelledby="sys-files">
        <h2 id="sys-files" className="section-title mb-2">
          File storage
        </h2>
        <p className={`alert mb-4 ${storage.ready ? "alert-ok" : "alert-error"}`}>
          {storage.ready
            ? `Files are kept in ${storage.store.where}${storage.store.driver === "local" ? ". That suits a trial; for real use, point the suite at a private bucket." : ". The bucket is private; every download uses a link that expires after five minutes."}`
            : storage.reason}
        </p>
        <p className="mb-4 text-body">
          {usage?.n ?? 0} {usage?.n === 1 ? "file" : "files"} stored, {formatBytes(Number(usage?.bytes ?? 0))} in total, counting every version.
        </p>
        <Editable when={canEdit}>
          <UploadLimitForm maxMb={ws?.maxUploadMb ?? DEFAULT_MAX_UPLOAD_MB} />
        </Editable>
      </section>

      <section aria-labelledby="sys-backups">
        <h2 id="sys-backups" className="section-title mb-2">
          Database backups
        </h2>
        <p className={`alert mb-4 ${backups.ready && !backupLate ? "alert-ok" : "alert-error"}`} data-backup-ok={backups.ready && !backupLate}>
          {!backups.ready
            ? backups.reason
            : lastGood
              ? `${backupLate ? "The last good backup is more than a day and a half old" : "Backups are running"}. Last good backup ${relativeTime(lastGood.startedAt, now)}, kept in ${backups.store.where}.`
              : `No backup has finished yet. They go to ${backups.store.where} every night.`}
        </p>
        <p className="hint mb-4 max-w-3xl">
          A backup is taken every night and kept for 30 days; Sunday&apos;s is also kept for 6 months. Attached files are not in these backups: they stay in the file
          bucket, which should have its own versioning switched on. Restoring is done from the server with <code>npm run backup:restore</code>; the README has the steps.
        </p>
        <Editable when={canEdit}>
          <div className="mb-5">
            <ResultButton action={requestBackupAction}>Back up now</ResultButton>
          </div>
        </Editable>
        {runs.length === 0 ? (
          <p className="text-muted">No backups have been attempted yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="table min-w-[48rem]" data-backup-runs>
              <thead>
                <tr>
                  <th>Started</th>
                  <th>Result</th>
                  <th className="text-right">Size</th>
                  <th>Where</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => (
                  <tr key={run.id}>
                    <td className="whitespace-nowrap">{relativeTime(run.startedAt, now)}</td>
                    <td>
                      <span className={`chip ${run.status === "ok" ? "bg-brand-soft text-ink" : run.status === "failed" ? "bg-danger-soft text-danger" : "bg-canvas text-body"}`}>
                        {run.status === "ok" ? "Done" : run.status === "failed" ? "Failed" : "Running"}
                      </span>
                      {run.error ? <span className="mt-0.5 block max-w-[26rem] text-[0.86rem] text-muted">{run.error}</span> : null}
                    </td>
                    <td className="tabular text-right">{run.sizeBytes ? formatBytes(run.sizeBytes) : ""}</td>
                    <td className="break-all text-[0.9rem] text-body">
                      {run.location}
                      {run.pruned > 0 ? <span className="block text-muted">Removed {run.pruned} old backup files.</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
