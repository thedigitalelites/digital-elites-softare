"use client";

import Link from "next/link";
import { useState } from "react";
import { bulkUpdateTasksAction } from "@/actions/project-extras";
import { updateTaskAction, type TaskPatch } from "@/actions/tasks";
import type { Priority } from "@/db/schema";
import type { TaskRow } from "@/lib/data";
import { formatMinutes } from "@/lib/format";
import { sortTasks, type Sort, type TableColumn } from "@/lib/task-views";
import { projectHref, type ProjectQuery } from "@/lib/urls";
import { useServerAction } from "./forms";
import type { ListLite, PersonLite, StatusLite } from "./task-controls";
import { AvatarStack, PRIORITY_LABEL } from "./ui";

const PRIORITIES: Priority[] = ["urgent", "high", "normal", "low"];
const DEFAULT_COLUMNS: TableColumn[] = ["start", "estimate"];

/**
 * Spreadsheet-style grid: status, priority and dates are edited in place.
 * Ticking rows opens a bar that changes all of them at once.
 */
export function TableView({
  projectId,
  projectKey,
  statuses,
  lists,
  types = [],
  staff = [],
  tasks,
  query,
  today,
  sort = "manual",
  columns = DEFAULT_COLUMNS,
  readOnly = false,
}: {
  projectId: string;
  projectKey: string;
  statuses: StatusLite[];
  lists: ListLite[];
  types?: { id: string; name: string }[];
  staff?: PersonLite[];
  tasks: TaskRow[];
  query: ProjectQuery;
  today: string;
  sort?: Sort;
  columns?: TableColumn[];
  readOnly?: boolean;
}) {
  const { pending, result, run } = useServerAction();
  const save = (taskId: string, patch: TaskPatch) => run(() => updateTaskAction(taskId, patch));
  const listName = new Map(lists.map((l) => [l.id, l.name]));
  const typeName = new Map(types.map((t) => [t.id, t.name]));
  const rows = sortTasks(tasks, sort);
  const shows = (column: TableColumn) => columns.includes(column);

  // Only tasks still on screen count as ticked, so a filter change cannot leave hidden rows selected.
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const selected = rows.filter((t) => ticked.has(t.id)).map((t) => t.id);
  const allTicked = rows.length > 0 && selected.length === rows.length;
  const toggle = (id: string, on: boolean) =>
    setTicked((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <div>
      {selected.length > 0 ? (
        <BulkBar
          count={selected.length}
          statuses={statuses}
          staff={staff}
          pending={pending}
          onApply={(change) => run(() => bulkUpdateTasksAction(selected, change), () => setTicked(new Set()))}
          onClear={() => setTicked(new Set())}
        />
      ) : null}
      <p className="mb-2 min-h-5 text-[0.9rem]" aria-live="polite" data-table-message>
        {pending ? (
          <span className="text-muted">Saving…</span>
        ) : result.error ? (
          <span role="alert" className="text-danger">
            {result.error}
          </span>
        ) : result.ok ? (
          <span className="text-muted">{result.ok}</span>
        ) : null}
      </p>
      <div className="overflow-x-auto">
        <table className="table min-w-[56rem]">
          <thead>
            <tr>
              {readOnly ? null : (
                <th className="w-9">
                  <input
                    type="checkbox"
                    aria-label="Tick every task shown"
                    checked={allTicked}
                    onChange={(e) => setTicked(e.target.checked ? new Set(rows.map((t) => t.id)) : new Set())}
                  />
                </th>
              )}
              <th className="w-20">ID</th>
              <th>Task</th>
              <th className="w-40">Status</th>
              <th className="w-32">Priority</th>
              <th className="w-36">Assignees</th>
              {shows("start") ? <th className="w-36">Start</th> : null}
              <th className="w-36">Due</th>
              {shows("estimate") ? <th className="w-24 text-right">Estimate</th> : null}
              {shows("list") ? <th className="w-32">List</th> : null}
              {shows("type") ? <th className="w-32">Type</th> : null}
              {shows("tags") ? <th className="w-40">Tags</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((task) => (
              <tr key={task.id} data-task-row={task.id}>
                {readOnly ? null : (
                  <td>
                    <input type="checkbox" aria-label={`Tick ${task.title}`} checked={ticked.has(task.id)} onChange={(e) => toggle(task.id, e.target.checked)} />
                  </td>
                )}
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
                {shows("start") ? (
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
                ) : null}
                <td>
                  <input
                    type="date"
                    aria-label={`Due date of ${task.title}`}
                    className={`quiet-control tabular ${task.dueDate && task.dueDate < today && !task.done ? "font-semibold text-danger" : ""}`}
                    key={task.dueDate ?? "none"}
                    defaultValue={task.dueDate ?? ""}
                    onChange={(e) => save(task.id, { dueDate: e.target.value || null })}
                  />
                </td>
                {shows("estimate") ? (
                  <td className="tabular text-right text-body">
                    {task.estimateMinutes ? formatMinutes(task.estimateMinutes) : <span className="text-faint">None</span>}
                  </td>
                ) : null}
                {shows("list") ? (
                  <td className="text-body">{task.listId && listName.has(task.listId) ? listName.get(task.listId) : <span className="text-faint">None</span>}</td>
                ) : null}
                {shows("type") ? (
                  <td className="text-body">{task.typeId && typeName.has(task.typeId) ? typeName.get(task.typeId) : <span className="text-faint">None</span>}</td>
                ) : null}
                {shows("tags") ? (
                  <td>
                    <span className="flex flex-wrap gap-1">
                      {task.tags.length === 0 ? <span className="text-faint">None</span> : null}
                      {task.tags.map((tag) => (
                        <span key={tag.name} className="chip">
                          {tag.name}
                        </span>
                      ))}
                    </span>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type BulkChange = Parameters<typeof bulkUpdateTasksAction>[1];

/** One change at a time for every ticked task: each control applies as soon as it is used, except archiving. */
function BulkBar({
  count,
  statuses,
  staff,
  pending,
  onApply,
  onClear,
}: {
  count: number;
  statuses: StatusLite[];
  staff: PersonLite[];
  pending: boolean;
  onApply: (change: BulkChange) => void;
  onClear: () => void;
}) {
  const [due, setDue] = useState("");
  const [sure, setSure] = useState(false);
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-line-strong bg-subtle px-3 py-2" role="region" aria-label="Change the ticked tasks" data-bulk-bar>
      <strong className="mr-1 text-ink">
        {count} task{count === 1 ? "" : "s"} ticked
      </strong>
      <select aria-label="Set status" className="select h-8 w-auto" value="" disabled={pending} onChange={(e) => e.target.value && onApply({ statusId: e.target.value })}>
        <option value="">Set status</option>
        {statuses.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <select aria-label="Set priority" className="select h-8 w-auto" value="" disabled={pending} onChange={(e) => e.target.value && onApply({ priority: e.target.value as Priority })}>
        <option value="">Set priority</option>
        {PRIORITIES.map((p) => (
          <option key={p} value={p}>
            {PRIORITY_LABEL[p]}
          </option>
        ))}
      </select>
      {staff.length > 0 ? (
        <select aria-label="Add an assignee" className="select h-8 w-auto" value="" disabled={pending} onChange={(e) => e.target.value && onApply({ assigneeId: e.target.value })}>
          <option value="">Add an assignee</option>
          {staff.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      ) : null}
      <span className="inline-flex items-center gap-1">
        <input type="date" aria-label="New due date" className="input h-8 w-auto tabular" value={due} onChange={(e) => setDue(e.target.value)} />
        <button type="button" className="btn btn-secondary btn-sm" disabled={pending || !due} onClick={() => onApply({ dueDate: due })}>
          Set due date
        </button>
      </span>
      {sure ? (
        <button type="button" className="btn btn-danger btn-sm" disabled={pending} onClick={() => onApply({ archive: true })}>
          Archive {count} task{count === 1 ? "" : "s"}
        </button>
      ) : (
        <button type="button" className="btn btn-ghost btn-sm" disabled={pending} onClick={() => setSure(true)}>
          Archive
        </button>
      )}
      <button type="button" className="btn btn-ghost btn-sm ml-auto" onClick={onClear}>
        Clear ticks
      </button>
    </div>
  );
}
