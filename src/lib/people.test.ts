import { describe, expect, it } from "vitest";
import { canUsePeople } from "./access";
import {
  allowanceText,
  canDecideLeave,
  halfDaysText,
  leaveBalance,
  parseAllowance,
  parseChecklistItems,
  pickYear,
  rangesOverlap,
  tenureText,
  weekdayOf,
  workedMinutes,
  workingHalfDays,
} from "./people";

const satSun = { weekendDays: [0, 6], holidays: [] as string[] };

describe("working days", () => {
  it("knows the weekday of a date", () => {
    expect(weekdayOf("2026-12-07")).toBe(1); // Monday
    expect(weekdayOf("2026-12-12")).toBe(6); // Saturday
    expect(weekdayOf("2026-12-13")).toBe(0); // Sunday
  });

  it("counts a working week as five days and skips the weekend", () => {
    expect(workingHalfDays("2026-12-07", "2026-12-11", satSun)).toBe(10);
    expect(workingHalfDays("2026-12-07", "2026-12-13", satSun)).toBe(10);
    expect(workingHalfDays("2026-12-11", "2026-12-14", satSun)).toBe(4); // Friday and Monday
    expect(workingHalfDays("2026-12-12", "2026-12-13", satSun)).toBe(0);
  });

  it("skips public holidays", () => {
    expect(workingHalfDays("2026-12-24", "2026-12-28", { weekendDays: [0, 6], holidays: ["2026-12-25"] })).toBe(4);
  });

  it("follows a Friday and Saturday weekend when set", () => {
    expect(workingHalfDays("2026-12-07", "2026-12-13", { weekendDays: [5, 6], holidays: [] })).toBe(10);
    expect(workingHalfDays("2026-12-13", "2026-12-13", { weekendDays: [5, 6], holidays: [] })).toBe(2); // Sunday works
  });

  it("counts a half day only on a single working date", () => {
    expect(workingHalfDays("2026-12-09", "2026-12-09", { ...satSun, halfDay: true })).toBe(1);
    expect(workingHalfDays("2026-12-12", "2026-12-12", { ...satSun, halfDay: true })).toBe(0);
    expect(workingHalfDays("2026-12-09", "2026-12-10", { ...satSun, halfDay: true })).toBe(0);
  });

  it("is zero when the end is before the start, and spans a year end", () => {
    expect(workingHalfDays("2026-12-10", "2026-12-09", satSun)).toBe(0);
    expect(workingHalfDays("2026-12-31", "2027-01-01", satSun)).toBe(4);
  });
});

describe("leave amounts", () => {
  it("prints half days as days", () => {
    expect(halfDaysText(1)).toBe("half a day");
    expect(halfDaysText(2)).toBe("1 day");
    expect(halfDaysText(5)).toBe("2.5 days");
    expect(halfDaysText(0)).toBe("0 days");
  });

  it("reads allowances in days and halves only", () => {
    expect(parseAllowance("20")).toBe(40);
    expect(parseAllowance("12.5")).toBe(25);
    expect(parseAllowance("")).toBe(0);
    expect(parseAllowance("0")).toBe(0);
    for (const bad of ["12.3", "-5", "twenty", "400", "1.25"]) expect(parseAllowance(bad)).toBeNull();
    expect(allowanceText(25)).toBe("12.5");
    expect(parseAllowance(allowanceText(41))).toBe(41);
  });

  it("works out what is left, with and without pending requests", () => {
    expect(leaveBalance(40, 10, 4)).toEqual({ remaining: 30, ifPendingApproved: 26 });
    expect(leaveBalance(40, 44, 0)).toEqual({ remaining: -4, ifPendingApproved: -4 });
    expect(leaveBalance(0, 6, 2)).toEqual({ remaining: null, ifPendingApproved: null });
  });

  it("detects overlapping date ranges, including shared end days", () => {
    expect(rangesOverlap("2026-12-01", "2026-12-05", "2026-12-05", "2026-12-08")).toBe(true);
    expect(rangesOverlap("2026-12-01", "2026-12-05", "2026-12-06", "2026-12-08")).toBe(false);
    expect(rangesOverlap("2026-12-03", "2026-12-03", "2026-12-01", "2026-12-31")).toBe(true);
  });
});

describe("who decides leave", () => {
  const request = { userId: "emp" };
  it("lets the manager and people with People access decide", () => {
    expect(canDecideLeave({ id: "mgr", role: "member" }, request, "mgr")).toBe(true);
    expect(canDecideLeave({ id: "hr", role: "member", peopleAccess: true }, request, "mgr")).toBe(true);
    expect(canDecideLeave({ id: "adm", role: "admin" }, request, null)).toBe(true);
  });

  it("refuses colleagues, clients and anyone deciding their own", () => {
    expect(canDecideLeave({ id: "peer", role: "member" }, request, "mgr")).toBe(false);
    expect(canDecideLeave({ id: "c", role: "client", peopleAccess: true }, request, "c")).toBe(false);
    expect(canDecideLeave({ id: "emp", role: "admin" }, request, null)).toBe(false);
    expect(canDecideLeave({ id: "emp", role: "member", peopleAccess: true }, request, "emp")).toBe(false);
  });

  it("lets the owner decide their own, having nobody above them", () => {
    expect(canDecideLeave({ id: "emp", role: "owner" }, request, null)).toBe(true);
  });

  it("gives People access to owners, admins and granted members only", () => {
    expect(canUsePeople({ role: "owner" })).toBe(true);
    expect(canUsePeople({ role: "member" })).toBe(false);
    expect(canUsePeople({ role: "member", peopleAccess: true })).toBe(true);
    expect(canUsePeople({ role: "client", peopleAccess: true })).toBe(false);
  });
});

describe("tenure and attendance", () => {
  it("describes time since the start date", () => {
    expect(tenureText("2023-10-08", "2026-12-08")).toBe("3 years, 2 months");
    expect(tenureText("2026-07-09", "2026-12-08")).toBe("4 months");
    expect(tenureText("2025-12-08", "2026-12-08")).toBe("1 year");
    expect(tenureText("2026-11-20", "2026-12-08")).toBe("Less than a month");
  });

  it("is null before the start date or when it is unknown", () => {
    expect(tenureText("2027-01-01", "2026-12-08")).toBeNull();
    expect(tenureText(null, "2026-12-08")).toBeNull();
  });

  it("measures worked time, counting an open check-in up to now", () => {
    const start = new Date("2026-12-08T04:00:00Z");
    expect(workedMinutes(start, new Date("2026-12-08T12:30:00Z"), new Date("2026-12-08T20:00:00Z"))).toBe(510);
    expect(workedMinutes(start, null, new Date("2026-12-08T05:15:00Z"))).toBe(75);
    expect(workedMinutes(start, new Date("2026-12-08T03:00:00Z"), start)).toBe(0);
  });

  it("turns typed lines into checklist items", () => {
    expect(parseChecklistItems("Create accounts\n\n  Order laptop \nCreate accounts")).toEqual(["Create accounts", "Order laptop"]);
  });
});

describe("the year a leave screen shows", () => {
  it("allows last year, this year and next year", () => {
    expect(pickYear("2027", 2026)).toBe(2027);
    expect(pickYear("2025", 2026)).toBe(2025);
    expect(pickYear("2026", 2026)).toBe(2026);
  });

  it("falls back to this year for anything else", () => {
    expect(pickYear(undefined, 2026)).toBe(2026);
    expect(pickYear("2031", 2026)).toBe(2026);
    expect(pickYear("27", 2026)).toBe(2026);
    expect(pickYear("2027; drop", 2026)).toBe(2026);
  });
});
