import { describe, expect, it } from "vitest";
import { isSheetStatus, lockedReason, sheetLocked, submitProblem } from "./timesheets";

describe("sheetLocked", () => {
  it("locks a week that is submitted or approved", () => {
    expect(sheetLocked("submitted")).toBe(true);
    expect(sheetLocked("approved")).toBe(true);
  });
  it("leaves a week open when it was never submitted or was sent back", () => {
    expect(sheetLocked(null)).toBe(false);
    expect(sheetLocked(undefined)).toBe(false);
    expect(sheetLocked("rejected")).toBe(false);
  });
});

describe("submitProblem", () => {
  const base = { weekStart: "2026-03-02", today: "2026-03-05", status: null, timerRunning: false };
  it("lets the current week and past weeks be submitted", () => {
    expect(submitProblem(base)).toBeNull();
    expect(submitProblem({ ...base, weekStart: "2026-02-23" })).toBeNull();
  });
  it("lets a week that was sent back be submitted again", () => {
    expect(submitProblem({ ...base, status: "rejected" })).toBeNull();
  });
  it("refuses a week that has not started", () => {
    expect(submitProblem({ ...base, weekStart: "2026-03-09" })).toMatch(/has not started/);
  });
  it("refuses a second submission", () => {
    expect(submitProblem({ ...base, status: "submitted" })).toMatch(/already waiting/);
    expect(submitProblem({ ...base, status: "approved" })).toMatch(/already approved/);
  });
  it("asks for a running timer to be stopped first", () => {
    expect(submitProblem({ ...base, timerRunning: true })).toMatch(/Stop your timer/);
  });
});

describe("lockedReason", () => {
  const plain = (iso: string) => iso;
  it("names the week and says who can open it again", () => {
    expect(lockedReason("submitted", "2026-03-02", plain)).toBe("The timesheet for the week of 2026-03-02 to 2026-03-08 is waiting for approval. Take it back to change its time.");
    expect(lockedReason("approved", "2026-03-02", plain)).toMatch(/is approved, so its time cannot change/);
  });
});

describe("isSheetStatus", () => {
  it("knows the three statuses", () => {
    expect(isSheetStatus("approved")).toBe(true);
    expect(isSheetStatus("open")).toBe(false);
  });
});
