import { describe, expect, it } from "vitest";
import {
  EMAIL_MODES,
  EVENTS,
  EVENT_KEYS,
  LIVE_EVENTS,
  clockText,
  defaultPref,
  deliverAfter,
  digestDue,
  inQuietHours,
  isEventKey,
  localClock,
  parseClock,
  prefFor,
} from "./notifications";

describe("the event catalog", () => {
  it("has every event type the specification lists", () => {
    const fromSpec = [
      "assigned",
      "mentioned",
      "comment",
      "due_tomorrow",
      "overdue",
      "approval_needed",
      "approval_decided",
      "client_request",
      "message_received",
      "payment_received",
      "invoice_overdue",
      "lead_assigned",
      "meeting_booked",
    ];
    for (const key of fromSpec) expect(isEventKey(key)).toBe(true);
    expect(isEventKey("constructor")).toBe(false);
    expect(isEventKey("nope")).toBe(false);
  });

  it("offers only events whose module is built, each with valid defaults", () => {
    expect(LIVE_EVENTS.length).toBeGreaterThan(0);
    for (const key of ["client_request", "message_received", "meeting_booked"]) expect(LIVE_EVENTS).not.toContain(key);
    // Mentions arrived with milestone 7, along with the budget and timer reminders.
    for (const key of ["mentioned", "budget_alert", "timer_running"]) expect(LIVE_EVENTS).toContain(key);
    for (const key of EVENT_KEYS) {
      expect(EMAIL_MODES).toContain(EVENTS[key].email);
      expect(EVENTS[key].label.length).toBeGreaterThan(0);
    }
  });

  it("uses the event's defaults until the person chooses", () => {
    expect(defaultPref("assigned")).toEqual({ inApp: true, email: "instant", push: true });
    expect(prefFor("comment", undefined)).toEqual({ inApp: true, email: "digest", push: false });
    expect(prefFor("assigned", { inApp: false, email: "off", push: false })).toEqual({ inApp: false, email: "off", push: false });
  });

  it("treats an unknown stored email choice as off", () => {
    expect(prefFor("assigned", { inApp: true, email: "hourly", push: true }).email).toBe("off");
  });
});

describe("time of day in a person's time zone", () => {
  it("reads the local clock and date", () => {
    // 18:30 UTC is 23:30 in Karachi (UTC+5), and already tomorrow in Tokyo.
    const at = new Date("2026-12-08T18:30:00Z");
    expect(localClock(at, "Asia/Karachi")).toEqual({ minutes: 23 * 60 + 30, date: "2026-12-08" });
    expect(localClock(at, "Asia/Tokyo")).toEqual({ minutes: 3 * 60 + 30, date: "2026-12-09" });
    expect(localClock(at, "UTC")).toEqual({ minutes: 18 * 60 + 30, date: "2026-12-08" });
    expect(localClock(new Date("2026-12-08T00:05:00Z"), "America/New_York")).toEqual({ minutes: 19 * 60 + 5, date: "2026-12-07" });
  });

  it("reads midnight as 00:00, not 24:00", () => {
    expect(localClock(new Date("2026-12-08T19:00:00Z"), "Asia/Karachi")).toEqual({ minutes: 0, date: "2026-12-09" });
  });

  it("follows daylight saving time", () => {
    expect(localClock(new Date("2026-07-01T12:00:00Z"), "Europe/London").minutes).toBe(13 * 60);
    expect(localClock(new Date("2026-12-01T12:00:00Z"), "Europe/London").minutes).toBe(12 * 60);
  });

  it("converts between minutes and clock text", () => {
    expect(clockText(1320)).toBe("22:00");
    expect(clockText(0)).toBe("00:00");
    expect(clockText(1440 + 65)).toBe("01:05");
    expect(parseClock("22:00")).toBe(1320);
    expect(parseClock(" 8:05 ")).toBe(485);
    expect(parseClock("00:00")).toBe(0);
    for (const bad of ["24:00", "12:60", "noon", "", "1200"]) expect(parseClock(bad)).toBeNull();
  });
});

describe("quiet hours", () => {
  const start = 22 * 60;
  const end = 8 * 60;

  it("covers a window that crosses midnight", () => {
    expect(inQuietHours(22 * 60, start, end)).toBe(true);
    expect(inQuietHours(23 * 60 + 59, start, end)).toBe(true);
    expect(inQuietHours(0, start, end)).toBe(true);
    expect(inQuietHours(7 * 60 + 59, start, end)).toBe(true);
    expect(inQuietHours(8 * 60, start, end)).toBe(false);
    expect(inQuietHours(21 * 60 + 59, start, end)).toBe(false);
    expect(inQuietHours(12 * 60, start, end)).toBe(false);
  });

  it("covers a window inside one day, and nothing when both ends are equal", () => {
    expect(inQuietHours(13 * 60, 12 * 60, 14 * 60)).toBe(true);
    expect(inQuietHours(14 * 60, 12 * 60, 14 * 60)).toBe(false);
    expect(inQuietHours(11 * 60, 12 * 60, 14 * 60)).toBe(false);
    expect(inQuietHours(3 * 60, 9 * 60, 9 * 60)).toBe(false);
  });

  it("holds email and push until quiet hours end, in the person's own time zone", () => {
    const quiet = { on: true, start, end, timezone: "Asia/Karachi" };
    // 23:30 in Karachi: held until 08:00 Karachi, which is 03:00 UTC the next day.
    expect(deliverAfter(new Date("2026-12-08T18:30:20Z"), quiet).toISOString()).toBe("2026-12-09T03:00:00.000Z");
    // 02:00 in Karachi: held until 08:00 the same morning.
    expect(deliverAfter(new Date("2026-12-08T21:00:00Z"), quiet).toISOString()).toBe("2026-12-09T03:00:00.000Z");
    // 15:00 in Karachi: sent straight away.
    const afternoon = new Date("2026-12-08T10:00:00Z");
    expect(deliverAfter(afternoon, quiet)).toBe(afternoon);
    // 08:00 exactly: quiet hours are over.
    const morning = new Date("2026-12-09T03:00:00Z");
    expect(deliverAfter(morning, quiet)).toBe(morning);
  });

  it("does not hold anything when quiet hours are switched off", () => {
    const night = new Date("2026-12-08T18:30:00Z");
    expect(deliverAfter(night, { on: false, start, end, timezone: "Asia/Karachi" })).toBe(night);
  });

  it("gives the same instant different answers for people in different zones", () => {
    const at = new Date("2026-12-08T18:30:00Z");
    expect(deliverAfter(at, { on: true, start, end, timezone: "America/New_York" })).toBe(at);
    expect(deliverAfter(at, { on: true, start, end, timezone: "Asia/Tokyo" }).toISOString()).toBe("2026-12-08T23:00:00.000Z");
  });
});

describe("the daily digest", () => {
  it("is due once the chosen time has passed, once per local day", () => {
    const nine = 9 * 60;
    // 08:59 in Karachi.
    expect(digestDue(new Date("2026-12-08T03:59:00Z"), "Asia/Karachi", nine, null)).toEqual({ due: false, date: "2026-12-08" });
    // 09:00 in Karachi.
    expect(digestDue(new Date("2026-12-08T04:00:00Z"), "Asia/Karachi", nine, null)).toEqual({ due: true, date: "2026-12-08" });
    expect(digestDue(new Date("2026-12-08T04:00:00Z"), "Asia/Karachi", nine, "2026-12-07").due).toBe(true);
    // Already sent today.
    expect(digestDue(new Date("2026-12-08T12:00:00Z"), "Asia/Karachi", nine, "2026-12-08").due).toBe(false);
    // Next local day, before the time.
    expect(digestDue(new Date("2026-12-08T20:00:00Z"), "Asia/Karachi", nine, "2026-12-08")).toEqual({ due: false, date: "2026-12-09" });
  });

  const quiet = { on: true, start: 22 * 60, end: 8 * 60 };
  const karachi = (clock: string) => new Date(`2026-12-08T${clock}:00+05:00`);

  it("is never sent during quiet hours", () => {
    // Nothing was sent at 09:00 because there was nothing to send; an update arrives late in the evening.
    expect(digestDue(karachi("21:59"), "Asia/Karachi", 9 * 60, null, quiet).due).toBe(true);
    expect(digestDue(karachi("22:30"), "Asia/Karachi", 9 * 60, null, quiet).due).toBe(false);
    expect(digestDue(karachi("22:30"), "Asia/Karachi", 9 * 60, null, { ...quiet, on: false }).due).toBe(true);
    // It goes out at the usual time the next morning instead.
    expect(digestDue(new Date("2026-12-09T08:30:00+05:00"), "Asia/Karachi", 9 * 60, null, quiet).due).toBe(false);
    expect(digestDue(new Date("2026-12-09T09:00:00+05:00"), "Asia/Karachi", 9 * 60, null, quiet).due).toBe(true);
  });

  it("moves a digest time that falls inside quiet hours to the moment they end", () => {
    // Chosen for 07:00, quiet until 08:00.
    expect(digestDue(karachi("07:30"), "Asia/Karachi", 7 * 60, null, quiet).due).toBe(false);
    expect(digestDue(karachi("08:00"), "Asia/Karachi", 7 * 60, null, quiet).due).toBe(true);
    // Chosen for 23:00: it would never be reached outside quiet hours, so it goes at 08:00.
    expect(digestDue(karachi("23:10"), "Asia/Karachi", 23 * 60, null, quiet).due).toBe(false);
    expect(digestDue(karachi("08:00"), "Asia/Karachi", 23 * 60, null, quiet).due).toBe(true);
    expect(digestDue(karachi("08:05"), "Asia/Karachi", 23 * 60, "2026-12-08", quiet).due).toBe(false);
    // A quiet window inside the day.
    const lunch = { on: true, start: 12 * 60, end: 14 * 60 };
    expect(digestDue(karachi("13:30"), "Asia/Karachi", 13 * 60, null, lunch).due).toBe(false);
    expect(digestDue(karachi("14:00"), "Asia/Karachi", 13 * 60, null, lunch).due).toBe(true);
    expect(digestDue(karachi("11:00"), "Asia/Karachi", 13 * 60, null, lunch).due).toBe(false);
  });
});
