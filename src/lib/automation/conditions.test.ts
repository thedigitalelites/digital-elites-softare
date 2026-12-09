import { describe, expect, it } from "vitest";
import { describeRule, holds, test as check } from "./conditions";
import type { Bundle } from "./merge";

const today = "2026-12-09";
const bundle: Bundle = {
  task: { title: "Homepage copy", priority: "high", due_date: "2026-12-08", done: false, assignees: "Aisha Bello, Tomas Lind", assignee_count: 2, cf_tags: ["SEO", "Urgent"] },
  deal: { value: 250000, stage: "Proposal" },
  payload: { email: "ada@example.com", budget: "5000", nested: { plan: "pro" } },
};

describe("a single comparison", () => {
  it("compares text without regard to case or surrounding spaces", () => {
    expect(check({ field: "task.priority", op: "equals", value: " HIGH " }, bundle, today)).toBe(true);
    expect(check({ field: "task.priority", op: "not_equals", value: "low" }, bundle, today)).toBe(true);
    expect(check({ field: "task.priority", op: "equals", value: "low" }, bundle, today)).toBe(false);
  });

  it("reads yes and no for true and false", () => {
    expect(check({ field: "task.done", op: "equals", value: "no" }, bundle, today)).toBe(true);
    expect(check({ field: "task.done", op: "equals", value: "yes" }, bundle, today)).toBe(false);
    expect(check({ field: "task.done", op: "not_equals", value: "yes" }, bundle, today)).toBe(true);
  });

  it("compares numbers as numbers", () => {
    expect(check({ field: "task.assignee_count", op: "greater_than", value: "1" }, bundle, today)).toBe(true);
    expect(check({ field: "task.assignee_count", op: "less_than", value: "10" }, bundle, today)).toBe(true);
    expect(check({ field: "payload.budget", op: "greater_than", value: "999" }, bundle, today)).toBe(true);
    expect(check({ field: "task.assignee_count", op: "equals", value: "2.0" }, bundle, today)).toBe(true);
  });

  it("compares money in the units people type, not minor units", () => {
    expect(check({ field: "deal.value", op: "equals", value: "2500" }, bundle, today)).toBe(true);
    expect(check({ field: "deal.value", op: "greater_than", value: "2,000" }, bundle, today)).toBe(true);
    expect(check({ field: "deal.value", op: "greater_than", value: "250000" }, bundle, today)).toBe(false);
  });

  it("compares dates, including today and days from today", () => {
    expect(check({ field: "task.due_date", op: "less_than", value: "{{today}}" }, bundle, today)).toBe(true);
    expect(check({ field: "task.due_date", op: "equals", value: "{{today-1}}" }, bundle, today)).toBe(true);
    expect(check({ field: "task.due_date", op: "greater_than", value: "{{today - 7}}" }, bundle, today)).toBe(true);
    expect(check({ field: "task.due_date", op: "greater_than", value: "2026-12-08" }, bundle, today)).toBe(false);
  });

  it("looks for text inside text, and inside lists", () => {
    expect(check({ field: "task.assignees", op: "contains", value: "tomas" }, bundle, today)).toBe(true);
    expect(check({ field: "task.assignees", op: "not_contains", value: "priya" }, bundle, today)).toBe(true);
    expect(check({ field: "task.cf_tags", op: "equals", value: "seo" }, bundle, today)).toBe(true);
    expect(check({ field: "task.cf_tags", op: "contains", value: "urg" }, bundle, today)).toBe(true);
    expect(check({ field: "task.title", op: "contains", value: "" }, bundle, today)).toBe(false);
  });

  it("knows empty from filled, treating a missing field as empty", () => {
    expect(check({ field: "task.nothing", op: "is_empty" }, bundle, today)).toBe(true);
    expect(check({ field: "task.done", op: "is_empty" }, bundle, today)).toBe(true);
    expect(check({ field: "task.title", op: "is_not_empty" }, bundle, today)).toBe(true);
    expect(check({ field: "project.name", op: "is_not_empty" }, bundle, today)).toBe(false);
  });

  it("reads nested incoming data", () => {
    expect(check({ field: "payload.nested.plan", op: "equals", value: "pro" }, bundle, today)).toBe(true);
  });

  it("never passes an unknown comparison, or an ordering that cannot be made", () => {
    expect(check({ field: "task.title", op: "matches", value: ".*" }, bundle, today)).toBe(false);
    expect(check({ field: "task.title", op: "greater_than", value: "5" }, bundle, today)).toBe(false);
  });
});

describe("conditions joined together", () => {
  const yes = { field: "task.priority", op: "equals", value: "high" };
  const no = { field: "task.priority", op: "equals", value: "low" };

  it("holds when there are no rules", () => {
    expect(holds({ match: "all", rules: [] }, bundle, today)).toBe(true);
    expect(holds(null, bundle, today)).toBe(true);
  });

  it("needs every rule for all, and one for any", () => {
    expect(holds({ match: "all", rules: [yes, no] }, bundle, today)).toBe(false);
    expect(holds({ match: "all", rules: [yes, yes] }, bundle, today)).toBe(true);
    expect(holds({ match: "any", rules: [no, yes] }, bundle, today)).toBe(true);
    expect(holds({ match: "any", rules: [no, no] }, bundle, today)).toBe(false);
  });

  it("puts a rule in words", () => {
    expect(describeRule(yes, () => "Task: Priority")).toBe('Task: Priority is "high"');
    expect(describeRule({ field: "x", op: "is_empty" }, () => "Due date")).toBe("Due date is empty");
  });
});
