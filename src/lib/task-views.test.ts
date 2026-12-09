import { describe, expect, it } from "vitest";
import { groupTasks, readColumns, readGroup, readSort, sortTasks, writeColumns } from "./task-views";

const task = (number: number, over: Partial<{ title: string; priority: string; dueDate: string | null; statusId: string; listId: string | null; typeId: string | null; assignees: { id: string; name: string }[] }> = {}) => ({
  number,
  position: number,
  title: `Task ${number}`,
  priority: "normal",
  dueDate: null,
  statusId: "todo",
  listId: null,
  typeId: null,
  assignees: [],
  ...over,
});

const names = {
  statuses: [{ id: "todo", name: "To do", color: "#999" }, { id: "done", name: "Done", color: "#0a0" }],
  lists: [{ id: "l1", name: "Design" }, { id: "l2", name: "Build" }],
  types: [{ id: "t1", name: "Bug" }],
};

describe("reading view settings", () => {
  it("falls back to the defaults for anything unknown", () => {
    expect(readGroup("nonsense")).toBe("status");
    expect(readGroup("assignee")).toBe("assignee");
    expect(readSort(undefined)).toBe("manual");
    expect(readSort("due")).toBe("due");
  });
  it("reads columns in the table's order and ignores unknown ones", () => {
    expect(readColumns(undefined)).toEqual(["start", "estimate"]);
    expect(readColumns("tags,start,bogus")).toEqual(["start", "tags"]);
    expect(readColumns("none")).toEqual([]);
  });
  it("writes nothing for the default columns", () => {
    expect(writeColumns(["estimate", "start"])).toBeNull();
    expect(writeColumns([])).toBe("none");
    expect(writeColumns(["tags", "start"])).toBe("start,tags");
    expect(readColumns(writeColumns(["list"]) ?? undefined)).toEqual(["list"]);
  });
});

describe("sortTasks", () => {
  const tasks = [
    task(1, { title: "banana", priority: "low", dueDate: "2026-03-10" }),
    task(2, { title: "Apple", priority: "urgent", dueDate: null }),
    task(3, { title: "cherry 10", priority: "high", dueDate: "2026-03-01" }),
    task(4, { title: "cherry 2", priority: "high", dueDate: "2026-03-01" }),
  ];
  const order = (sort: Parameters<typeof sortTasks>[1]) => sortTasks(tasks, sort).map((t) => t.number);
  it("keeps the given order for manual", () => expect(order("manual")).toEqual([1, 2, 3, 4]));
  it("puts the soonest due first and undated tasks last", () => expect(order("due")).toEqual([3, 4, 1, 2]));
  it("orders by priority, then by number", () => expect(order("priority")).toEqual([2, 3, 4, 1]));
  it("orders titles without minding case, with numbers in order", () => expect(order("title")).toEqual([2, 1, 4, 3]));
  it("puts the newest first", () => expect(order("newest")).toEqual([4, 3, 2, 1]));
  it("does not change the array it was given", () => {
    order("title");
    expect(tasks.map((t) => t.number)).toEqual([1, 2, 3, 4]);
  });
});

describe("groupTasks", () => {
  const ann = { id: "a", name: "Ann" };
  const bo = { id: "b", name: "Bo" };
  const tasks = [
    task(1, { statusId: "todo", listId: "l2", typeId: "t1", assignees: [bo, ann], priority: "high" }),
    task(2, { statusId: "todo", listId: null, assignees: [], priority: "low" }),
    task(3, { statusId: "todo", listId: "gone", assignees: [ann], priority: "high" }),
  ];
  const shape = (group: Parameters<typeof groupTasks>[1]) => groupTasks(tasks, group, names).map((g) => [g.label, g.tasks.map((t) => t.number)]);
  it("shows every status, empty ones too, and says which status a heading is", () => {
    expect(shape("status")).toEqual([["To do", [1, 2, 3]], ["Done", []]]);
    expect(groupTasks(tasks, "status", names)[1].statusId).toBe("done");
  });
  it("puts a task under each of its assignees, and the rest under Unassigned", () => {
    expect(shape("assignee")).toEqual([["Ann", [1, 3]], ["Bo", [1]], ["Unassigned", [2]]]);
  });
  it("shows only the priorities in use, most urgent first", () => {
    expect(shape("priority")).toEqual([["High", [1, 3]], ["Low", [2]]]);
  });
  it("groups by list, with tasks outside any known list together", () => {
    expect(shape("list")).toEqual([["Build", [1]], ["No list", [2, 3]]]);
  });
  it("groups by type", () => {
    expect(shape("type")).toEqual([["Bug", [1]], ["No type", [2, 3]]]);
  });
});
