"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { rescheduleTaskAction } from "@/actions/project-extras";
import type { TaskRow } from "@/lib/data";
import { addDays, formatDate, weekdayIndex } from "@/lib/format";
import { projectHref, type ProjectQuery } from "@/lib/urls";
import { daysBetween, shiftDates, timeline } from "@/lib/workload";
import { useServerAction } from "./forms";
import type { StatusLite } from "./task-controls";

const DAY = 28;
const ROW = 36;
const LABEL = 260;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

type Drag = { id: string; mode: "move" | "end"; startX: number; days: number };

/**
 * The timeline: one row per task with a bar from its start to its due date,
 * diamonds for milestones, and arrows from each task to the ones waiting for
 * it. Drag a bar to move it, drag its right edge to change the due date, or
 * focus it and use the arrow keys.
 */
export function GanttView({
  projectId,
  projectKey,
  statuses,
  tasks,
  query,
  today,
  readOnly,
}: {
  projectId: string;
  projectKey: string;
  statuses: StatusLite[];
  tasks: TaskRow[];
  query: ProjectQuery;
  today: string;
  readOnly: boolean;
}) {
  const router = useRouter();
  const { pending, result, run } = useServerAction();
  const [drag, setDrag] = useState<Drag | null>(null);
  const moved = useRef(false);

  const { start, days, bars } = useMemo(() => timeline(tasks, today), [tasks, today]);
  const colorOf = useMemo(() => new Map(statuses.map((s) => [s.id, s.color])), [statuses]);
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const rows = useMemo(
    () => bars.slice().sort((a, b) => (a.from === b.from ? a.to.localeCompare(b.to) : a.from.localeCompare(b.from))).map((bar) => ({ bar, task: byId.get(bar.id)! })),
    [bars, byId],
  );
  const undated = tasks.filter((t) => !t.startDate && !t.dueDate);
  const rowOf = new Map(rows.map((r, index) => [r.bar.id, index]));
  const dayList = Array.from({ length: days }, (_, i) => addDays(start, i));
  const width = days * DAY;
  const todayOffset = daysBetween(start, today);

  const save = (task: TaskRow, shift: number, mode: "move" | "end") => {
    const next = shiftDates(task, shift, mode);
    if (next.startDate === task.startDate && next.dueDate === task.dueDate) return;
    run(() => rescheduleTaskAction(task.id, next.startDate, next.dueDate));
  };

  function onPointerDown(event: PointerEvent<HTMLElement>, id: string, mode: "move" | "end") {
    if (readOnly || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    moved.current = false;
    setDrag({ id, mode, startX: event.clientX, days: 0 });
  }
  function onPointerMove(event: PointerEvent<HTMLElement>) {
    if (!drag) return;
    const shift = Math.round((event.clientX - drag.startX) / DAY);
    if (shift !== 0) moved.current = true;
    if (shift !== drag.days) setDrag({ ...drag, days: shift });
  }
  function onPointerUp(task: TaskRow) {
    if (!drag) return;
    const { days: shift, mode } = drag;
    setDrag(null);
    if (shift !== 0) save(task, shift, mode);
    else if (!moved.current) router.push(projectHref(projectId, query, { task: task.id }), { scroll: false });
  }
  function onKeyDown(event: KeyboardEvent<HTMLElement>, task: TaskRow) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      router.push(projectHref(projectId, query, { task: task.id }), { scroll: false });
    } else if (!readOnly && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      const step = (event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? 7 : 1);
      save(task, step, event.altKey ? "end" : "move");
    }
  }

  // Where each bar is drawn, with the drag in progress applied.
  const placed = rows.map(({ bar, task }, index) => {
    let offset = bar.offset;
    let span = bar.span;
    if (drag?.id === bar.id) {
      if (drag.mode === "move") offset += drag.days;
      else span = Math.max(1, span + drag.days);
    }
    return { task, index, x: offset * DAY, w: span * DAY, y: index * ROW };
  });
  const place = new Map(placed.map((p) => [p.task.id, p]));

  const arrows = placed.flatMap((to) =>
    to.task.blockedBy
      .filter((id) => rowOf.has(id))
      .map((id) => {
        const from = place.get(id)!;
        const x1 = from.x + (from.task.isMilestone ? DAY : from.w);
        const y1 = from.y + ROW / 2;
        const x2 = to.x;
        const y2 = to.y + ROW / 2;
        const elbow = Math.max(x1 + 10, x2 - 10);
        const d = x2 - x1 >= 20 ? `M${x1},${y1} H${elbow} V${y2} H${x2}` : `M${x1},${y1} h10 V${(y1 + y2) / 2} H${x2 - 10} V${y2} h10`;
        return <path key={`${id}-${to.task.id}`} d={d} fill="none" stroke={from.task.done ? "#B5B2AA" : "#D64545"} strokeWidth="1.5" markerEnd="url(#gantt-arrow)" data-arrow={`${id}>${to.task.id}`} />;
      }),
  );

  if (rows.length === 0) {
    return (
      <div data-gantt>
        <p className="rounded-xl border border-dashed border-line-strong p-6 text-muted">
          No task has a start or due date yet. Give tasks dates and they appear here as bars; make one a milestone and it shows as a diamond.
        </p>
        <Undated tasks={undated} projectId={projectId} projectKey={projectKey} query={query} />
      </div>
    );
  }

  return (
    <div data-gantt>
      <p className="hint mb-2" aria-live="polite">
        {readOnly
          ? "Bars run from a task's start to its due date. Red arrows point from an open task to the one waiting for it."
          : "Drag a bar to move a task, or its right edge to change the due date. With a bar focused, the arrow keys move it a day (Shift for a week, Alt for the due date only)."}{" "}
        {pending ? "Saving…" : result.error ? <span className="text-danger">{result.error}</span> : (result.ok ?? "")}
      </p>
      <div className="overflow-x-auto rounded-xl border border-line-strong">
        <div className="relative" style={{ width: LABEL + width, minWidth: "100%" }}>
          {/* Header: months, then days */}
          <div className="sticky top-0 z-10 flex border-b border-line bg-surface" style={{ paddingLeft: LABEL }}>
            {dayList.map((d, i) => {
              const day = Number(d.slice(8));
              const weekend = [0, 6].includes(weekdayIndex(d));
              return (
                <div key={d} className={`shrink-0 border-l border-line text-center text-[0.72rem] leading-4 ${weekend ? "bg-subtle text-faint" : "text-muted"} ${d === today ? "font-extrabold text-ink" : ""}`} style={{ width: DAY }}>
                  <div className="h-4 overflow-visible whitespace-nowrap text-left font-bold text-ink">{day === 1 || i === 0 ? `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : ""}</div>
                  {day}
                </div>
              );
            })}
          </div>

          <div className="relative" style={{ height: rows.length * ROW }}>
            {/* Weekend shading and the line for today */}
            <div className="pointer-events-none absolute inset-y-0" style={{ left: LABEL, width }} aria-hidden>
              {dayList.map((d, i) => ([0, 6].includes(weekdayIndex(d)) ? <div key={d} className="absolute inset-y-0 bg-subtle" style={{ left: i * DAY, width: DAY }} /> : null))}
              {todayOffset >= 0 && todayOffset < days ? <div className="absolute inset-y-0 w-0.5 bg-brand" style={{ left: todayOffset * DAY + DAY / 2 }} data-today-line /> : null}
            </div>

            <svg className="pointer-events-none absolute top-0" style={{ left: LABEL }} width={width} height={rows.length * ROW} aria-hidden>
              <defs>
                <marker id="gantt-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                  <path d="M0,0 L8,4 L0,8 z" fill="#8A8780" />
                </marker>
              </defs>
              {arrows}
            </svg>

            {placed.map(({ task, x, w, y, index }) => {
              const color = colorOf.get(task.statusId) ?? "#8A8780";
              const label = `${projectKey}-${task.number} ${task.title}, ${task.startDate ? `${formatDate(task.startDate)} to ` : "due "}${formatDate(task.dueDate ?? task.startDate)}`;
              return (
                <div key={task.id} className={`absolute inset-x-0 flex items-center border-b border-line ${index % 2 ? "" : "bg-canvas/40"}`} style={{ top: y, height: ROW }} data-gantt-row={task.id}>
                  <div className="sticky left-0 z-[5] flex h-full shrink-0 items-center gap-2 border-r border-line bg-surface px-3" style={{ width: LABEL }}>
                    <span className="tabular w-16 shrink-0 text-[0.82rem] font-semibold text-muted">
                      {projectKey}-{task.number}
                    </span>
                    <Link href={projectHref(projectId, query, { task: task.id })} scroll={false} className={`min-w-0 flex-1 truncate font-semibold hover:underline ${task.done ? "text-muted line-through" : "text-ink"}`}>
                      {task.title}
                    </Link>
                    {task.blocked ? <span className="chip text-danger">Blocked</span> : null}
                  </div>
                  {task.isMilestone ? (
                    <div
                      role="button"
                      tabIndex={0}
                      aria-label={`Milestone ${label}`}
                      data-gantt-bar={task.id}
                      data-milestone
                      className="absolute size-4 rotate-45 cursor-grab rounded-[3px] border-2 border-ink focus-visible:outline-2"
                      style={{ left: LABEL + x + w - DAY / 2 - 8, top: ROW / 2 - 8, background: color, touchAction: "none" }}
                      onPointerDown={(e) => onPointerDown(e, task.id, "move")}
                      onPointerMove={onPointerMove}
                      onPointerUp={() => onPointerUp(task)}
                      onKeyDown={(e) => onKeyDown(e, task)}
                    />
                  ) : (
                    <div
                      role="button"
                      tabIndex={0}
                      aria-label={label}
                      title={label}
                      data-gantt-bar={task.id}
                      data-from={task.startDate ?? task.dueDate}
                      data-to={task.dueDate ?? task.startDate}
                      className={`absolute flex h-6 items-center rounded-md px-2 text-[0.78rem] font-bold text-white focus-visible:outline-2 ${readOnly ? "cursor-pointer" : "cursor-grab"} ${task.done ? "opacity-50" : ""}`}
                      style={{ left: LABEL + x + 2, width: Math.max(DAY - 4, w - 4), top: ROW / 2 - 12, background: color, touchAction: "none" }}
                      onPointerDown={(e) => onPointerDown(e, task.id, "move")}
                      onPointerMove={onPointerMove}
                      onPointerUp={() => onPointerUp(task)}
                      onKeyDown={(e) => onKeyDown(e, task)}
                    >
                      <span className="truncate">{w > 90 ? task.title : ""}</span>
                      {readOnly ? null : (
                        <span
                          aria-hidden
                          data-gantt-handle={task.id}
                          className="absolute inset-y-0 right-0 w-2 cursor-ew-resize rounded-r-md bg-black/25"
                          onPointerDown={(e) => onPointerDown(e, task.id, "end")}
                          onPointerMove={onPointerMove}
                          onPointerUp={() => onPointerUp(task)}
                        />
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <Undated tasks={undated} projectId={projectId} projectKey={projectKey} query={query} />
    </div>
  );
}

function Undated({ tasks, projectId, projectKey, query }: { tasks: TaskRow[]; projectId: string; projectKey: string; query: ProjectQuery }) {
  if (tasks.length === 0) return null;
  return (
    <details className="mt-4 rounded-xl border border-line px-4 py-2" data-gantt-undated>
      <summary className="cursor-pointer font-bold text-ink">
        {tasks.length} task{tasks.length === 1 ? "" : "s"} without dates
      </summary>
      <ul className="pt-2">
        {tasks.map((task) => (
          <li key={task.id} className="flex gap-3 border-b border-line py-1.5">
            <span className="tabular w-16 shrink-0 font-semibold text-muted">
              {projectKey}-{task.number}
            </span>
            <Link href={projectHref(projectId, query, { task: task.id })} scroll={false} className="link min-w-0 flex-1 truncate">
              {task.title}
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}
