import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { discardImportAction, runImportAction } from "@/actions/import";
import { ConfirmButton, ResultButton } from "@/components/forms";
import { PageHeader } from "@/components/ui";
import { db } from "@/db/client";
import { imports } from "@/db/schema";
import { requireCan } from "@/lib/auth";
import { planImport, type CuExport, type ReportLine } from "@/lib/clickup";
import { importContext } from "@/lib/ops/import";
import { isUuid } from "@/lib/urls";

export const metadata: Metadata = { title: "Import" };

const LABEL: Record<string, string> = {
  folders: "Folders (from Spaces)",
  projects: "New projects",
  lists: "Lists",
  tasks: "Tasks",
  subtasks: "Subtasks",
  comments: "Comments",
  checklistLines: "Checklist lines",
  tags: "Tags",
  peopleMatched: "People matched to the team",
  peopleNotMatched: "People not on the team here",
  alreadyImported: "Tasks imported before (skipped)",
  skipped: "Tasks that could not be imported",
};
const ORDER = Object.keys(LABEL);
const CATEGORY: Record<string, string> = { todo: "not started", in_progress: "in progress", done: "done" };

function Report({ lines }: { lines: ReportLine[] }) {
  if (lines.length === 0) return <p className="text-muted">Nothing was skipped or changed on the way in.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="table min-w-[36rem]" data-import-report>
        <thead>
          <tr>
            <th>What</th>
            <th>Which</th>
            <th>Why</th>
          </tr>
        </thead>
        <tbody>
          {lines.slice(0, 500).map((line, index) => (
            <tr key={index}>
              <td className="capitalize">{line.kind}</td>
              <td className="font-semibold text-ink">{line.item}</td>
              <td>{line.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {lines.length > 500 ? <p className="hint mt-2">Showing the first 500 of {lines.length} lines. The CSV has them all.</p> : null}
    </div>
  );
}

function Counts({ summary }: { summary: Record<string, number> }) {
  return (
    <dl className="grid max-w-xl grid-cols-[1fr_auto] gap-x-6 gap-y-1" data-import-summary>
      {ORDER.filter((key) => summary[key] !== undefined && (summary[key] > 0 || ["tasks", "projects"].includes(key))).map((key) => (
        <div key={key} className="contents">
          <dt className="text-body">{LABEL[key]}</dt>
          <dd className="tabular text-right font-bold text-ink" data-count={key}>
            {summary[key]}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export default async function ImportDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireCan("settings", "edit");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [row] = await db.select().from(imports).where(eq(imports.id, id)).limit(1);
  if (!row) notFound();

  if (row.status !== "preview") {
    return (
      <div className="max-w-4xl">
        <p className="mb-2">
          <Link href="/admin/import" className="link">
            Back to imports
          </Link>
        </p>
        <PageHeader title={row.status === "done" ? "Import finished" : "Import failed"} description={row.fileName || "ClickUp"}>
          <a href={`/admin/import/${id}/report`} className="btn btn-secondary">
            Download the report (CSV)
          </a>
        </PageHeader>
        {row.status === "done" ? (
          <section className="mb-8">
            <h2 className="section-title mb-2">What was imported</h2>
            <Counts summary={row.summary} />
            <p className="mt-3">
              <Link href="/projects" className="link">
                Open the projects
              </Link>
            </p>
          </section>
        ) : null}
        <section>
          <h2 className="section-title mb-2">{row.status === "done" ? "Skipped or changed on the way in" : "What went wrong"}</h2>
          <Report lines={row.report} />
        </section>
      </div>
    );
  }

  const source = row.snapshot as CuExport;
  const plan = planImport(source, await importContext());
  const total = plan.summary.tasks + plan.summary.subtasks;

  return (
    <div className="max-w-4xl" data-import-preview>
      <p className="mb-2">
        <Link href="/admin/import" className="link">
          Back to imports
        </Link>
      </p>
      <PageHeader title="Dry run" description={`${row.fileName || "ClickUp"}: this is what the import would do. Nothing has been written yet.`} />

      <section className="mb-8">
        <h2 className="section-title mb-2">What would be imported</h2>
        <Counts summary={plan.summary} />
      </section>

      <section className="mb-8">
        <h2 className="section-title mb-2">Projects</h2>
        <div className="overflow-x-auto">
          <table className="table min-w-[44rem]" data-import-projects>
            <thead>
              <tr>
                <th>Project</th>
                <th>Folder</th>
                <th>Lists</th>
                <th>Statuses</th>
                <th>Tasks</th>
              </tr>
            </thead>
            <tbody>
              {plan.projects.map((project) => (
                <tr key={project.ref}>
                  <td>
                    <span className="font-bold text-ink">{project.name}</span>{" "}
                    {project.exists ? <span className="chip ml-2">Already here: new tasks join it</span> : <span className="tabular ml-2 font-semibold text-muted">{project.key}</span>}
                  </td>
                  <td>{project.folder}</td>
                  <td>{project.lists.join(", ")}</td>
                  <td>{project.statuses.map((s) => `${s.name} (${CATEGORY[s.category]})`).join(", ")}</td>
                  <td className="tabular">{plan.tasks.filter((t) => t.projectRef === project.ref).length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mb-8">
        <h2 className="section-title mb-2">Skipped or changed on the way in</h2>
        <Report lines={plan.report} />
      </section>

      <div className="flex flex-wrap items-start gap-3 rounded-xl border border-line-strong p-4">
        {total > 0 ? (
          <ResultButton action={runImportAction.bind(null, id)} className="btn btn-primary" confirmLabel={`Confirm: import ${total} tasks`}>
            Import {total} task{total === 1 ? "" : "s"}
          </ResultButton>
        ) : (
          <p className="text-muted">There is nothing new to import from this export.</p>
        )}
        <ConfirmButton action={discardImportAction.bind(null, id)} label="Discard this dry run" confirmLabel="Confirm discard" className="btn btn-ghost" />
      </div>
    </div>
  );
}
