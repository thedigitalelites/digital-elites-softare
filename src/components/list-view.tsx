import { ListTree } from "lucide-react";
import Link from "next/link";
import type { TaskRow } from "@/lib/data";
import { groupTasks, sortTasks, type Group, type Sort } from "@/lib/task-views";
import { projectHref, type ProjectQuery } from "@/lib/urls";
import { DoneToggle, QuickAdd, type ListLite, type StatusLite } from "./task-controls";
import { AvatarStack, DueDate, PriorityFlag, StatusDot } from "./ui";

/**
 * Tasks under headings, one row each. Grouped by status (with a quick-add line
 * per status) unless the view asks for assignee, priority, list or type.
 */
export function ListView({
  projectId,
  projectKey,
  statuses,
  lists = [],
  types = [],
  tasks,
  query,
  today,
  listId,
  group = "status",
  sort = "manual",
}: {
  projectId: string;
  projectKey: string;
  statuses: StatusLite[];
  lists?: ListLite[];
  types?: { id: string; name: string; color?: string | null }[];
  tasks: TaskRow[];
  query: ProjectQuery;
  today: string;
  listId: string | null;
  group?: Group;
  sort?: Sort;
}) {
  const groups = groupTasks(sortTasks(tasks, sort), group, { statuses, lists, types });
  const statusOf = new Map(statuses.map((s) => [s.id, s]));
  return (
    <div className="space-y-7" data-grouped-by={group} data-sorted-by={sort}>
      {groups.length === 0 ? <p className="text-muted">No tasks match these filters.</p> : null}
      {groups.map((section) => (
        <section key={section.key} aria-label={`${section.label}, ${section.tasks.length} tasks`} data-group={section.label}>
          <h3 className="flex items-center gap-2 border-b border-line-strong pb-2 font-bold text-ink">
            {section.color ? <StatusDot color={section.color} /> : null}
            {section.label}
            <span className="tabular font-semibold text-muted">{section.tasks.length}</span>
          </h3>
          <ul>
            {section.tasks.map((task) => (
              <li key={task.id} className="flex items-center gap-3 border-b border-line py-2 pl-1 hover:bg-canvas">
                <DoneToggle taskId={task.id} done={task.done} title={task.title} />
                <span className="tabular hidden w-[4.5rem] shrink-0 text-[0.86rem] font-semibold text-muted sm:block">
                  {projectKey}-{task.number}
                </span>
                <Link
                  href={projectHref(projectId, query, { task: task.id })}
                  scroll={false}
                  className={`min-w-0 flex-1 truncate font-semibold hover:underline ${task.done ? "text-muted line-through" : "text-ink"}`}
                >
                  {task.title}
                </Link>
                {group !== "status" ? (
                  <span className="hidden items-center gap-1.5 text-[0.9rem] text-muted md:inline-flex">
                    <StatusDot color={statusOf.get(task.statusId)?.color ?? "#9ca3af"} />
                    {statusOf.get(task.statusId)?.name}
                  </span>
                ) : null}
                {task.subtaskTotal > 0 ? (
                  <span className="tabular hidden items-center gap-1 text-[0.9rem] text-muted sm:inline-flex" title="Subtasks done">
                    <ListTree size={13} aria-hidden />
                    {task.subtaskDone}/{task.subtaskTotal}
                  </span>
                ) : null}
                <span className="hidden sm:block">
                  <PriorityFlag priority={task.priority} compact />
                </span>
                <span className="w-[5.5rem] shrink-0 text-right text-[0.93rem]">
                  <DueDate date={task.dueDate} today={today} done={task.done} />
                </span>
                <span className="hidden w-24 shrink-0 justify-end text-[0.9rem] sm:flex">
                  <AvatarStack people={task.assignees} />
                </span>
              </li>
            ))}
          </ul>
          {section.statusId ? (
            <div className="py-1 pl-1">
              <QuickAdd
                projectId={projectId}
                statusId={section.statusId}
                listId={listId}
                placeholder={`Add a task to ${section.label}`}
                label={`New task in ${section.label}`}
              />
            </div>
          ) : null}
        </section>
      ))}
    </div>
  );
}
