import type { Metadata } from "next";
import Link from "next/link";
import { deleteFolderAction } from "@/actions/project-extras";
import { ConfirmButton } from "@/components/forms";
import { FolderForm } from "@/components/project-extras";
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

  // Folders in their own order, then the projects that are in none.
  const groups = [
    ...folders.map((f) => ({ id: f.id as string | null, name: f.name, projects: projects.filter((p) => p.folderId === f.id) })),
    { id: null, name: "No folder", projects: projects.filter((p) => !p.folderId || !folders.some((f) => f.id === p.folderId)) },
  ].filter((g) => g.projects.length > 0);
  const canLead = can(user, "projects", "delete");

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

      {canLead ? (
        <details className="mb-6 rounded-xl border border-line-strong" data-folders>
          <summary className="cursor-pointer px-4 py-3 font-bold text-ink">Folders</summary>
          <div className="max-w-2xl border-t border-line px-4 py-4">
            <p className="hint mb-3">Folders group projects, for example Client Delivery, Internal, Marketing and Sales. A project&apos;s folder is set in its settings.</p>
            <ul className="mb-4 divide-y divide-line border-y border-line">
              {folders.map((folder) => (
                <li key={folder.id} className="flex items-center justify-between gap-3 py-2">
                  <span className="font-semibold text-ink">
                    {folder.name} <span className="tabular font-semibold text-muted">{projects.filter((p) => p.folderId === folder.id).length}</span>
                  </span>
                  <ConfirmButton action={deleteFolderAction.bind(null, folder.id)} label="Delete folder" confirmLabel="Delete; projects stay" className="btn btn-ghost btn-sm text-danger" />
                </li>
              ))}
            </ul>
            <FolderForm />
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
            {groups.map((group) => (
            <tbody key={group.id ?? "none"} data-folder={group.name}>
              {folders.length > 0 ? (
                <tr>
                  <th colSpan={5} scope="colgroup" className="bg-canvas py-1.5 text-left font-bold text-ink">
                    {group.name} <span className="tabular font-semibold text-muted">{group.projects.length}</span>
                  </th>
                </tr>
              ) : null}
              {group.projects.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link href={`/projects/${p.id}`} className="font-bold text-ink hover:underline">
                      {p.name}
                    </Link>
                    <span className="tabular ml-2 text-[0.86rem] font-semibold text-muted">{p.key}</span>
                    {p.archivedAt ? <span className="chip ml-2">Archived</span> : null}
                    {p.isPrivate ? <span className="chip ml-2">Private</span> : null}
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
            ))}
          </table>
        </div>
      )}
    </>
  );
}
