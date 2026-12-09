/**
 * Notification events, channels and timing. Pure, so the rules are unit-tested.
 * Sending lives in ./notify and in the worker.
 */

export const MODULES = {
  projects: "Projects",
  sales: "Sales",
  finance: "Finance",
  people: "People",
  automation: "Automations",
} as const;
export type ModuleKey = keyof typeof MODULES;
export const MODULE_KEYS = Object.keys(MODULES) as ModuleKey[];

export type EmailMode = "off" | "instant" | "digest";
export const EMAIL_MODES: EmailMode[] = ["off", "instant", "digest"];
export const EMAIL_MODE_LABEL: Record<EmailMode, string> = { off: "Off", instant: "Straight away", digest: "In the daily digest" };

type EventInfo = {
  label: string;
  hint: string;
  /** False for events whose module is not built yet. They are hidden from the preferences screen. */
  live: boolean;
  email: EmailMode;
  push: boolean;
};

/** The event types from the specification, plus "deal won", which the app already sent. */
export const EVENTS = {
  assigned: { label: "Assigned to me", hint: "A task, deal or follow-up is given to you.", live: true, email: "instant", push: true },
  mentioned: { label: "Mentioned", hint: "Someone @mentions you in a task or a comment.", live: true, email: "instant", push: true },
  comment: { label: "Comment on my item", hint: "Someone comments on a task you created, work on or watch.", live: true, email: "digest", push: false },
  due_tomorrow: { label: "Due tomorrow", hint: "A task assigned to you is due tomorrow.", live: true, email: "digest", push: false },
  overdue: { label: "Overdue", hint: "A task assigned to you has passed its due date.", live: true, email: "digest", push: true },
  approval_needed: { label: "Approval needed", hint: "An expense claim, leave request, QA review or timesheet is waiting for your decision.", live: true, email: "instant", push: true },
  approval_decided: { label: "Approval decided", hint: "Your expense claim, leave request, timesheet or a QA review of your task is decided.", live: true, email: "instant", push: true },
  client_request: { label: "Client request received", hint: "A client sends a request.", live: false, email: "instant", push: true },
  message_received: { label: "Message received", hint: "Someone sends you a message.", live: false, email: "off", push: true },
  payment_received: { label: "Payment received", hint: "A payment is recorded on an invoice you raised.", live: true, email: "instant", push: false },
  invoice_overdue: { label: "Invoice overdue", hint: "An invoice you raised has passed its due date.", live: true, email: "instant", push: false },
  lead_assigned: { label: "Lead assigned", hint: "A new enquiry arrives or a lead is given to you.", live: true, email: "instant", push: true },
  meeting_booked: { label: "Meeting booked", hint: "Someone books a meeting with you.", live: false, email: "instant", push: true },
  deal_won: { label: "Deal won", hint: "A deal you own is marked won.", live: true, email: "off", push: false },
  budget_alert: { label: "Project budget", hint: "A project you lead has used 80% or all of its hours.", live: true, email: "instant", push: false },
  timer_running: { label: "Timer left running", hint: "Your timer has been running for four hours.", live: true, email: "off", push: true },
  automation: { label: "Message from an automation", hint: "An automation an admin set up notifies you.", live: true, email: "instant", push: true },
  automation_failed: { label: "Automation failed", hint: "An automation could not finish. Sent to people who manage settings.", live: true, email: "instant", push: false },
} as const satisfies Record<string, EventInfo>;

export type EventKey = keyof typeof EVENTS;
export const EVENT_KEYS = Object.keys(EVENTS) as EventKey[];
export const LIVE_EVENTS = EVENT_KEYS.filter((k) => EVENTS[k].live);
export const isEventKey = (value: string): value is EventKey => Object.prototype.hasOwnProperty.call(EVENTS, value);

export type Pref = { inApp: boolean; email: EmailMode; push: boolean };

export function defaultPref(event: EventKey): Pref {
  return { inApp: true, email: EVENTS[event].email, push: EVENTS[event].push };
}

/** The stored choice for an event, or the event's defaults when the person never chose. */
export function prefFor(event: EventKey, stored: { inApp: boolean; email: string; push: boolean } | undefined): Pref {
  if (!stored) return defaultPref(event);
  return { inApp: stored.inApp, email: EMAIL_MODES.includes(stored.email as EmailMode) ? (stored.email as EmailMode) : "off", push: stored.push };
}

// Time -------------------------------------------------------------------------

/** Minutes after midnight, and the calendar date, at an instant in a time zone. */
export function localClock(at: Date, timezone: string): { minutes: number; date: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return { minutes: Number(get("hour")) * 60 + Number(get("minute")), date: `${get("year")}-${get("month")}-${get("day")}` };
}

/** Whether a time of day falls inside quiet hours. A window may cross midnight; equal ends mean no quiet hours. */
export function inQuietHours(minutes: number, start: number, end: number): boolean {
  if (start === end) return false;
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

/**
 * When something raised now may be delivered: now, or the end of the person's
 * quiet hours when they are inside them. In-app notifications never wait.
 */
export function deliverAfter(now: Date, quiet: { on: boolean; start: number; end: number; timezone: string }): Date {
  if (!quiet.on) return now;
  const { minutes } = localClock(now, quiet.timezone);
  if (!inQuietHours(minutes, quiet.start, quiet.end)) return now;
  const wait = (quiet.end - minutes + 1440) % 1440;
  const at = new Date(now.getTime() + wait * 60_000);
  at.setUTCSeconds(0, 0);
  return at;
}

export type QuietHours = { on: boolean; start: number; end: number };

/**
 * Whether a person's daily digest should go out now: their chosen time has
 * passed today and today's has not been sent. Quiet hours are respected: a
 * digest time that falls inside them moves to the moment they end, and nothing
 * is sent while they last.
 */
export function digestDue(now: Date, timezone: string, digestTime: number, lastDigestOn: string | null, quiet?: QuietHours): { due: boolean; date: string } {
  const { minutes, date } = localClock(now, timezone);
  const quietNow = quiet?.on === true && inQuietHours(minutes, quiet.start, quiet.end);
  const from = quiet?.on === true && inQuietHours(digestTime, quiet.start, quiet.end) ? quiet.end : digestTime;
  return { due: !quietNow && minutes >= from && lastDigestOn !== date, date };
}

/** "22:00" for 1320. */
export function clockText(minutes: number): string {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** 1320 for "22:00". Null when the text is not a time. */
export function parseClock(text: string): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}
