import { desc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { db } from "@/db/client";
import { imports, users } from "@/db/schema";
import { requireCan } from "@/lib/auth";
import { relativeTime } from "@/lib/format";
import { one, type SearchParams } from "@/lib/urls";

export const metadata: Metadata = { title: "Import" };

const SOURCE: Record<string, string> = { clickup_csv: "ClickUp CSV export", clickup_json: "ClickUp JSON", clickup_api: "ClickUp API" };
const STATUS: Record<string, string> = { preview: "Previewed, not imported yet", done: "Imported", failed: "Failed" };

export default async function ImportPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireCan("settings", "edit");
  const sp = await searchParams;
  const error = one(sp.error);
  const rows = await db
    .select({ id: imports.id, source: imports.source, fileName: imports.fileName, status: imports.status, summary: imports.summary, createdAt: imports.createdAt, by: users.name })
    .from(imports)
    .leftJoin(users, eq(imports.createdBy, users.id))
    .orderBy(desc(imports.createdAt))
    .limit(50);
  const now = new Date();

  return (
    <div className="max-w-3xl">
      <PageHeader title="Import from ClickUp" description="Bring spaces, folders, lists and tasks over from ClickUp. You see a dry run first; nothing is written until you start the import." />
      {error ? (
        <p role="alert" className="alert alert-error mb-5">
          {error}
        </p>
      ) : null}

      <section className="mb-8 rounded-xl border border-line-strong p-4" aria-labelledby="file-title">
        <h2 id="file-title" className="section-title">
          From an export file
        </h2>
        <p className="hint mb-3">
          In ClickUp, open Settings, then Imports / Exports, and export the Spaces you want as CSV. A JSON file of tasks in the form ClickUp&apos;s API returns works too. Up to 25 MB and 20,000 tasks at a time.
        </p>
        <form action="/api/import/clickup" method="post" encType="multipart/form-data" className="flex flex-wrap items-end gap-3" data-import-file>
          <input type="hidden" name="mode" value="file" />
          <label className="block">
            <span className="label">Export file (.csv or .json)</span>
            <input type="file" name="file" accept=".csv,.json,text/csv,application/json" required className="input h-auto py-1.5" />
          </label>
          <button type="submit" className="btn btn-primary">
            Read the file
          </button>
        </form>
      </section>

      <section className="mb-8 rounded-xl border border-line-strong p-4" aria-labelledby="api-title">
        <h2 id="api-title" className="section-title">
          Straight from ClickUp
        </h2>
        <p className="hint mb-3">
          Paste a personal token from ClickUp (Settings, Apps). It is used once to read your workspace and is not stored. Large workspaces are quicker and more complete from a file.
        </p>
        <form action="/api/import/clickup" method="post" encType="multipart/form-data" className="space-y-3" data-import-api>
          <input type="hidden" name="mode" value="api" />
          <label className="block max-w-md">
            <span className="label">ClickUp personal token</span>
            <input type="password" name="token" autoComplete="off" className="input" placeholder="pk_…" />
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="comments" className="checkbox" />
            Also read comments (slower; the first 300 tasks)
          </label>
          <button type="submit" className="btn btn-secondary">
            Read from ClickUp
          </button>
        </form>
      </section>

      <section aria-labelledby="mapping-title" className="mb-8">
        <h2 id="mapping-title" className="section-title mb-2">
          What becomes what
        </h2>
        <ul className="list-disc space-y-1 pl-5 text-body">
          <li>A Space becomes a folder, a Folder becomes a project, and a List becomes a list. A List outside any Folder becomes a project of its own.</li>
          <li>Statuses, priorities, start and due dates, estimates, tags, subtasks, checklists and comments come across.</li>
          <li>Assignees are matched to team members by email, or by name where the export has no email. People who are not on the team here are listed in the report.</li>
          <li>Attachments stay in ClickUp and are linked from the task. Custom fields come in as text.</li>
          <li>A task imported once is skipped the next time, so an export can be imported again after adding to it.</li>
        </ul>
      </section>

      <section aria-labelledby="past-title">
        <h2 id="past-title" className="section-title mb-2">
          Imports so far
        </h2>
        {rows.length === 0 ? (
          <p className="text-muted">None yet.</p>
        ) : (
          <ul className="divide-y divide-line border-y border-line" data-import-list>
            {rows.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                <Link href={`/admin/import/${row.id}`} className="link font-semibold">
                  {row.fileName || SOURCE[row.source] || row.source}
                </Link>
                <span className="chip">{STATUS[row.status] ?? row.status}</span>
                {row.status === "done" ? (
                  <span className="text-muted">
                    {(row.summary.tasks ?? 0) + (row.summary.subtasks ?? 0)} tasks into {row.summary.projects ?? 0} new projects
                  </span>
                ) : null}
                <span className="ml-auto text-muted">
                  {row.by ?? "Someone"}, {relativeTime(row.createdAt, now)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
