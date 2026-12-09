import { CustomFieldsCard } from "@/components/custom-fields-card";
import { templateOptions } from "@/lib/template-data";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteListAction, deleteStatusAction, setProjectArchivedAction } from "@/actions/projects";
import { ActionButton, ConfirmButton } from "@/components/forms";
import { ListAddForm, ProjectSettingsForm, StatusAddForm, StatusEditForm, TasksFromTemplateForm } from "@/components/project-forms";
import { Editable, PageHeader, ViewOnlyNote } from "@/components/ui";
import { can } from "@/lib/access";
import { requireCan } from "@/lib/auth";
import { getProject, getProjectMeta, listClients, listStaff } from "@/lib/data";
import { isUuid } from "@/lib/urls";
import { MembersPicker, ProjectFieldForm, ProjectPlaceForm, QaToggle } from "@/components/project-extras";
import { removeProjectFieldAction } from "@/actions/project-extras";
import { ArchiveTaskButton } from "@/components/task-extras";
import { listArchivedTasks, listFolders, listProjectFields, listProjectMembers } from "@/lib/project-data";

export const metadata: Metadata = { title: "Project settings" };

export default async function ProjectSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireCan("projects");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const project = await getProject(user, id);
  if (!project) notFound();
  const [meta, clients, staff, taskTemplates, folders, members, archivedTasks, projectFields] = await Promise.all([
    getProjectMeta(id),
    listClients(),
    listStaff(),
    templateOptions("task_list"),
    listFolders(),
    listProjectMembers(id),
    listArchivedTasks(id),
    listProjectFields(id),
  ]);

  return (
    <div className="max-w-3xl">
      {can(user, "projects", "edit") ? null : <ViewOnlyNote what="this project" />}
      <Editable when={can(user, "projects", "edit")}>
      <p className="mb-2">
        <Link href={`/projects/${id}`} className="link">
          Back to {project.name}
        </Link>
      </p>
      <PageHeader title="Project settings" description={`${project.name}, key ${project.key}`} />

      <section className="mb-10" aria-labelledby="details-title">
        <h2 id="details-title" className="section-title mb-3">
          Details and sharing
        </h2>
        <ProjectSettingsForm
          project={{
            id: project.id,
            name: project.name,
            description: project.description,
            status: project.status,
            clientId: project.clientId,
            startDate: project.startDate,
            dueDate: project.dueDate,
            budgetMinutes: project.budgetMinutes,
            clientVisible: project.clientVisible,
            leadId: project.leadId,
          }}
          clients={clients.map((c) => ({ id: c.id, name: c.name }))}
          staff={staff}
        />
      </section>

      <section className="mb-10" aria-labelledby="team-title">
        <h2 id="team-title" className="section-title">
          Folder, privacy and team
        </h2>
        <p className="hint mb-3">The team is who works on the project. On a private project it is also who can see it.</p>
        <ProjectPlaceForm projectId={id} folderId={project.folderId} isPrivate={project.isPrivate} folders={folders} />
        <div className="mt-5">
          <p className="label">Team</p>
          <MembersPicker projectId={id} staff={staff} members={members.map((m) => ({ id: m.id, role: m.role }))} />
        </div>
      </section>

      <section className="mb-10" aria-labelledby="qa-settings-title">
        <h2 id="qa-settings-title" className="section-title">
          QA
        </h2>
        <p className="hint mb-3">
          With QA on, a task goes To do, In progress, Ready for QA, then Changes needed or Approved, and only then Done. The reviewer is the project lead
          {project.leadId ? "" : " (none is set yet: choose one above)"}, unless the task&apos;s type names someone else. Reviewers and QA checklists per type are under Automation, Custom fields.
        </p>
        {can(user, "projects", "delete") ? <QaToggle projectId={id} required={project.qaRequired} /> : <p className="text-muted">{project.qaRequired ? "QA is on." : "QA is off."} A project lead can change this.</p>}
      </section>

      <div className="mb-10 empty:hidden">
        <CustomFieldsCard user={user} entity="project" recordId={id} canEdit={project.archivedAt === null} />
      </div>

      <section className="mb-10" aria-labelledby="task-fields-title" data-project-fields>
        <h2 id="task-fields-title" className="section-title">
          Task fields for this project
        </h2>
        <p className="hint mb-3">Extra fields that only this project&apos;s tasks have. Fields every task has are under Automation, Custom fields.</p>
        {projectFields.length > 0 ? (
          <ul className="mb-4 divide-y divide-line border-y border-line">
            {projectFields.map((field) => (
              <li key={field.id} className="flex items-center justify-between gap-3 py-2">
                <span>
                  <span className="font-semibold text-ink">{field.label}</span> <span className="text-muted">{field.type}</span>
                </span>
                {can(user, "projects", "delete") ? (
                  <ConfirmButton action={removeProjectFieldAction.bind(null, field.id)} label="Remove" confirmLabel="Confirm remove" className="btn btn-ghost btn-sm text-danger" />
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        {can(user, "projects", "delete") && project.archivedAt === null ? <ProjectFieldForm projectId={id} /> : null}
      </section>

      {taskTemplates.length > 0 && can(user, "projects", "create") && project.archivedAt === null ? (
        <section className="mb-10" aria-labelledby="tft-title">
          <h2 id="tft-title" className="section-title">
            Add tasks from a template
          </h2>
          <p className="hint mb-3">Adds every task in the template to this project. Due dates are counted from today. Templates are kept under Automation, Templates.</p>
          <TasksFromTemplateForm projectId={id} templates={taskTemplates} />
        </section>
      ) : null}

      <section className="mb-10" aria-labelledby="statuses-title">
        <h2 id="statuses-title" className="section-title">
          Statuses
        </h2>
        <p className="hint mb-3">
          The columns of the board, in order. What a status counts as decides whether its tasks are open or done.
        </p>
        <ul className="space-y-3">
          {meta.statuses.map((status) => (
            <li key={status.id} className="rounded-lg border border-line p-3">
              <StatusEditForm status={{ id: status.id, name: status.name, category: status.category, color: status.color }} />
              <div className="mt-2">
                <ConfirmButton
                  action={deleteStatusAction.bind(null, status.id)}
                  label="Delete status"
                  confirmLabel="Confirm delete"
                  className="btn btn-ghost btn-sm text-danger"
                />
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-4 rounded-lg border border-dashed border-line-strong p-3">
          <StatusAddForm projectId={id} />
        </div>
      </section>

      <section className="mb-10" aria-labelledby="lists-title">
        <h2 id="lists-title" className="section-title">
          Lists
        </h2>
        <p className="hint mb-3">Lists split a project into phases or workstreams. Views can be filtered to one list.</p>
        <ul className="mb-4 divide-y divide-line border-y border-line">
          {meta.lists.map((list) => (
            <li key={list.id} className="flex items-center justify-between gap-3 py-2">
              <span className="font-semibold text-ink">{list.name}</span>
              <ConfirmButton
                action={deleteListAction.bind(null, list.id)}
                label="Delete list"
                confirmLabel="Delete; tasks stay in the project"
                className="btn btn-ghost btn-sm text-danger"
              />
            </li>
          ))}
          {meta.lists.length === 0 ? <li className="py-2 text-muted">No lists. Tasks sit directly in the project.</li> : null}
        </ul>
        <ListAddForm projectId={id} />
      </section>

      {archivedTasks.length > 0 ? (
        <section className="mb-10" aria-labelledby="archived-tasks-title" data-archived-tasks>
          <h2 id="archived-tasks-title" className="section-title">
            Archived tasks
          </h2>
          <p className="hint mb-3">Archived tasks are out of every view. Restoring one brings it back with its subtasks.</p>
          <ul className="divide-y divide-line border-y border-line">
            {archivedTasks.map((task) => (
              <li key={task.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span>
                  <span className="tabular mr-2 font-semibold text-muted">
                    {project.key}-{task.number}
                  </span>
                  <span className="font-semibold text-ink">{task.title}</span>
                </span>
                <ArchiveTaskButton taskId={task.id} archived />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {can(user, "projects", "delete") ? (
        <section aria-labelledby="archive-title" className="rounded-xl border border-line-strong p-4">
          <h2 id="archive-title" className="section-title">
            {project.archivedAt ? "Restore project" : "Archive project"}
          </h2>
          <p className="hint mb-3">
            {project.archivedAt
              ? "Restoring makes the project editable again and returns it to the project list."
              : "Archiving hides the project from lists and the client portal and makes it read-only. Nothing is deleted."}
          </p>
          {project.archivedAt ? (
            <ActionButton action={setProjectArchivedAction.bind(null, id, false)} pendingLabel="Restoring…">
              Restore project
            </ActionButton>
          ) : (
            <ConfirmButton
              action={setProjectArchivedAction.bind(null, id, true)}
              label="Archive project"
              confirmLabel="Confirm archive"
            />
          )}
        </section>
      ) : null}
      </Editable>
    </div>
  );
}
