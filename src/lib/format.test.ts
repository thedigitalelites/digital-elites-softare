import { describe, expect, it } from "vitest";
import {
  addDays,
  escapeLike,
  formatDate,
  formatHours,
  formatMinutes,
  initials,
  isIsoDate,
  isOverdue,
  isValidTimeZone,
  monthGrid,
  parseDuration,
  parseMonth,
  relativeTime,
  shiftMonth,
  startOfWeek,
  todayInZone,
  weekDates,
} from "./format";

describe("parseDuration", () => {
  it.each([
    ["1h 30m", 90],
    ["1h30m", 90],
    ["2h", 120],
    ["45m", 45],
    ["45 min", 45],
    ["1:30", 90],
    ["0:05", 5],
    ["1.5", 90],
    ["2", 120],
    ["0.25", 15],
    ["1.5h", 90],
    [" 3 hours ", 180],
    ["24h", 1440],
  ])("reads %s as %i minutes", (input, minutes) => {
    expect(parseDuration(input)).toBe(minutes);
  });

  it.each(["", "abc", "1h 90x", "-2", "0", "0m", "25h", "1:75", "h", "m", "1,5"])("rejects %j", (input) => {
    expect(parseDuration(input)).toBeNull();
  });
});

describe("formatMinutes and formatHours", () => {
  it("formats whole and mixed durations", () => {
    expect(formatMinutes(0)).toBe("0m");
    expect(formatMinutes(59)).toBe("59m");
    expect(formatMinutes(60)).toBe("1h");
    expect(formatMinutes(95)).toBe("1h 35m");
    expect(formatMinutes(-5)).toBe("0m");
    expect(formatHours(95)).toBe("1.58");
    expect(formatHours(90)).toBe("1.5");
  });
});

describe("calendar dates", () => {
  it("validates ISO dates strictly", () => {
    expect(isIsoDate("2026-12-08")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("2026-2-3")).toBe(false);
    expect(isIsoDate("08/12/2026")).toBe(false);
    expect(isIsoDate(null)).toBe(false);
  });

  it("adds days across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });

  it("finds the start of the week for each week-start setting", () => {
    // 8 December 2026 is a Tuesday.
    expect(startOfWeek("2026-12-08", 1)).toBe("2026-12-07");
    expect(startOfWeek("2026-12-08", 0)).toBe("2026-12-06");
    expect(startOfWeek("2026-12-08", 6)).toBe("2026-12-05");
    expect(startOfWeek("2026-12-07", 1)).toBe("2026-12-07");
    expect(weekDates("2026-12-07")).toHaveLength(7);
    expect(weekDates("2026-12-07")[6]).toBe("2026-12-13");
  });

  it("builds a month grid of whole weeks", () => {
    const grid = monthGrid(2026, 12, 1);
    expect(grid[0][0]).toBe("2026-11-30");
    expect(grid.at(-1)?.at(-1)).toBe("2027-01-03");
    expect(grid).toHaveLength(5);
    expect(grid.every((week) => week.length === 7)).toBe(true);
    // February 2027 starts on a Monday and has exactly four weeks.
    expect(monthGrid(2027, 2, 1)).toHaveLength(4);
  });

  it("parses and shifts months", () => {
    expect(parseMonth("2026-11", "2026-12-08")).toEqual({ year: 2026, month: 11 });
    expect(parseMonth("2026-13", "2026-12-08")).toEqual({ year: 2026, month: 12 });
    expect(parseMonth(undefined, "2026-12-08")).toEqual({ year: 2026, month: 12 });
    expect(shiftMonth(2026, 12, 1)).toBe("2027-01");
    expect(shiftMonth(2026, 1, -1)).toBe("2025-12");
  });

  it("works out today in the workspace time zone", () => {
    const instant = new Date("2026-12-07T20:30:00Z");
    expect(todayInZone("Asia/Karachi", instant)).toBe("2026-12-08");
    expect(todayInZone("America/Chicago", instant)).toBe("2026-12-07");
    expect(todayInZone("Not/AZone", instant)).toBe("2026-12-07");
    expect(isValidTimeZone("Asia/Karachi")).toBe(true);
    expect(isValidTimeZone("Not/AZone")).toBe(false);
  });

  it("formats dates and overdue state", () => {
    expect(formatDate("2026-12-08", "2026-12-01")).toBe("Dec 8");
    expect(formatDate("2025-12-08", "2026-12-01")).toBe("Dec 8, 2025");
    expect(formatDate(null)).toBe("");
    expect(isOverdue("2026-12-07", "2026-12-08", false)).toBe(true);
    expect(isOverdue("2026-12-07", "2026-12-08", true)).toBe(false);
    expect(isOverdue("2026-12-08", "2026-12-08", false)).toBe(false);
    expect(isOverdue(null, "2026-12-08", false)).toBe(false);
  });

  it("describes elapsed time", () => {
    const now = new Date("2026-12-08T12:00:00Z");
    expect(relativeTime(new Date("2026-12-08T11:59:40Z"), now)).toBe("just now");
    expect(relativeTime(new Date("2026-12-08T11:15:00Z"), now)).toBe("45m ago");
    expect(relativeTime(new Date("2026-12-08T07:00:00Z"), now)).toBe("5h ago");
    expect(relativeTime(new Date("2026-12-05T12:00:00Z"), now)).toBe("3d ago");
    expect(relativeTime(new Date("2026-11-20T12:00:00Z"), now)).toBe("Nov 20");
  });
});

describe("text helpers", () => {
  it("makes initials", () => {
    expect(initials("Ada Lovelace")).toBe("AL");
    expect(initials("  mary  ann  smith ")).toBe("MS");
    expect(initials("Prince")).toBe("PR");
    expect(initials("")).toBe("?");
  });

  it("escapes LIKE wildcards", () => {
    expect(escapeLike("50%_off\\now")).toBe("50\\%\\_off\\\\now");
  });
});
