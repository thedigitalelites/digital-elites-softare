/**
 * Five-field cron expressions (minute hour day-of-month month day-of-week),
 * read in a time zone. Pure. Supports lists, ranges and steps; no names.
 */

export type Cron = { minutes: number[]; hours: number[]; days: number[]; months: number[]; weekdays: number[]; anyDay: boolean; anyWeekday: boolean };

const RANGES: [number, number][] = [
  [0, 59],
  [0, 23],
  [1, 31],
  [1, 12],
  [0, 7],
];

function parseField(field: string, min: number, max: number): number[] | null {
  const out = new Set<number>();
  for (const part of field.split(",")) {
    const match = /^(\*|\d{1,2}(?:-\d{1,2})?)(?:\/(\d{1,2}))?$/.exec(part);
    if (!match) return null;
    const step = match[2] ? Number(match[2]) : 1;
    if (step < 1) return null;
    let from = min;
    let to = max;
    if (match[1] !== "*") {
      const [a, b] = match[1].split("-").map(Number);
      from = a;
      // "5/15" means "from 5, every 15"; a bare number is just that number.
      to = b ?? (match[2] ? max : a);
    }
    if (from < min || to > max || from > to) return null;
    for (let n = from; n <= to; n += step) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

/** The parsed expression, or null when it is not valid. */
export function parseCron(expression: string): Cron | null {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const parsed = fields.map((field, i) => parseField(field, RANGES[i][0], RANGES[i][1]));
  if (parsed.some((p) => p === null || p.length === 0)) return null;
  const [minutes, hours, days, months, rawWeekdays] = parsed as number[][];
  // 7 is Sunday too.
  const weekdays = [...new Set(rawWeekdays.map((d) => d % 7))].sort((a, b) => a - b);
  return { minutes, hours, days, months, weekdays, anyDay: fields[2] === "*", anyWeekday: fields[4] === "*" };
}

function zoneParts(at: Date, timeZone: string): { year: number; month: number; day: number; hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute") };
}

/**
 * The instant at which a wall-clock time happens in a zone. When the time
 * does not exist (clocks going forward) the result is the first instant after it.
 */
export function zonedTime(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): Date {
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const p = zoneParts(new Date(guess), timeZone);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    if (shown === wanted) break;
    guess += wanted - shown;
  }
  return new Date(guess);
}

function dayMatches(cron: Cron, year: number, month: number, day: number): boolean {
  if (!cron.months.includes(month)) return false;
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const byDay = cron.days.includes(day);
  const byWeekday = cron.weekdays.includes(weekday);
  // As in cron: when both are restricted, either one is enough.
  if (!cron.anyDay && !cron.anyWeekday) return byDay || byWeekday;
  return byDay && byWeekday;
}

/** The first time strictly after `after` that the expression matches, or null if there is none within five years. */
export function nextRun(expression: string, after: Date, timeZone: string): Date | null {
  const cron = parseCron(expression);
  if (!cron) return null;
  const start = zoneParts(after, timeZone);
  const cursor = new Date(Date.UTC(start.year, start.month - 1, start.day));
  for (let i = 0; i < 366 * 5; i++) {
    const year = cursor.getUTCFullYear();
    const month = cursor.getUTCMonth() + 1;
    const day = cursor.getUTCDate();
    if (dayMatches(cron, year, month, day)) {
      for (const hour of cron.hours) {
        for (const minute of cron.minutes) {
          const at = zonedTime(year, month, day, hour, minute, timeZone);
          if (at.getTime() > after.getTime()) return at;
        }
      }
    }
    cursor.setUTCDate(day + 1);
  }
  return null;
}

// Presets --------------------------------------------------------------------------

export type Schedule = { every: "day" | "week" | "month" | "cron"; time: string; weekday: number; day: number; cron: string };

export const isClockTime = (value: unknown): value is string => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

/** The cron expression for a schedule chosen with the simple controls. */
export function cronFor(schedule: Pick<Schedule, "every" | "time" | "weekday" | "day" | "cron">): string {
  if (schedule.every === "cron") return schedule.cron.trim();
  const [hour, minute] = (isClockTime(schedule.time) ? schedule.time : "09:00").split(":").map(Number);
  if (schedule.every === "week") return `${minute} ${hour} * * ${schedule.weekday}`;
  if (schedule.every === "month") return `${minute} ${hour} ${schedule.day} * *`;
  return `${minute} ${hour} * * *`;
}

const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const ordinal = (n: number): string => {
  const tail = n % 100;
  if (tail >= 11 && tail <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
};

/** A schedule in words. */
export function describeSchedule(schedule: Pick<Schedule, "every" | "time" | "weekday" | "day" | "cron">): string {
  if (schedule.every === "cron") return `on the schedule "${schedule.cron}"`;
  if (schedule.every === "week") return `every ${WEEKDAY_NAMES[schedule.weekday] ?? "week"} at ${schedule.time}`;
  if (schedule.every === "month") return `on the ${ordinal(schedule.day)} of every month at ${schedule.time}`;
  return `every day at ${schedule.time}`;
}
