import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import type { TaskRow } from "@/lib/data";
import { WEEKDAYS, monthGrid, monthLabel, parseMonth, shiftMonth } from "@/lib/format";
import { projectHref, type ProjectQuery } from "@/lib/urls";
import type { StatusLite } from "./task-controls";
import { StatusDot } from "./ui";

const MAX_PER_DAY = 4;

/** Month grid of tasks by due date. */
export function CalendarView({
  projectId,
  statuses,
  tasks,
  query,
  today,
  weekStartsOn,
}: {
  projectId: string;
  statuses: StatusLite[];
  tasks: TaskRow[];
  query: ProjectQuery;
  today: string;
  weekStartsOn: number;
}) {
  const { year, month } = parseMonth(query.month, today);
  const weeks = monthGrid(year, month, weekStartsOn);
  const monthPrefix = `${year}-${String(month).padStart(2, "0")}`;
  const statusColor = new Map(statuses.map((s) => [s.id, s.color]));
  const byDay = new Map<string, TaskRow[]>();
  let undated = 0;
  for (const task of tasks) {
    if (!task.dueDate) {
      undated += 1;
      continue;
    }
    const day = byDay.get(task.dueDate) ?? [];
    day.push(task);
    byDay.set(task.dueDate, day);
  }

  return (
    <div>
      <div className="mb-3 flex items-center gap-2">
        <h3 className="section-title min-w-40">{monthLabel(year, month)}</h3>
        <Link
          href={projectHref(projectId, query, { month: shiftMonth(year, month, -1), task: null })}
          scroll={false}
          className="btn btn-secondary btn-sm px-1.5"
          aria-label="Previous month"
        >
          <ChevronLeft size={16} aria-hidden />
        </Link>
        <Link
          href={projectHref(projectId, query, { month: shiftMonth(year, month, 1), task: null })}
          scroll={false}
          className="btn btn-secondary btn-sm px-1.5"
          aria-label="Next month"
        >
          <ChevronRight size={16} aria-hidden />
        </Link>
        <Link href={projectHref(projectId, query, { month: null, task: null })} scroll={false} className="btn btn-ghost btn-sm">
          This month
        </Link>
        {undated > 0 ? (
          <span className="ml-auto text-muted">
            {undated} {undated === 1 ? "task has" : "tasks have"} no due date and {undated === 1 ? "is" : "are"} not shown.
          </span>
        ) : null}
      </div>

      <div className="overflow-x-auto">
        <div className="min-w-[46rem] overflow-hidden rounded-xl border border-line-strong">
          <div className="grid grid-cols-7 border-b border-line-strong bg-canvas">
            {Array.from({ length: 7 }, (_, i) => WEEKDAYS[(weekStartsOn + i) % 7]).map((day) => (
              <div key={day} className="px-2 py-1.5 text-[0.86rem] font-semibold text-muted">
                {day}
              </div>
            ))}
          </div>
          {weeks.map((week) => (
            <div key={week[0]} className="grid grid-cols-7 border-b border-line last:border-b-0">
              {week.map((day) => {
                const inMonth = day.startsWith(monthPrefix);
                const dayTasks = byDay.get(day) ?? [];
                return (
                  <div key={day} className={`min-h-[6.75rem] border-r border-line p-1.5 last:border-r-0 ${inMonth ? "" : "bg-canvas/60"}`}>
                    <div className="mb-1 flex justify-end">
                      <span
                        className={`tabular flex size-6 items-center justify-center rounded-full text-[0.9rem] font-semibold ${
                          day === today ? "bg-brand text-brand-fg" : inMonth ? "text-body" : "text-faint"
                        }`}
                        aria-label={day === today ? `${day}, today` : day}
                      >
                        {Number(day.slice(8))}
                      </span>
                    </div>
                    <ul className="space-y-1">
                      {dayTasks.slice(0, MAX_PER_DAY).map((task) => (
                        <li key={task.id}>
                          <Link
                            href={projectHref(projectId, query, { task: task.id })}
                            scroll={false}
                            title={task.title}
                            className={`flex items-center gap-1.5 rounded-md border border-line bg-surface px-1.5 py-0.5 text-[0.88rem] font-semibold hover:border-line-strong ${
                              task.done ? "text-muted line-through" : day < today ? "text-danger" : "text-ink"
                            }`}
                          >
                            <StatusDot color={statusColor.get(task.statusId) ?? "var(--faint)"} />
                            <span className="truncate">{task.title}</span>
                          </Link>
                        </li>
                      ))}
                      {dayTasks.length > MAX_PER_DAY ? (
                        <li className="px-1.5 text-[0.86rem] font-semibold text-muted">
                          and {dayTasks.length - MAX_PER_DAY} more
                        </li>
                      ) : null}
                    </ul>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
