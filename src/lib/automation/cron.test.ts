import { describe, expect, it } from "vitest";
import { cronFor, describeSchedule, isClockTime, nextRun, parseCron, zonedTime } from "./cron";

const iso = (date: Date | null) => date?.toISOString() ?? null;

describe("cron expressions", () => {
  it("parses stars, lists, ranges and steps", () => {
    const cron = parseCron("*/15 9-17 1,15 * 1-5");
    expect(cron?.minutes).toEqual([0, 15, 30, 45]);
    expect(cron?.hours).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17]);
    expect(cron?.days).toEqual([1, 15]);
    expect(cron?.weekdays).toEqual([1, 2, 3, 4, 5]);
    expect(parseCron("5/20 * * * *")?.minutes).toEqual([5, 25, 45]);
  });

  it("treats 7 as Sunday", () => {
    expect(parseCron("0 9 * * 7")?.weekdays).toEqual([0]);
    expect(parseCron("0 9 * * 0,7")?.weekdays).toEqual([0]);
  });

  it("refuses what is not a five-field expression", () => {
    for (const bad of ["", "* * * *", "60 * * * *", "* 24 * * *", "* * 0 * *", "* * * 13 *", "* * * * 8", "a b c d e", "*/0 * * * *", "5-1 * * * *", "* * * * * *"]) {
      expect(parseCron(bad), bad).toBeNull();
    }
  });
});

describe("the next run", () => {
  it("finds the next time today or tomorrow", () => {
    expect(iso(nextRun("0 9 * * *", new Date("2026-12-09T08:00:00Z"), "UTC"))).toBe("2026-12-09T09:00:00.000Z");
    expect(iso(nextRun("0 9 * * *", new Date("2026-12-09T09:00:00Z"), "UTC"))).toBe("2026-12-10T09:00:00.000Z");
  });

  it("reads the time in the workspace's zone", () => {
    // 09:00 in Karachi (UTC+5) is 04:00 UTC.
    expect(iso(nextRun("0 9 * * *", new Date("2026-12-09T05:00:00Z"), "Asia/Karachi"))).toBe("2026-12-10T04:00:00.000Z");
    // 09:00 in New York is 14:00 UTC in winter and 13:00 UTC in summer.
    expect(iso(nextRun("0 9 * * *", new Date("2026-12-09T00:00:00Z"), "America/New_York"))).toBe("2026-12-09T14:00:00.000Z");
    expect(iso(nextRun("0 9 * * *", new Date("2026-07-01T00:00:00Z"), "America/New_York"))).toBe("2026-07-01T13:00:00.000Z");
  });

  it("follows days of the week and of the month", () => {
    // 9 December 2026 is a Wednesday.
    expect(iso(nextRun("30 8 * * 1", new Date("2026-12-09T12:00:00Z"), "UTC"))).toBe("2026-12-14T08:30:00.000Z");
    expect(iso(nextRun("0 0 1 * *", new Date("2026-12-09T12:00:00Z"), "UTC"))).toBe("2027-01-01T00:00:00.000Z");
    expect(iso(nextRun("0 6 29 2 *", new Date("2026-12-09T12:00:00Z"), "UTC"))).toBe("2028-02-29T06:00:00.000Z");
  });

  it("takes either when both the day of the month and the weekday are given, as cron does", () => {
    // The 15th is a Tuesday; the next Monday is the 14th.
    expect(iso(nextRun("0 9 15 * 1", new Date("2026-12-09T12:00:00Z"), "UTC"))).toBe("2026-12-14T09:00:00.000Z");
  });

  it("gives nothing for an expression that is not valid or never happens", () => {
    expect(nextRun("nonsense", new Date(), "UTC")).toBeNull();
    expect(nextRun("0 0 31 2 *", new Date("2026-12-09T12:00:00Z"), "UTC")).toBeNull();
  });

  it("moves a time that does not exist to the first moment after the clocks change", () => {
    // In New York, 02:30 on 8 March 2026 does not exist: clocks jump from 02:00 to 03:00.
    const at = zonedTime(2026, 3, 8, 2, 30, "America/New_York");
    expect(at.getTime()).toBeGreaterThanOrEqual(new Date("2026-03-08T07:00:00Z").getTime());
    expect(at.getTime()).toBeLessThanOrEqual(new Date("2026-03-08T07:30:00Z").getTime());
  });
});

describe("the simple schedule controls", () => {
  const base = { time: "09:30", weekday: 1, day: 15, cron: "*/5 * * * *" };

  it("turns each choice into a cron expression", () => {
    expect(cronFor({ ...base, every: "day" })).toBe("30 9 * * *");
    expect(cronFor({ ...base, every: "week" })).toBe("30 9 * * 1");
    expect(cronFor({ ...base, every: "month" })).toBe("30 9 15 * *");
    expect(cronFor({ ...base, every: "cron" })).toBe("*/5 * * * *");
  });

  it("puts each in words", () => {
    expect(describeSchedule({ ...base, every: "day" })).toBe("every day at 09:30");
    expect(describeSchedule({ ...base, every: "week" })).toBe("every Monday at 09:30");
    expect(describeSchedule({ ...base, every: "month" })).toBe("on the 15th of every month at 09:30");
    expect(describeSchedule({ ...base, every: "month", day: 1 })).toBe("on the 1st of every month at 09:30");
    expect(describeSchedule({ ...base, every: "month", day: 22 })).toBe("on the 22nd of every month at 09:30");
    expect(describeSchedule({ ...base, every: "month", day: 12 })).toBe("on the 12th of every month at 09:30");
  });

  it("checks clock times", () => {
    expect(isClockTime("09:00")).toBe(true);
    expect(isClockTime("23:59")).toBe(true);
    expect(isClockTime("24:00")).toBe(false);
    expect(isClockTime("9:00")).toBe(false);
  });
});
