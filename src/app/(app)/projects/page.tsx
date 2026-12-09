import type { Metadata } from "next";
import Link from "next/link";
import { ProjectCreateForm } from "@/components/project-forms";
import { DueDate, EmptyState, PageHeader, Progress, ProjectStatusPill } from "@/components/ui";
import { requireCan } from "@/lib/auth";
import { listClients, listProjects, listStaff } from "@/lib/data";
import { listFolders, projectTemplateOptions } from "@/lib/project-data";
import { one, type SearchParams } from "@/lib/urls";
import { getToday } from "@/lib/workspace";
import { can } from "@/lib/access";

export const metadata: Metadata = { title: "Projects" };

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireCan("projects");
  const sp = await searchParams;
  const showArchived = one(sp.archived) === "1";
  const [projects, clients, { today }, projectTemplates, staff, folders] = await Promise.all([
    listProjects(user, { includeArchived: showArchived }),
    listClients(),
    getToday(),
    projectTemplateOptions(user),
    listStaff(),
    listFolders(),
  ]);

  return (
    <>
      <PageHeader title="Projects" description="Every project the team is running, with its progress and due date.">
        <Link href={showArchived ? "/projects" : "/projects?archived=1"} className="btn btn-ghost">
          {showArchived ? "Hide archived" : "Show archived"}
        </Link>
      </PageHeader>

      {can(user, "projects", "create") ? (
        <details className="mb-6 rounded-xl border border-line-strong" open={projects.length === 0}>
          <summary className="cursor-pointer px-4 py-3 font-bold text-ink">Create a project</summary>
          <div className="max-w-2xl border-t border-line px-4 py-4">
            <ProjectCreateForm clients={clients.map((c) => ({ id: c.id, name: c.name }))} templates={projectTemplates} staff={staff} folders={folders} today={today} />
          </div>
        </details>
      ) : null}

      {projects.length === 0 ? (
        <EmptyState title="No projects yet">
          Create the first one above. Each project gets its own statuses, lists and task numbers.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="table min-w-[44rem]">
            <thead>
              <tr>
                <th>Project</th>
                <th>Client</th>
                <th>Status</th>
                <th>Tasks done</th>
                <th>Due</th>
              </tr>
            </thead>
            <tbody>
              {projects.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link href={`/projects/${p.id}`} className="font-bold text-ink hover:underline">
                      {p.name}
                    </Link>
                    <span className="tabular ml-2 text-[0.86rem] font-semibold text-muted">{p.key}</span>
                    {p.archivedAt ? <span className="chip ml-2">Archived</span> : null}
                  </td>
                  <td>
                    {p.clientId ? (
                      <Link href={`/clients/${p.clientId}`} className="hover:underline">
                        {p.clientName}
                      </Link>
                    ) : (
                      <span className="text-faint">Internal</span>
                    )}
                  </td>
                  <td>
                    <ProjectStatusPill status={p.status} />
                  </td>
                  <td>
                    <Progress done={p.done} total={p.total} label="tasks done" />
                  </td>
                  <td>
                    <DueDate date={p.dueDate} today={today} done={p.status === "completed"} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
