import { describe, expect, it } from "vitest";
import { buildWorkload, daysBetween, daysOff, loadLevel, shiftDates, timeline } from "./workload";

const task = (id: string, dueDate: string | null, estimateMinutes: number | null, assigneeIds: string[]) => ({ id, title: id, ref: id, projectId: "p", dueDate, startDate: null, estimateMinutes, assigneeIds });

describe("loadLevel", () => {
  it("goes from free through ok and full to over", () => {
    expect(loadLevel(0, 2400)).toBe("free");
    expect(loadLevel(1200, 2400)).toBe("ok");
    expect(loadLevel(2300, 2400)).toBe("full");
    expect(loadLevel(2400, 2400)).toBe("full");
    expect(loadLevel(3000, 2400)).toBe("over");
  });
  it("counts any work as over when there is no capacity", () => {
    expect(loadLevel(60, 0)).toBe("over");
  });
});

describe("daysOff", () => {
  it("counts the working days of a week that fall inside leave", () => {
    // Wednesday 4 March to Tuesday 10 March: Wed, Thu, Fri of the week starting Monday 2 March.
    expect(daysOff("2026-03-02", [{ startDate: "2026-03-04", endDate: "2026-03-10" }], [0, 6])).toBe(3);
    expect(daysOff("2026-03-02", [], [0, 6])).toBe(0);
  });
});

describe("buildWorkload", () => {
  const result = buildWorkload({
    people: [
      { id: "a", name: "Ann", weeklyCapacityMinutes: 2400 },
      { id: "b", name: "Bo", weeklyCapacityMinutes: null },
    ],
    tasks: [task("t1", "2026-03-11", 600, ["a"]), task("t2", "2026-02-20", 300, ["a", "b"]), task("t3", null, 60, ["a"]), task("t4", "2026-03-05", null, ["b"]), task("t5", "2026-04-30", 60, ["a"])],
    weekStarts: ["2026-03-02", "2026-03-09"],
    leave: [{ userId: "a", startDate: "2026-03-09", endDate: "2026-03-10" }],
    weekend: [0, 6],
  });
  const ann = result.rows[0];
  const bo = result.rows[1];

  it("puts a task in the week it is due", () => {
    expect(ann.cells[1].tasks.map((t) => t.id)).toEqual(["t1"]);
    expect(ann.cells[1].load).toBe(600);
  });
  it("puts overdue work in the first week and splits an estimate between assignees", () => {
    expect(ann.cells[0].tasks).toMatchObject([{ id: "t2", minutes: 150, overdue: true }]);
    expect(bo.cells[0].tasks.find((t) => t.id === "t2")?.minutes).toBe(150);
  });
  it("takes approved leave off the week's capacity", () => {
    // Two of five working days off: 2400 minutes becomes 1440.
    expect(ann.cells[1].capacity).toBe(1440);
    expect(ann.cells[0].capacity).toBe(2400);
  });
  it("gives someone without a set capacity the 40-hour default", () => {
    expect(bo.weekly).toBe(2400);
  });
  it("shows a task without an estimate, counted as zero", () => {
    expect(bo.cells[0].tasks.find((t) => t.id === "t4")).toMatchObject({ minutes: 0, noEstimate: true });
    expect(result.unestimated).toBe(1);
  });
  it("leaves out tasks without a due date or beyond the weeks shown, and counts the undated ones", () => {
    const all = result.rows.flatMap((r) => r.cells.flatMap((c) => c.tasks.map((t) => t.id)));
    expect(all).not.toContain("t3");
    expect(all).not.toContain("t5");
    expect(result.undated).toBe(1);
  });
});

describe("timeline", () => {
  const view = timeline(
    [
      { id: "t1", startDate: "2026-03-02", dueDate: "2026-03-04" },
      { id: "t2", startDate: null, dueDate: null },
      { id: "t3", startDate: null, dueDate: "2026-03-10" },
    ],
    "2026-03-03",
  );
  it("starts a little before the first bar and gives every dated task a bar", () => {
    expect(view.start).toBe("2026-02-27");
    expect(view.bars).toEqual([
      { id: "t1", from: "2026-03-02", to: "2026-03-04", offset: 3, span: 3 },
      { id: "t3", from: "2026-03-10", to: "2026-03-10", offset: 11, span: 1 },
    ]);
  });
  it("leaves out tasks without dates", () => {
    expect(view.bars.some((b) => b.id === "t2")).toBe(false);
  });
});

describe("shiftDates", () => {
  const both = { startDate: "2026-03-02", dueDate: "2026-03-04" };
  it("moves both ends together", () => {
    expect(shiftDates(both, 3, "move")).toEqual({ startDate: "2026-03-05", dueDate: "2026-03-07" });
    expect(shiftDates({ startDate: null, dueDate: "2026-03-04" }, -1, "move")).toEqual({ startDate: null, dueDate: "2026-03-03" });
  });
  it("stretches the end, and never to before the start", () => {
    expect(shiftDates(both, 2, "end")).toEqual({ startDate: "2026-03-02", dueDate: "2026-03-06" });
    expect(shiftDates(both, -5, "end")).toEqual({ startDate: "2026-03-02", dueDate: "2026-03-02" });
  });
});

describe("daysBetween", () => {
  it("counts whole days", () => expect(daysBetween("2026-03-02", "2026-03-09")).toBe(7));
});
