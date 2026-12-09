import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { guessCategory, importedDescription, makeKey, planImport, readClickUpCsv, readClickUpJson, readDate, readEstimate, readList, readPriority, type PlanContext } from "./clickup";

const csv = readFileSync(path.join(__dirname, "../../e2e/fixtures/clickup-export.csv"), "utf8");
const TZ = "Asia/Karachi";
const people = [
  { id: "u-owner", name: "Demo Owner", email: "owner@example.com" },
  { id: "u-priya", name: "Priya Raman", email: "priya@example.com" },
  { id: "u-aisha", name: "Aisha Bello", email: "aisha@example.com" },
  { id: "u-tomas", name: "Tomas Lind", email: "tomas@example.com" },
];
const ctx = (over: Partial<PlanContext> = {}): PlanContext => ({ people, existingRefs: new Set(), existingKeys: new Set(["WEB"]), ...over });

describe("reading ClickUp values", () => {
  it("reads dates as milliseconds or words, in the workspace's time zone", () => {
    expect(readDate("1797584400000", TZ)).toBe("2026-12-18");
    // 20:00 UTC is already the next day in Karachi.
    expect(readDate(String(Date.UTC(2026, 11, 18, 20, 0)), TZ)).toBe("2026-12-19");
    expect(readDate("2026-12-18T09:00:00Z", TZ)).toBe("2026-12-18");
    expect(readDate("12/18/2026", TZ)).toBe("2026-12-18");
    expect(readDate("null", TZ)).toBeNull();
    expect(readDate("", TZ)).toBeNull();
    expect(readDate("soon", TZ)).toBeNull();
  });

  it("reads lists, priorities and estimates", () => {
    expect(readList("[Aisha Bello,Priya Raman]")).toEqual(["Aisha Bello", "Priya Raman"]);
    expect(readList('["seo","urgent client"]')).toEqual(["seo", "urgent client"]);
    expect(readList("[]")).toEqual([]);
    expect(readList([{ name: "seo" }, { username: "sam" }])).toEqual(["seo", "sam"]);
    expect(readPriority("1")).toBe("urgent");
    expect(readPriority({ priority: "high" })).toBe("high");
    expect(readPriority("null")).toBeNull();
    expect(readEstimate("28800000")).toBe(480);
    expect(readEstimate("", "2h 30m")).toBe(150);
    expect(readEstimate("", "1d")).toBe(480);
    expect(readEstimate("0", "")).toBeNull();
  });

  it("guesses what a status counts as", () => {
    expect(guessCategory("to do")).toBe("todo");
    expect(guessCategory("Open")).toBe("todo");
    expect(guessCategory("in progress")).toBe("in_progress");
    expect(guessCategory("review")).toBe("in_progress");
    expect(guessCategory("complete")).toBe("done");
    expect(guessCategory("Closed")).toBe("done");
  });

  it("makes project keys that are free", () => {
    expect(makeKey("Northwind Dental", new Set())).toBe("ND");
    expect(makeKey("Website", new Set())).toBe("WEBS");
    expect(makeKey("Website", new Set(["WEBS"]))).toBe("WEBSA");
    expect(makeKey("2026 !!", new Set())).toBe("CU");
    expect(makeKey("Q", new Set())).toBe("QX");
  });
});

describe("the CSV export", () => {
  const read = readClickUpCsv(csv, TZ);

  it("reads every named task and reports the row without a name", () => {
    expect(read.tasks).toHaveLength(15);
    expect(read.report).toEqual([{ kind: "task", item: "Row 16", reason: "It has no task name." }]);
    const home = read.tasks[0];
    expect(home).toMatchObject({
      id: "86c1a001",
      name: "Homepage redesign",
      status: "in progress",
      startDate: "2026-12-08",
      dueDate: "2026-12-18",
      assignees: ["Aisha Bello", "Priya Raman"],
      tags: ["design", "website"],
      priority: "high",
      space: "Client Delivery",
      folder: "Northwind Dental",
      list: "Website",
      estimateMinutes: 480,
      parentId: null,
    });
    expect(home.description).toContain("booking button");
    expect(home.checklist).toEqual([{ title: "Forms tested", done: true }, { title: "Analytics connected", done: false }]);
    expect(home.comments).toEqual([
      { text: "Draft is ready for review", by: "Aisha Bello", at: "2026-12-05" },
      { text: "Client wants the booking button higher", by: "Jordan Kemp", at: "2026-12-06" },
    ]);
    expect(home.attachments).toEqual([{ title: "hero-v2.png", url: "https://t9000.p.clickup-attachments.com/t9000/hero-v2.png" }]);
    // Columns ClickUp adds for custom fields come through; its own bookkeeping columns do not.
    expect(home.fields).toEqual({ "Client Tier": "Gold", "Launch URL": "https://northwind-dental.example" });
  });

  it("treats a hidden folder as no folder", () => {
    expect(read.tasks.find((t) => t.name === "Renew domain")).toMatchObject({ folder: null, list: "Internal ops", priority: null });
  });

  it("says so when the file is not a ClickUp export", () => {
    expect(readClickUpCsv("a,b\n1,2", TZ).report[0].reason).toMatch(/Task Name/);
    expect(readClickUpCsv("Task Name", TZ).report[0].reason).toMatch(/no rows/);
  });
});

describe("the import plan", () => {
  const plan = planImport(readClickUpCsv(csv, TZ), ctx());

  it("turns spaces into folders, folders into projects and lists into lists", () => {
    expect(plan.folders).toEqual(["Client Delivery", "Marketing"]);
    expect(plan.projects.map((p) => [p.name, p.folder, p.key, p.lists])).toEqual([
      ["Northwind Dental", "Client Delivery", "ND", ["Website", "SEO"]],
      ["Internal ops", "Client Delivery", "IO", ["Internal ops"]],
      ["Content calendar", "Marketing", "CC", ["Blog", "Social"]],
    ]);
    expect(plan.projects[0].ref).toBe("clickup:folder:Client Delivery/Northwind Dental");
    expect(plan.projects[1].ref).toBe("clickup:list:Client Delivery/Internal ops");
  });

  it("keeps each project's statuses and gives every project a start and a finish", () => {
    expect(plan.projects[0].statuses).toEqual([
      { name: "in progress", category: "in_progress" },
      { name: "complete", category: "done" },
      { name: "to do", category: "todo" },
      { name: "review", category: "in_progress" },
    ]);
    // "planning" and "writing" are neither a start nor a finish, so both are added.
    expect(plan.projects[2].statuses.map((s) => s.name)).toEqual(["planning", "writing", "to do", "Done"]);
    expect(plan.projects[1].statuses).toEqual([{ name: "Open", category: "todo" }, { name: "Closed", category: "done" }]);
  });

  it("matches people by name, and reports the ones who are not on the team", () => {
    expect(plan.tasks[0].assigneeIds).toEqual(["u-aisha", "u-priya"]);
    expect(plan.tasks.find((t) => t.name === "Monthly report")!.assigneeIds).toEqual([]);
    expect(plan.report).toContainEqual({ kind: "assignee", item: "Jordan Kemp", reason: "No active team member has this email or name. 1 task is imported without this person." });
    expect(plan.summary).toMatchObject({ peopleMatched: 4, peopleNotMatched: 1 });
  });

  it("keeps subtasks one level deep and brings orphans in as tasks", () => {
    expect(plan.tasks.find((t) => t.name === "Hero image options")!.parentRef).toBe("clickup:86c1a001");
    // A subtask of a subtask hangs off the top task.
    expect(plan.tasks.find((t) => t.name === "Export hero at 2x")!.parentRef).toBe("clickup:86c1a001");
    expect(plan.tasks.find((t) => t.name === "Orphan subtask")!.parentRef).toBeNull();
    expect(plan.report.map((r) => r.kind)).toEqual(expect.arrayContaining(["subtask", "custom field", "attachment"]));
    expect(plan.summary).toMatchObject({ folders: 2, projects: 3, lists: 5, tasks: 12, subtasks: 2, comments: 2, checklistLines: 4, alreadyImported: 0 });
  });

  it("skips the second copy of a task that appears twice", () => {
    expect(plan.tasks.filter((t) => t.name === "Service pages copy")).toHaveLength(1);
    expect(plan.report).toContainEqual({ kind: "task", item: "Service pages copy", reason: "It appears twice in the file; the second copy is skipped." });
  });

  it("skips what was imported before, and joins a project that already exists", () => {
    const again = planImport(readClickUpCsv(csv, TZ), ctx({ existingRefs: new Set(["clickup:86c1a001", "clickup:86c1a002", "clickup:folder:Client Delivery/Northwind Dental"]), existingKeys: new Set(["ND"]) }));
    expect(again.summary.alreadyImported).toBe(2);
    expect(again.tasks.some((t) => t.id === "86c1a001")).toBe(false);
    expect(again.projects[0]).toMatchObject({ name: "Northwind Dental", exists: true, key: "" });
    expect(again.summary.projects).toBe(2);
    // Its parent came in last time, so the nested subtask arrives under the same top task.
    expect(again.tasks.find((t) => t.id === "86c1a003")!.parentRef).toBe("clickup:86c1a001");
  });

  it("lists attachments as links under the description", () => {
    expect(importedDescription(plan.tasks[0])).toMatch(/## Attachments in ClickUp\n- \[hero-v2\.png\]\(https:\/\/t9000/);
    expect(importedDescription({ description: "Plain", attachments: [] })).toBe("Plain");
  });
});

describe("the JSON form", () => {
  const api = {
    tasks: [
      {
        id: "9abc1",
        name: "Fix the checkout bug",
        text_content: "Card payments fail on Safari.",
        status: { status: "in review", type: "custom" },
        due_date: "1797584400000",
        start_date: null,
        parent: null,
        assignees: [{ username: "Priya", email: "PRIYA@example.com" }],
        tags: [{ name: "bug" }],
        priority: { priority: "urgent" },
        time_estimate: 5400000,
        list: { name: "Sprint 12" },
        folder: { name: "Shop", hidden: false },
        space: { id: "90", name: "Client Delivery" },
        checklists: [{ name: "QA", items: [{ name: "Safari", resolved: true }, { name: "Chrome", resolved: false }] }],
        custom_fields: [
          { name: "Severity", type: "drop_down", value: 1, type_config: { options: [{ orderindex: 0, name: "Low" }, { orderindex: 1, name: "High" }] } },
          { name: "Empty", type: "short_text", value: null },
        ],
      },
      { id: "9abc2", name: "Done already", status: { status: "shipped", type: "closed" }, list: { name: "Sprint 12" }, folder: { hidden: true }, space: { id: "90" }, parent: "9abc1" },
      { id: "", name: "No id" },
    ],
  };

  it("reads tasks in the shape ClickUp's API returns", () => {
    const read = readClickUpJson(JSON.stringify(api), TZ);
    expect(read.tasks).toHaveLength(2);
    expect(read.report).toHaveLength(1);
    expect(read.tasks[0]).toMatchObject({
      id: "9abc1",
      status: "in review",
      statusCategory: "in_progress",
      dueDate: "2026-12-18",
      assignees: ["PRIYA@example.com"],
      tags: ["bug"],
      priority: "urgent",
      estimateMinutes: 90,
      space: "Client Delivery",
      folder: "Shop",
      list: "Sprint 12",
      checklist: [{ title: "Safari", done: true }, { title: "Chrome", done: false }],
      fields: { Severity: "High" },
    });
    expect(read.tasks[1]).toMatchObject({ statusCategory: "done", folder: null, space: "ClickUp", parentId: "9abc1" });
    const plan = planImport(read, ctx());
    // Emails match whatever their case.
    expect(plan.tasks[0].assigneeIds).toEqual(["u-priya"]);
  });

  it("reads a bare list, and a tree of spaces", () => {
    expect(readClickUpJson(JSON.stringify(api.tasks.slice(0, 1)), TZ).tasks).toHaveLength(1);
    const tree = { spaces: [{ name: "Ops", folders: [{ name: "Hiring", lists: [{ name: "Roles", tasks: [{ id: "t1", name: "Post the ad", subtasks: [{ id: "t2", name: "Write it" }] }] }] }], lists: [{ name: "Loose", tasks: [{ id: "t3", name: "Tidy up" }] }] }] };
    const read = readClickUpJson(JSON.stringify(tree), TZ);
    expect(read.tasks.map((t) => [t.id, t.space, t.folder, t.list, t.parentId])).toEqual([
      ["t1", "Ops", "Hiring", "Roles", null],
      ["t2", "Ops", "Hiring", "Roles", "t1"],
      ["t3", "Ops", null, "Loose", null],
    ]);
    expect(readClickUpJson("{not json", TZ).report[0].reason).toMatch(/not valid JSON/);
    expect(readClickUpJson("{}", TZ).report[0].reason).toMatch(/No tasks found/);
  });
});
