"use client";

import Link from "next/link";
import { updateTaskAction, type TaskPatch } from "@/actions/tasks";
import type { Priority } from "@/db/schema";
import type { TaskRow } from "@/lib/data";
import { formatMinutes } from "@/lib/format";
import { projectHref, type ProjectQuery } from "@/lib/urls";
import { useServerAction } from "./forms";
import type { ListLite, StatusLite } from "./task-controls";
import { AvatarStack, PRIORITY_LABEL } from "./ui";

const PRIORITIES: Priority[] = ["urgent", "high", "normal", "low"];

/** Spreadsheet-style grid: status, priority and dates are edited in place. */
export function TableView({
  projectId,
  projectKey,
  statuses,
  lists,
  tasks,
  query,
  today,
}: {
  projectId: string;
  projectKey: string;
  statuses: StatusLite[];
  lists: ListLite[];
  tasks: TaskRow[];
  query: ProjectQuery;
  today: string;
}) {
  const { pending, result, run } = useServerAction();
  const save = (taskId: string, patch: TaskPatch) => run(() => updateTaskAction(taskId, patch));
  const listName = new Map(lists.map((l) => [l.id, l.name]));

  return (
    <div>
      <p className="mb-2 h-5 text-[0.9rem]" aria-live="polite">
        {pending ? (
          <span className="text-muted">Saving…</span>
        ) : result.error ? (
          <span role="alert" className="text-danger">
            {result.error}
          </span>
        ) : null}
      </p>
      <div className="overflow-x-auto">
        <table className="table min-w-[56rem]">
          <thead>
            <tr>
              <th className="w-20">ID</th>
              <th>Task</th>
              <th className="w-40">Status</th>
              <th className="w-32">Priority</th>
              <th className="w-36">Assignees</th>
              <th className="w-36">Start</th>
              <th className="w-36">Due</th>
              <th className="w-24 text-right">Estimate</th>
              {lists.length > 1 ? <th className="w-32">List</th> : null}
            </tr>
          </thead>
          <tbody>
            {tasks.map((task) => (
              <tr key={task.id}>
                <td className="tabular font-semibold text-muted">
                  {projectKey}-{task.number}
                </td>
                <td>
                  <Link
                    href={projectHref(projectId, query, { task: task.id })}
                    scroll={false}
                    className={`font-semibold hover:underline ${task.done ? "text-muted line-through" : "text-ink"}`}
                  >
                    {task.title}
                  </Link>
                </td>
                <td>
                  <select
                    aria-label={`Status of ${task.title}`}
                    className="quiet-control"
                    key={task.statusId}
                    defaultValue={task.statusId}
                    onChange={(e) => save(task.id, { statusId: e.target.value })}
                  >
                    {statuses.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <select
                    aria-label={`Priority of ${task.title}`}
                    className="quiet-control"
                    key={task.priority}
                    defaultValue={task.priority}
                    onChange={(e) => save(task.id, { priority: e.target.value as Priority })}
                  >
                    {PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {PRIORITY_LABEL[p]}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <AvatarStack people={task.assignees} />
                </td>
                <td>
                  <input
                    type="date"
                    aria-label={`Start date of ${task.title}`}
                    className="quiet-control tabular"
                    key={task.startDate ?? "none"}
                    defaultValue={task.startDate ?? ""}
                    onChange={(e) => save(task.id, { startDate: e.target.value || null })}
                  />
                </td>
                <td>
                  <input
                    type="date"
                    aria-label={`Due date of ${task.title}`}
                    className={`quiet-control tabular ${
                      task.dueDate && task.dueDate < today && !task.done ? "font-semibold text-danger" : ""
                    }`}
                    key={task.dueDate ?? "none"}
                    defaultValue={task.dueDate ?? ""}
                    onChange={(e) => save(task.id, { dueDate: e.target.value || null })}
                  />
                </td>
                <td className="tabular text-right text-body">
                  {task.estimateMinutes ? formatMinutes(task.estimateMinutes) : <span className="text-faint">None</span>}
                </td>
                {lists.length > 1 ? (
                  <td className="text-body">{task.listId ? listName.get(task.listId) : <span className="text-faint">None</span>}</td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
