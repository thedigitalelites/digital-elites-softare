/**
 * Repeating tasks: when the next one falls and how to say the rule in words.
 * Dates are calendar dates (YYYY-MM-DD); nothing here knows about time zones.
 */
import { z } from "zod";
import type { Recurrence } from "@/db/schema";
import { addDays, weekdayIndex } from "./format";

export const RECURRENCE_EVERY = ["day", "week", "month", "nth_weekday"] as const;
export const RECURRENCE_MODES = ["schedule", "after_completion"] as const;

export const zRecurrence = z.object({
  every: z.enum(RECURRENCE_EVERY),
  interval: z.number().int().min(1, "Repeat at least every 1.").max(365, "Repeat at most every 365."),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  dayOfMonth: z.number().int().min(1).max(31).optional(),
  nth: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(-1)]).optional(),
  weekday: z.number().int().min(0).max(6).optional(),
  mode: z.enum(RECURRENCE_MODES),
});

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ORDINAL: Record<number, string> = { 1: "first", 2: "second", 3: "third", 4: "fourth", [-1]: "last" };

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const parts = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return { y, m, d };
};
/** Days in a month, with January as 1. */
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

function addMonths(y: number, m: number, n: number) {
  const total = y * 12 + (m - 1) + n;
  return { y: Math.floor(total / 12), m: (total % 12) + 1 };
}

/** The first, second... or last (-1) given weekday of a month. */
export function nthWeekdayOf(y: number, m: number, nth: number, weekday: number): string {
  const total = daysInMonth(y, m);
  if (nth === -1) {
    for (let d = total; d >= 1; d--) if (weekdayIndex(iso(y, m, d)) === weekday) return iso(y, m, d);
  }
  let seen = 0;
  for (let d = 1; d <= total; d++) {
    if (weekdayIndex(iso(y, m, d)) === weekday && ++seen === nth) return iso(y, m, d);
  }
  return iso(y, m, total);
}

const mondayOf = (date: string) => addDays(date, -((weekdayIndex(date) + 6) % 7));
const weeksBetween = (a: string, b: string) => Math.round((Date.parse(mondayOf(b)) - Date.parse(mondayOf(a))) / (7 * 86_400_000));

/**
 * The first date the rule lands on after `base`. For a task on a schedule the
 * base is the date of the task before it; for one that repeats after
 * completion it is the day the task was closed.
 */
export function nextOccurrence(rule: Recurrence, base: string): string {
  const n = Math.max(1, Math.floor(rule.interval || 1));
  switch (rule.every) {
    case "day":
      return addDays(base, n);
    case "week": {
      const days = (rule.weekdays ?? []).filter((d) => d >= 0 && d <= 6);
      if (days.length === 0) return addDays(base, 7 * n);
      for (let i = 1; i <= 7 * (n + 1); i++) {
        const date = addDays(base, i);
        if (days.includes(weekdayIndex(date)) && weeksBetween(base, date) % n === 0) return date;
      }
      return addDays(base, 7 * n);
    }
    case "month": {
      const { y, m, d } = parts(base);
      const want = rule.dayOfMonth ?? d;
      const on = (yy: number, mm: number) => iso(yy, mm, Math.min(want, daysInMonth(yy, mm)));
      // Still to come this month, when it repeats every month.
      if (n === 1 && on(y, m) > base) return on(y, m);
      const next = addMonths(y, m, n);
      return on(next.y, next.m);
    }
    case "nth_weekday": {
      const { y, m } = parts(base);
      const nth = rule.nth ?? 1;
      const weekday = rule.weekday ?? weekdayIndex(base);
      const here = nthWeekdayOf(y, m, nth, weekday);
      if (n === 1 && here > base) return here;
      const next = addMonths(y, m, n);
      return nthWeekdayOf(next.y, next.m, nth, weekday);
    }
  }
}

/** The dates of the next task in a series: its due date, and its start date kept the same distance before it. */
export function nextDates(rule: Recurrence, task: { startDate: string | null; dueDate: string | null }, closedOn: string): { startDate: string | null; dueDate: string } {
  const anchor = task.dueDate ?? task.startDate ?? closedOn;
  const base = rule.mode === "after_completion" ? closedOn : anchor;
  const dueDate = nextOccurrence(rule, base);
  if (!task.startDate || !task.dueDate || task.startDate > task.dueDate) return { startDate: null, dueDate };
  const span = Math.round((Date.parse(task.dueDate) - Date.parse(task.startDate)) / 86_400_000);
  return { startDate: addDays(dueDate, -span), dueDate };
}

/** The day a scheduled task's successor is made: the day it starts, or the day it is due when it has no start date. */
export function creationDay(next: { startDate: string | null; dueDate: string }): string {
  return next.startDate ?? next.dueDate;
}

export function describeRecurrence(rule: Recurrence): string {
  const n = Math.max(1, rule.interval || 1);
  const each = (unit: string) => (n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`);
  let when: string;
  switch (rule.every) {
    case "day":
      when = each("day");
      break;
    case "week": {
      const days = [...new Set(rule.weekdays ?? [])].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
      when = days.length ? `${each("week")} on ${days.map((d) => SHORT[d]).join(", ")}` : each("week");
      break;
    }
    case "month":
      when = rule.dayOfMonth ? `${each("month")} on day ${rule.dayOfMonth}` : each("month");
      break;
    case "nth_weekday":
      when = `${each("month")} on the ${ORDINAL[rule.nth ?? 1]} ${DAY_NAMES[rule.weekday ?? 1]}`;
      break;
  }
  return `${when}, ${rule.mode === "after_completion" ? "after this one is closed" : "on schedule"}`;
}

/** Reads the repeat form. Returns null for "does not repeat", or a message when the choice makes no sense. */
export function readRecurrence(input: { every?: string; interval?: string; weekdays?: string[]; dayOfMonth?: string; nth?: string; weekday?: string; mode?: string }): { rule: Recurrence | null } | { error: string } {
  if (!input.every || input.every === "none") return { rule: null };
  const raw: Record<string, unknown> = {
    every: input.every,
    interval: Number(input.interval || 1),
    mode: input.mode || "schedule",
  };
  if (input.every === "week") raw.weekdays = (input.weekdays ?? []).map(Number);
  if (input.every === "month" && input.dayOfMonth) raw.dayOfMonth = Number(input.dayOfMonth);
  if (input.every === "nth_weekday") {
    raw.nth = Number(input.nth || 1);
    raw.weekday = Number(input.weekday || 1);
  }
  const parsed = zRecurrence.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check how often the task repeats." };
  return { rule: parsed.data };
}
