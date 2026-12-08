/**
 * Pure date and duration helpers. Calendar dates are handled as ISO strings
 * (YYYY-MM-DD) and all arithmetic is done in UTC, so results never shift with
 * the server's own time zone.
 */

const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function toUtc(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}

function toIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Today's calendar date in the given IANA time zone. */
export function todayInZone(timeZone: string, now: Date = new Date()): string {
  try {
    // en-CA formats as YYYY-MM-DD.
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return toIso(now);
  }
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function addDays(iso: string, days: number): string {
  return toIso(new Date(toUtc(iso).getTime() + days * DAY_MS));
}

/** 0 = Sunday … 6 = Saturday. */
export function weekdayIndex(iso: string): number {
  return toUtc(iso).getUTCDay();
}

export function startOfWeek(iso: string, weekStartsOn = 1): string {
  const diff = (weekdayIndex(iso) - weekStartsOn + 7) % 7;
  return addDays(iso, -diff);
}

export function weekDates(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
}

/** Weeks (arrays of seven ISO dates) covering the given month, padded to full weeks. */
export function monthGrid(year: number, month: number, weekStartsOn = 1): string[][] {
  const first = `${year}-${String(month).padStart(2, "0")}-01`;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const last = addDays(first, daysInMonth - 1);
  const weeks: string[][] = [];
  let cursor = startOfWeek(first, weekStartsOn);
  while (cursor <= last) {
    weeks.push(weekDates(cursor));
    cursor = addDays(cursor, 7);
  }
  return weeks;
}

export function monthLabel(year: number, month: number): string {
  return `${MONTHS_LONG[month - 1]} ${year}`;
}

/** Parses "YYYY-MM" and falls back to the month containing `fallbackIso`. */
export function parseMonth(value: string | undefined, fallbackIso: string): { year: number; month: number } {
  const match = value ? /^(\d{4})-(\d{2})$/.exec(value) : null;
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (year >= 2000 && year <= 2100 && month >= 1 && month <= 12) return { year, month };
  }
  return { year: Number(fallbackIso.slice(0, 4)), month: Number(fallbackIso.slice(5, 7)) };
}

export function shiftMonth(year: number, month: number, delta: number): string {
  const d = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** "Dec 8", or "Dec 8, 2025" when the year differs from `today`. */
export function formatDate(iso: string | null | undefined, today?: string): string {
  if (!iso) return "";
  const d = toUtc(iso);
  const base = `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
  if (today && today.slice(0, 4) === iso.slice(0, 4)) return base;
  return `${base}, ${d.getUTCFullYear()}`;
}

export function formatWeekday(iso: string): string {
  return WEEKDAYS[weekdayIndex(iso)];
}

export function isOverdue(due: string | null | undefined, today: string, done: boolean): boolean {
  return Boolean(due) && !done && (due as string) < today;
}

/** 95 -> "1h 35m", 60 -> "1h", 0 -> "0m". */
export function formatMinutes(total: number): string {
  const minutes = Math.max(0, Math.round(total));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/** Decimal hours with up to two places: 95 -> "1.58". */
export function formatHours(total: number): string {
  return (Math.round((total / 60) * 100) / 100).toString();
}

/**
 * Parses a typed duration into minutes. Accepts "1h 30m", "1h", "45m",
 * "1:30", and a bare number, which is read as hours ("1.5" is 90 minutes).
 * Returns null when the text is not a duration or is outside 1 minute to 24 hours.
 */
export function parseDuration(input: string): number | null {
  const text = input.trim().toLowerCase();
  if (!text) return null;
  let minutes: number | null = null;

  const clock = /^(\d{1,2}):([0-5]\d)$/.exec(text);
  const units = /^(?:(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:ute)?s?)?)?$/.exec(text);
  if (clock) {
    minutes = Number(clock[1]) * 60 + Number(clock[2]);
  } else if (/^\d+(?:\.\d+)?$/.test(text)) {
    minutes = Math.round(Number(text) * 60);
  } else if (units && (units[1] !== undefined || units[2] !== undefined)) {
    minutes = Math.round(Number(units[1] ?? 0) * 60) + Number(units[2] ?? 0);
  }

  if (minutes === null || !Number.isFinite(minutes) || minutes < 1 || minutes > 24 * 60) return null;
  return minutes;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** "just now", "5m ago", "3h ago", "2d ago", then a date. */
export function relativeTime(date: Date, now: Date): string {
  const seconds = Math.round((now.getTime() - date.getTime()) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return formatDate(toIso(date), toIso(now));
}

/** Escapes %, _ and \ so user text can be used inside a SQL LIKE pattern. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
