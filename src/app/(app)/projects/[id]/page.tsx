import { CalendarDays, GanttChart, KanbanSquare, LayoutList, Table2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Board } from "@/components/board";
import { CalendarView } from "@/components/calendar-view";
import { GanttView } from "@/components/gantt-view";
import { ListView } from "@/components/list-view";
import { TableView } from "@/components/table-view";
import { FilterBar } from "@/components/task-controls";
import { TaskPanel } from "@/components/task-panel";
import { ViewOptions } from "@/components/view-options";
import { DueDate, Editable, Progress, ProjectStatusPill } from "@/components/ui";
import { priorityEnum, type Priority } from "@/db/schema";
import { requireCan } from "@/lib/auth";
import { getProject, getProjectMeta, getProjectTrackedMinutes, listStaff, listTasks } from "@/lib/data";
import { formatMinutes } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { listProjectTagNames, listSavedViews, listTaskTypes } from "@/lib/project-data";
import { readColumns, readGroup, readSort } from "@/lib/task-views";
import {
  PROJECT_VIEWS,
  isUuid,
  projectHref,
  readProjectQuery,
  type ProjectView,
  type SearchParams,
} from "@/lib/urls";
import { getToday, getWorkspace } from "@/lib/workspace";
import { can } from "@/lib/access";
import { Attachments, DriveLink } from "@/components/attachments";

export const metadata: Metadata = { title: "Project" };

const VIEW_META: Record<ProjectView, { label: string; icon: typeof LayoutList }> = {
  list: { label: "List", icon: LayoutList },
  board: { label: "Board", icon: KanbanSquare },
  table: { label: "Table", icon: Table2 },
  calendar: { label: "Calendar", icon: CalendarDays },
  gantt: { label: "Timeline", icon: GanttChart },
};

export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const user = await requireCan("projects");
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!isUuid(id)) notFound();
  const project = await getProject(user, id);
  if (!project) notFound();

  const query = readProjectQuery(sp);
  const view: ProjectView = PROJECT_VIEWS.includes(query.view as ProjectView) ? (query.view as ProjectView) : "list";
  const listId = isUuid(query.list) ? query.list : null;

  const [meta, staff, { today, weekStartsOn }, tracked, types, savedViews, tagNames, tasks] = await Promise.all([
    getProjectMeta(id),
    listStaff(),
    getToday(),
    getProjectTrackedMinutes(id),
    listTaskTypes(),
    listSavedViews(user, id),
    listProjectTagNames(id),
    listTasks(id, {
      assigneeId: isUuid(query.assignee) ? query.assignee : undefined,
      priority: priorityEnum.enumValues.includes(query.priority as Priority) ? (query.priority as Priority) : undefined,
      listId: listId ?? undefined,
      typeId: isUuid(query.type) ? query.type : undefined,
      tag: query.tag,
      q: query.q,
    }),
  ]);

  const statuses = meta.statuses.map((s) => ({ id: s.id, name: s.name, color: s.color }));
  const lists = meta.lists.map((l) => ({ id: l.id, name: l.name }));
  const done = tasks.filter((t) => t.done).length;
  const filtered = Boolean(query.assignee || query.priority || query.list || query.type || query.tag || query.q);
  const overBudget = project.budgetMinutes !== null && tracked > project.budgetMinutes;
  const currency = (await getWorkspace())?.currency ?? "USD";
  const canEdit = can(user, "projects", "edit");
  const typeNames = types.map((t) => ({ id: t.id, name: t.name, color: t.color }));

  return (
    <>
      {project.archivedAt ? (
        <p className="alert alert-error mb-4">
          This project is archived and read-only. An admin can restore it from the project settings.
        </p>
      ) : null}

      <header className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-muted">
            {project.clientId ? (
              <Link href={`/clients/${project.clientId}`} className="hover:underline">
                {project.clientName}
              </Link>
            ) : (
              "Internal project"
            )}
          </p>
          <h1 className="page-title">{project.name}</h1>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-2">
            <span className="chip tabular">{project.key}</span>
            <ProjectStatusPill status={project.status} />
            <span className="inline-flex items-center gap-1.5 text-muted">
              Due <DueDate date={project.dueDate} today={today} done={project.status === "completed"} />
            </span>
            <span className="inline-flex items-center gap-2 text-muted">
              {filtered ? "Matching tasks" : "Tasks"} <Progress done={done} total={tasks.length} label="tasks done" />
            </span>
            <span className={`tabular ${overBudget ? "font-semibold text-danger" : "text-muted"}`}>
              {formatMinutes(tracked)} tracked
              {project.budgetMinutes !== null ? ` of ${formatMinutes(project.budgetMinutes)} budget` : ""}
            </span>
            {project.contractValue !== null ? (
              <span className="tabular text-muted">Contract value {formatMoney(project.contractValue, currency)}</span>
            ) : null}
            {project.clientVisible ? <span className="chip bg-brand-soft text-ink">Shared with client</span> : null}
            {project.isPrivate ? <span className="chip">Private</span> : null}
            {project.qaRequired ? <span className="chip">QA required</span> : null}
          </div>
        </div>
        <Link href={`/projects/${id}/settings`} className="btn btn-secondary">
          Project settings
        </Link>
      </header>

      <details className="mb-5 rounded-xl border border-line-strong" data-project-files>
        <summary className="cursor-pointer px-4 py-2.5 font-bold text-ink">Project files{project.driveUrl ? " and Drive folder" : ""}</summary>
        <div className="border-t border-line px-4 py-4">
          <Attachments user={user} entity="project" entityId={id} />
          <DriveLink kind="project" id={id} url={project.driveUrl} canEdit={canEdit && !project.archivedAt} />
        </div>
      </details>

      <div className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-b border-line">
        <nav aria-label="Views" className="flex gap-1">
          {PROJECT_VIEWS.map((v) => {
            const Icon = VIEW_META[v].icon;
            const active = v === view;
            return (
              <Link
                key={v}
                href={projectHref(id, query, { view: v === "list" ? null : v, task: null })}
                scroll={false}
                aria-current={active ? "page" : undefined}
                className={`-mb-px flex items-center gap-1.5 border-b-[3px] px-3 pb-2 pt-1 font-bold ${
                  active ? "border-brand text-ink" : "border-transparent text-muted hover:text-ink"
                }`}
              >
                <Icon size={15} aria-hidden />
                {VIEW_META[v].label}
              </Link>
            );
          })}
        </nav>
        <div className="pb-2">
          <FilterBar projectId={id} query={query} staff={staff} lists={lists} types={typeNames} tags={tagNames} currentUserId={user.id} />
        </div>
      </div>

      <div className="mb-4 flex justify-end">
        <ViewOptions
          projectId={id}
          query={query}
          view={view}
          savedViews={savedViews}
          currentUserId={user.id}
          canShare={canEdit}
          canRemoveAny={can(user, "projects", "delete")}
        />
      </div>

      <Editable when={canEdit}>
        {view === "list" ? (
          <ListView
            projectId={id}
            projectKey={project.key}
            statuses={statuses}
            lists={lists}
            types={typeNames}
            tasks={tasks}
            query={query}
            today={today}
            listId={listId}
            group={readGroup(query.group)}
            sort={readSort(query.sort)}
          />
        ) : null}
        {view === "board" ? (
          <Board projectId={id} projectKey={project.key} statuses={statuses} tasks={tasks} query={query} today={today} listId={listId} readOnly={!canEdit} />
        ) : null}
        {view === "table" ? (
          <TableView
            projectId={id}
            projectKey={project.key}
            statuses={statuses}
            lists={lists}
            types={typeNames}
            staff={staff}
            tasks={tasks}
            query={query}
            today={today}
            sort={readSort(query.sort)}
            columns={readColumns(query.cols)}
            readOnly={!canEdit || project.archivedAt !== null}
          />
        ) : null}
        {view === "calendar" ? (
          <CalendarView projectId={id} statuses={statuses} tasks={tasks} query={query} today={today} weekStartsOn={weekStartsOn} />
        ) : null}
        {view === "gantt" ? (
          <GanttView projectId={id} projectKey={project.key} statuses={statuses} tasks={tasks} query={query} today={today} readOnly={!canEdit || project.archivedAt !== null} />
        ) : null}

        {isUuid(query.task) ? (
          <TaskPanel
            user={user}
            projectId={id}
            taskId={query.task}
            query={query}
            statuses={meta.statuses}
            lists={meta.lists}
            projectShared={project.clientVisible}
            today={today}
            qaRequired={project.qaRequired}
          />
        ) : null}
      </Editable>
    </>
  );
}
