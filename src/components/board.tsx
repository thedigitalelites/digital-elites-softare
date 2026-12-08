"use client";

import { ListTree } from "lucide-react";
import Link from "next/link";
import { startTransition, useOptimistic, useState, type DragEvent } from "react";
import { moveTaskAction } from "@/actions/tasks";
import type { TaskRow } from "@/lib/data";
import { projectHref, type ProjectQuery } from "@/lib/urls";
import { QuickAdd, type StatusLite } from "./task-controls";
import { AvatarStack, DueDate, PriorityFlag, StatusDot } from "./ui";

type Move = { id: string; statusId: string; position: number };

const byPosition = (a: TaskRow, b: TaskRow) => a.position - b.position || a.number - b.number;

/**
 * Kanban board. Cards are dragged between and within columns; the move shows
 * immediately and is then saved. Status can also be changed from the task
 * panel or the table view, for keyboard and touch use.
 */
export function Board({
  projectId,
  projectKey,
  statuses,
  tasks,
  query,
  today,
  listId,
  readOnly = false,
}: {
  projectId: string;
  projectKey: string;
  statuses: StatusLite[];
  tasks: TaskRow[];
  query: ProjectQuery;
  today: string;
  listId: string | null;
  /** True when the viewer's role may not edit tasks: cards cannot be dragged. */
  readOnly?: boolean;
}) {
  const [optimistic, applyMove] = useOptimistic(tasks, (state: TaskRow[], move: Move) =>
    state.map((t) => (t.id === move.id ? { ...t, statusId: move.statusId, position: move.position } : t)),
  );
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function drop(statusId: string, beforeId: string | null) {
    const taskId = dragging;
    setDragging(null);
    setOver(null);
    if (!taskId || taskId === beforeId) return;
    const column = optimistic.filter((t) => t.statusId === statusId && t.id !== taskId).sort(byPosition);
    let position: number;
    const index = beforeId ? column.findIndex((t) => t.id === beforeId) : -1;
    if (index >= 0) {
      const next = column[index];
      const prev = column[index - 1];
      position = prev ? (prev.position + next.position) / 2 : next.position - 1000;
    } else {
      const last = column[column.length - 1];
      position = last ? last.position + 1000 : 1000;
    }
    setError(null);
    startTransition(async () => {
      applyMove({ id: taskId, statusId, position });
      const result = await moveTaskAction(taskId, statusId, position);
      if (result.error) setError(result.error);
    });
  }

  const allow = (event: DragEvent) => {
    if (dragging) event.preventDefault();
  };

  return (
    <div>
      {error ? (
        <p role="alert" className="alert alert-error mb-3">
          {error}
        </p>
      ) : null}
      <div className="flex gap-3 overflow-x-auto pb-4">
        {statuses.map((status) => {
          const column = optimistic.filter((t) => t.statusId === status.id).sort(byPosition);
          return (
            <section
              key={status.id}
              aria-label={`${status.name}, ${column.length} tasks`}
              onDragOver={(e) => {
                allow(e);
                if (dragging) setOver(status.id);
              }}
              onDrop={(e) => {
                e.preventDefault();
                drop(status.id, null);
              }}
              className={`flex w-[17.5rem] shrink-0 flex-col rounded-xl p-2 transition-colors ${
                over === status.id ? "bg-brand-soft" : "bg-canvas"
              }`}
            >
              <h3 className="flex items-center gap-2 px-1.5 pb-2 pt-1 font-bold text-ink">
                <StatusDot color={status.color} />
                <span className="truncate">{status.name}</span>
                <span className="tabular ml-auto font-semibold text-muted">{column.length}</span>
              </h3>
              <ul className="flex min-h-10 flex-col gap-2">
                {column.map((task) => (
                  <li
                    key={task.id}
                    onDragOver={allow}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      drop(status.id, task.id);
                    }}
                  >
                    <Link
                      href={projectHref(projectId, query, { task: task.id })}
                      scroll={false}
                      draggable={!readOnly}
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", task.id);
                        setDragging(task.id);
                      }}
                      onDragEnd={() => {
                        setDragging(null);
                        setOver(null);
                      }}
                      className={`block cursor-grab rounded-lg border border-line bg-surface p-2.5 hover:border-line-strong active:cursor-grabbing ${
                        dragging === task.id ? "opacity-40" : ""
                      }`}
                    >
                      <span className="tabular block text-[0.84rem] font-semibold text-muted">
                        {projectKey}-{task.number}
                      </span>
                      <span className={`mt-0.5 block font-semibold leading-snug ${task.done ? "text-muted line-through" : "text-ink"}`}>
                        {task.title}
                      </span>
                      <span className="mt-2.5 flex items-center gap-3 text-[0.9rem]">
                        <PriorityFlag priority={task.priority} compact />
                        {task.dueDate ? <DueDate date={task.dueDate} today={today} done={task.done} /> : null}
                        {task.subtaskTotal > 0 ? (
                          <span className="tabular inline-flex items-center gap-1 text-muted" title="Subtasks done">
                            <ListTree size={13} aria-hidden />
                            {task.subtaskDone}/{task.subtaskTotal}
                          </span>
                        ) : null}
                        <span className="ml-auto">
                          {task.assignees.length > 0 ? <AvatarStack people={task.assignees} max={2} /> : null}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
              <div className="mt-2">
                <QuickAdd
                  projectId={projectId}
                  statusId={status.id}
                  listId={listId}
                  placeholder="Add a task"
                  label={`New task in ${status.name}`}
                />
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
