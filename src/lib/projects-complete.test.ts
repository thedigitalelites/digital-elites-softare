import { describe, expect, it } from "vitest";
import type { Recurrence } from "@/db/schema";
import { QA_CHECKLISTS, SERVICE_TEMPLATES, planEnd, planFromTemplate, templateRoles } from "./project-templates";
import { creationDay, describeRecurrence, nextDates, nextOccurrence, nthWeekdayOf, readRecurrence } from "./recurrence";
import { findMentions, percent, qaStats, reviewProblem, reviewerFor, splitMentions, wouldCycle } from "./task-rules";

const rule = (r: Partial<Recurrence>): Recurrence => ({ every: "day", interval: 1, mode: "schedule", ...r });

describe("repeating tasks", () => {
  it("counts days and weeks", () => {
    expect(nextOccurrence(rule({ every: "day" }), "2026-12-09")).toBe("2026-12-10");
    expect(nextOccurrence(rule({ every: "day", interval: 3 }), "2026-12-30")).toBe("2027-01-02");
    expect(nextOccurrence(rule({ every: "week" }), "2026-12-09")).toBe("2026-12-16");
    expect(nextOccurrence(rule({ every: "week", interval: 2 }), "2026-12-09")).toBe("2026-12-23");
  });

  it("lands on the chosen weekdays", () => {
    // 9 December 2026 is a Wednesday.
    const monWed = rule({ every: "week", weekdays: [1, 3] });
    expect(nextOccurrence(monWed, "2026-12-09")).toBe("2026-12-14");
    expect(nextOccurrence(monWed, "2026-12-14")).toBe("2026-12-16");
    // Every second week: the Friday of this week, then nothing until the week after next.
    const fortnight = rule({ every: "week", interval: 2, weekdays: [5] });
    expect(nextOccurrence(fortnight, "2026-12-09")).toBe("2026-12-11");
    expect(nextOccurrence(fortnight, "2026-12-11")).toBe("2026-12-25");
  });

  it("repeats monthly and copes with short months", () => {
    expect(nextOccurrence(rule({ every: "month" }), "2026-12-09")).toBe("2027-01-09");
    expect(nextOccurrence(rule({ every: "month", dayOfMonth: 5 }), "2026-12-01")).toBe("2026-12-05");
    expect(nextOccurrence(rule({ every: "month", dayOfMonth: 5 }), "2026-12-05")).toBe("2027-01-05");
    expect(nextOccurrence(rule({ every: "month", dayOfMonth: 31 }), "2027-01-31")).toBe("2027-02-28");
    expect(nextOccurrence(rule({ every: "month", dayOfMonth: 31 }), "2027-02-28")).toBe("2027-03-31");
    expect(nextOccurrence(rule({ every: "month", interval: 3, dayOfMonth: 1 }), "2026-12-01")).toBe("2027-03-01");
  });

  it("finds the nth weekday of a month", () => {
    expect(nthWeekdayOf(2026, 12, 1, 1)).toBe("2026-12-07");
    expect(nthWeekdayOf(2026, 12, 2, 2)).toBe("2026-12-08");
    expect(nthWeekdayOf(2026, 12, -1, 5)).toBe("2026-12-25");
    const secondTuesday = rule({ every: "nth_weekday", nth: 2, weekday: 2 });
    expect(nextOccurrence(secondTuesday, "2026-12-01")).toBe("2026-12-08");
    expect(nextOccurrence(secondTuesday, "2026-12-08")).toBe("2027-01-12");
    expect(nextOccurrence(rule({ every: "nth_weekday", nth: -1, weekday: 5 }), "2026-12-25")).toBe("2027-01-29");
  });

  it("works out the next task's dates", () => {
    const weekly = rule({ every: "week" });
    // On a schedule the next one follows the task's own date, however late it was closed.
    expect(nextDates(weekly, { startDate: null, dueDate: "2026-12-07" }, "2026-12-20")).toEqual({ startDate: null, dueDate: "2026-12-14" });
    // The gap between start and due is kept.
    expect(nextDates(weekly, { startDate: "2026-12-05", dueDate: "2026-12-07" }, "2026-12-07")).toEqual({ startDate: "2026-12-12", dueDate: "2026-12-14" });
    // After completion it counts from the day it was closed.
    expect(nextDates(rule({ every: "week", mode: "after_completion" }), { startDate: null, dueDate: "2026-12-07" }, "2026-12-20")).toEqual({ startDate: null, dueDate: "2026-12-27" });
    // No dates at all: from today.
    expect(nextDates(rule({ every: "day" }), { startDate: null, dueDate: null }, "2026-12-09").dueDate).toBe("2026-12-10");
    expect(creationDay({ startDate: "2026-12-12", dueDate: "2026-12-14" })).toBe("2026-12-12");
    expect(creationDay({ startDate: null, dueDate: "2026-12-14" })).toBe("2026-12-14");
  });

  it("says the rule in words", () => {
    expect(describeRecurrence(rule({ every: "day" }))).toBe("Every day, on schedule");
    expect(describeRecurrence(rule({ every: "week", interval: 2, weekdays: [3, 1] }))).toBe("Every 2 weeks on Mon, Wed, on schedule");
    expect(describeRecurrence(rule({ every: "month", dayOfMonth: 5, mode: "after_completion" }))).toBe("Every month on day 5, after this one is closed");
    expect(describeRecurrence(rule({ every: "nth_weekday", nth: -1, weekday: 5 }))).toBe("Every month on the last Friday, on schedule");
  });

  it("reads the repeat form", () => {
    expect(readRecurrence({ every: "none" })).toEqual({ rule: null });
    expect(readRecurrence({ every: "week", interval: "2", weekdays: ["1", "3"], mode: "schedule" })).toEqual({ rule: { every: "week", interval: 2, weekdays: [1, 3], mode: "schedule" } });
    expect(readRecurrence({ every: "nth_weekday", nth: "-1", weekday: "5", mode: "after_completion" })).toEqual({ rule: { every: "nth_weekday", interval: 1, nth: -1, weekday: 5, mode: "after_completion" } });
    expect("error" in readRecurrence({ every: "day", interval: "0" })).toBe(true);
    expect("error" in readRecurrence({ every: "yearly" })).toBe(true);
  });
});

describe("mentions", () => {
  const people = [
    { id: "p", name: "Priya Raman" },
    { id: "a", name: "Aisha Bello" },
    { id: "ab", name: "Aisha Bello-Khan" },
    { id: "o", name: "Demo Owner" },
  ];

  it("finds the people named with @", () => {
    expect(findMentions("@Priya Raman can you check? cc @aisha bello", people)).toEqual(["p", "a"]);
    expect(findMentions("@Priya Raman and @Priya Raman again", people)).toEqual(["p"]);
    expect(findMentions("Nobody here, and no @Stranger", people)).toEqual([]);
  });

  it("prefers the longest name and ignores addresses", () => {
    expect(findMentions("Over to @Aisha Bello-Khan", people)).toEqual(["ab"]);
    expect(findMentions("Write to sam@Priya Raman.example", people)).toEqual([]);
    expect(findMentions("@Priya Ramanujan is someone else", people)).toEqual([]);
    expect(findMentions("(@Demo Owner), thanks", people)).toEqual(["o"]);
  });

  it("splits a text around its mentions", () => {
    expect(splitMentions("Hi @Priya Raman!", people)).toEqual(["Hi ", { mention: people[0] }, "!"]);
    expect(splitMentions("No mentions", people)).toEqual(["No mentions"]);
  });
});

describe("dependencies", () => {
  it("refuses a loop", () => {
    expect(wouldCycle([], "a", "a")).toBe(true);
    expect(wouldCycle([], "a", "b")).toBe(false);
    // b waits for a; making a wait for b closes the loop.
    expect(wouldCycle([["b", "a"]], "a", "b")).toBe(true);
    // c waits for b, b waits for a; a waiting for c is a longer loop.
    expect(wouldCycle([["c", "b"], ["b", "a"]], "a", "c")).toBe(true);
    expect(wouldCycle([["c", "b"], ["b", "a"]], "c", "a")).toBe(false);
  });
});

describe("QA", () => {
  it("needs every line ticked or a reason to approve", () => {
    const open = [{ done: true }, { done: false }];
    expect(reviewProblem({ result: "approved", checklist: open, reason: "", comment: "" })).toMatch(/Tick every line.*one line left open/);
    expect(reviewProblem({ result: "approved", checklist: open, reason: "Client waived the alt text", comment: "" })).toBeNull();
    expect(reviewProblem({ result: "approved", checklist: [{ done: true }], reason: "", comment: "" })).toBeNull();
    expect(reviewProblem({ result: "approved", checklist: [], reason: "", comment: "" })).toBeNull();
  });

  it("needs a comment to ask for changes", () => {
    expect(reviewProblem({ result: "changes_needed", checklist: [], reason: "", comment: " " })).toMatch(/what needs to change/);
    expect(reviewProblem({ result: "changes_needed", checklist: [{ done: false }], reason: "", comment: "Fix the heading" })).toBeNull();
  });

  it("picks the reviewer", () => {
    expect(reviewerFor({ typeReviewerId: "t", leadId: "l" })).toBe("t");
    expect(reviewerFor({ typeReviewerId: null, leadId: "l" })).toBe("l");
    expect(reviewerFor({ typeReviewerId: null, leadId: null })).toBeNull();
  });

  it("counts first-pass approvals and rework per person", () => {
    const stats = qaStats([
      { taskId: "t1", cycle: 1, result: "approved", assigneeIds: ["a"] },
      { taskId: "t2", cycle: 1, result: "changes_needed", assigneeIds: ["a", "b"] },
      { taskId: "t2", cycle: 2, result: "changes_needed", assigneeIds: ["a", "b"] },
      { taskId: "t2", cycle: 3, result: "approved", assigneeIds: ["a", "b"] },
    ]);
    expect(stats.get("a")).toEqual({ reviewed: 2, firstPass: 1, rework: 2 });
    expect(stats.get("b")).toEqual({ reviewed: 1, firstPass: 0, rework: 2 });
    expect(percent(1, 2)).toBe(50);
    expect(percent(0, 0)).toBe(0);
  });
});

describe("project templates", () => {
  const seo = SERVICE_TEMPLATES.find((t) => t.name === "Monthly SEO retainer")!;

  it("ships the nine service templates and three QA checklists", () => {
    expect(SERVICE_TEMPLATES.map((t) => t.name)).toEqual([
      "Website build",
      "Monthly SEO retainer",
      "Technical SEO audit",
      "Google Ads monthly",
      "Social media monthly",
      "Client onboarding",
      "Client offboarding",
      "Employee onboarding",
      "Employee offboarding",
    ]);
    expect(new Set([...SERVICE_TEMPLATES, ...QA_CHECKLISTS].map((t) => t.key)).size).toBe(12);
    for (const template of SERVICE_TEMPLATES) {
      const roles = templateRoles(template.data).map((r) => r.toLowerCase());
      for (const item of template.data.items ?? []) {
        expect(item.title.length).toBeGreaterThan(3);
        if (item.role) expect(roles).toContain(item.role.toLowerCase());
        if (item.list) expect(template.data.lists).toContain(item.list);
        if (item.startInDays != null && item.dueInDays != null) expect(item.startInDays).toBeLessThanOrEqual(item.dueInDays);
      }
    }
  });

  it("dates every task of the Monthly SEO template from the start date", () => {
    const plan = planFromTemplate(seo.data, "2027-01-01", { "SEO specialist": "u-seo", "content writer": "u-writer" });
    expect(plan.lists).toEqual(["Plan", "On-page", "Content", "Links and local", "Reporting"]);
    expect(plan.tasks.length).toBe(8);
    expect(plan.tasks.every((t) => t.dueDate !== null)).toBe(true);
    const first = plan.tasks[0];
    expect(first).toMatchObject({ title: "Plan the month's priorities", dueDate: "2027-01-03", assigneeId: "u-seo", list: "Plan", type: "SEO" });
    // The rule lands the next one on the same day next month.
    expect(nextOccurrence(first.recurrence!, first.dueDate!)).toBe("2027-02-03");
    const content = plan.tasks.find((t) => t.title.startsWith("Write and publish"))!;
    expect(content).toMatchObject({ startDate: "2027-01-06", dueDate: "2027-01-19", assigneeId: "u-writer", clientVisible: true });
    // A role nobody fills leaves the task unassigned.
    expect(plan.tasks.find((t) => t.role === "Project lead")!.assigneeId).toBeNull();
    expect(planEnd(plan.tasks)).toBe("2027-01-30");
  });

  it("is forgiving about odd template data", () => {
    const plan = planFromTemplate({ lists: ["A", "A", " "], items: [{ title: "x", list: "missing", dueInDays: -4, startInDays: 9, priority: "soon" }] }, "2027-01-01");
    expect(plan.lists).toEqual(["A"]);
    expect(plan.tasks[0]).toMatchObject({ list: null, dueDate: "2027-01-01", startDate: null, priority: "normal", checklist: [], subtasks: [] });
    expect(templateRoles({ roles: ["Lead", "lead", "", "Writer"] })).toEqual(["Lead", "Writer"]);
  });
});
