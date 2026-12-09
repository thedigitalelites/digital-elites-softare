/**
 * Workload and timeline arithmetic: how much each person has on in each week
 * against what they can take, and where a task sits on a row of days.
 * No database here.
 */
import { addDays, weekdayIndex } from "./format";

export const DEFAULT_CAPACITY_MINUTES = 40 * 60;

export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

export type LoadTask = {
  id: string;
  title: string;
  ref: string;
  projectId: string;
  dueDate: string | null;
  startDate: string | null;
  estimateMinutes: number | null;
  assigneeIds: string[];
};

export type LoadLevel = "free" | "ok" | "full" | "over";

export type LoadCell = {
  weekStart: string;
  capacity: number;
  /** Estimated minutes due this week, a task shared between people counted in equal parts. */
  load: number;
  /** load as a share of capacity, 0 to 100 and beyond. */
  percent: number;
  level: LoadLevel;
  tasks: { id: string; title: string; ref: string; projectId: string; minutes: number; noEstimate: boolean; overdue: boolean }[];
};

export function loadLevel(load: number, capacity: number): LoadLevel {
  if (load === 0) return "free";
  if (capacity <= 0) return "over";
  const share = load / capacity;
  if (share > 1) return "over";
  if (share >= 0.8) return "full";
  return "ok";
}

/** Working days of a week that fall inside any of the leave ranges. */
export function daysOff(weekStart: string, leave: { startDate: string; endDate: string }[], weekend: number[]): number {
  let off = 0;
  for (let i = 0; i < 7; i++) {
    const day = addDays(weekStart, i);
    if (weekend.includes(weekdayIndex(day))) continue;
    if (leave.some((l) => l.startDate <= day && day <= l.endDate)) off += 1;
  }
  return off;
}

/**
 * One row per person, one cell per week. A task counts in the week of its due
 * date; a task already overdue counts in the first week shown, because it
 * still has to be done. Tasks with no due date are left out and counted apart.
 */
export function buildWorkload(input: {
  people: { id: string; name: string; weeklyCapacityMinutes: number | null }[];
  tasks: LoadTask[];
  weekStarts: string[];
  leave?: { userId: string; startDate: string; endDate: string }[];
  weekend?: number[];
}): { rows: { id: string; name: string; weekly: number; cells: LoadCell[] }[]; undated: number; unestimated: number } {
  const { people, tasks, weekStarts } = input;
  const weekend = input.weekend ?? [0, 6];
  const workingDays = Math.max(1, 7 - weekend.length);
  const first = weekStarts[0];
  const last = addDays(weekStarts[weekStarts.length - 1], 6);
  const weekOf = (date: string) => (date < first ? first : weekStarts.findLast((w) => w <= date)!);
  const counted = tasks.filter((t) => t.dueDate && t.dueDate <= last && t.assigneeIds.length > 0);

  const rows = people.map((person) => {
    const mine = counted.filter((t) => t.assigneeIds.includes(person.id));
    const leave = (input.leave ?? []).filter((l) => l.userId === person.id);
    const weekly = person.weeklyCapacityMinutes ?? DEFAULT_CAPACITY_MINUTES;
    const cells = weekStarts.map((weekStart): LoadCell => {
      const off = Math.min(workingDays, daysOff(weekStart, leave, weekend));
      const capacity = Math.round((weekly * (workingDays - off)) / workingDays);
      const inWeek = mine
        .filter((t) => weekOf(t.dueDate!) === weekStart)
        .map((t) => ({
          id: t.id,
          title: t.title,
          ref: t.ref,
          projectId: t.projectId,
          minutes: Math.round((t.estimateMinutes ?? 0) / t.assigneeIds.length),
          noEstimate: !t.estimateMinutes,
          overdue: t.dueDate! < first,
        }));
      const load = inWeek.reduce((sum, t) => sum + t.minutes, 0);
      return { weekStart, capacity, load, percent: capacity > 0 ? Math.round((load / capacity) * 100) : load > 0 ? 999 : 0, level: loadLevel(load, capacity), tasks: inWeek };
    });
    return { id: person.id, name: person.name, weekly, cells };
  });
  return {
    rows,
    undated: tasks.filter((t) => !t.dueDate && t.assigneeIds.length > 0).length,
    unestimated: counted.filter((t) => !t.estimateMinutes).length,
  };
}

// Timeline -------------------------------------------------------------------

export type Bar = { id: string; from: string; to: string; offset: number; span: number };

/** The days a timeline shows and where each dated task sits on them. */
export function timeline(tasks: { id: string; startDate: string | null; dueDate: string | null }[], today: string, pad = { before: 3, after: 10 }, maxDays = 420) {
  const dated = tasks
    .filter((t) => t.startDate || t.dueDate)
    .map((t) => {
      const from = t.startDate && t.dueDate && t.startDate <= t.dueDate ? t.startDate : (t.dueDate ?? t.startDate)!;
      return { id: t.id, from, to: t.dueDate ?? t.startDate! };
    });
  const earliest = dated.reduce((min, t) => (t.from < min ? t.from : min), today);
  const latest = dated.reduce((max, t) => (t.to > max ? t.to : max), today);
  const start = addDays(earliest, -pad.before);
  const days = Math.min(maxDays, daysBetween(start, latest) + 1 + pad.after);
  const bars: Bar[] = dated.map((t) => ({ ...t, offset: daysBetween(start, t.from), span: daysBetween(t.from, t.to) + 1 }));
  return { start, days, bars };
}

/** New dates after a bar is dragged: the whole bar moves, or only its end. */
export function shiftDates(task: { startDate: string | null; dueDate: string | null }, days: number, mode: "move" | "end"): { startDate: string | null; dueDate: string | null } {
  if (days === 0) return { startDate: task.startDate, dueDate: task.dueDate };
  if (mode === "move") {
    return { startDate: task.startDate ? addDays(task.startDate, days) : null, dueDate: task.dueDate ? addDays(task.dueDate, days) : null };
  }
  const end = task.dueDate ?? task.startDate;
  if (!end) return { startDate: task.startDate, dueDate: task.dueDate };
  const due = addDays(end, days);
  // The end cannot pass in front of the start.
  if (task.startDate && due < task.startDate) return { startDate: task.startDate, dueDate: task.startDate };
  return { startDate: task.startDate, dueDate: due };
}
