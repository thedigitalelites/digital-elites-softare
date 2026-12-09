/**
 * How a project's task views are grouped, ordered and laid out. These settings
 * live in the address (see ProjectQuery), which is also what a saved view keeps.
 */

export const GROUPS = ["status", "assignee", "priority", "list", "type"] as const;
export type Group = (typeof GROUPS)[number];
export const GROUP_LABEL: Record<Group, string> = { status: "Status", assignee: "Assignee", priority: "Priority", list: "List", type: "Type" };

export const SORTS = ["manual", "due", "priority", "title", "newest"] as const;
export type Sort = (typeof SORTS)[number];
export const SORT_LABEL: Record<Sort, string> = { manual: "Manual order", due: "Due date", priority: "Priority", title: "Title", newest: "Newest first" };

/** The table's optional columns. Status, priority, assignees and due date are always shown. */
export const TABLE_COLUMNS = ["start", "estimate", "list", "type", "tags"] as const;
export type TableColumn = (typeof TABLE_COLUMNS)[number];
export const COLUMN_LABEL: Record<TableColumn, string> = { start: "Start", estimate: "Estimate", list: "List", type: "Type", tags: "Tags" };
const DEFAULT_COLUMNS: TableColumn[] = ["start", "estimate"];

export const readGroup = (value: string | undefined): Group => (GROUPS.includes(value as Group) ? (value as Group) : "status");
export const readSort = (value: string | undefined): Sort => (SORTS.includes(value as Sort) ? (value as Sort) : "manual");

/** The columns named in the address, in the table's own order. "none" hides every optional column. */
export function readColumns(value: string | undefined): TableColumn[] {
  if (!value) return DEFAULT_COLUMNS;
  const asked = new Set(value.split(","));
  return TABLE_COLUMNS.filter((column) => asked.has(column));
}

/** What to put in the address for a set of columns: nothing for the default set. */
export function writeColumns(columns: TableColumn[]): string | null {
  const ordered = TABLE_COLUMNS.filter((column) => columns.includes(column));
  if (ordered.length === DEFAULT_COLUMNS.length && DEFAULT_COLUMNS.every((column) => ordered.includes(column))) return null;
  return ordered.length === 0 ? "none" : ordered.join(",");
}

type Sortable = { number: number; title: string; priority: string; dueDate: string | null; position: number };

const PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };

/** A new array in the asked order. "manual" keeps the order the tasks came in. Ties fall back to the task number. */
export function sortTasks<T extends Sortable>(tasks: T[], sort: Sort): T[] {
  if (sort === "manual") return tasks;
  const by: Record<Exclude<Sort, "manual">, (a: T, b: T) => number> = {
    // Tasks without a due date go last.
    due: (a, b) => (a.dueDate ?? "9999-99-99").localeCompare(b.dueDate ?? "9999-99-99"),
    priority: (a, b) => (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9),
    title: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true }),
    newest: (a, b) => b.number - a.number,
  };
  return [...tasks].sort((a, b) => by[sort](a, b) || a.number - b.number);
}

export type TaskGroup<T> = { key: string; label: string; color?: string; statusId?: string; tasks: T[] };

type Groupable = { statusId: string; priority: string; listId: string | null; typeId: string | null; assignees: { id: string; name: string }[] };
type Named = { id: string; name: string; color?: string | null };

const PRIORITY_NAME: Record<string, string> = { urgent: "Urgent", high: "High", normal: "Normal", low: "Low" };

/**
 * Tasks under headings. By status every status gets a heading, empty or not,
 * because that is where new tasks are added; the other groupings show only the
 * headings that have tasks. A task with two assignees appears under both.
 */
export function groupTasks<T extends Groupable>(tasks: T[], group: Group, names: { statuses: Named[]; lists: Named[]; types: Named[] }): TaskGroup<T>[] {
  if (group === "status") {
    return names.statuses.map((s) => ({ key: s.id, label: s.name, color: s.color ?? undefined, statusId: s.id, tasks: tasks.filter((t) => t.statusId === s.id) }));
  }
  if (group === "priority") {
    return Object.keys(PRIORITY_RANK)
      .map((p) => ({ key: p, label: PRIORITY_NAME[p], tasks: tasks.filter((t) => t.priority === p) }))
      .filter((g) => g.tasks.length > 0);
  }
  if (group === "assignee") {
    const people = new Map<string, string>();
    for (const task of tasks) for (const person of task.assignees) people.set(person.id, person.name);
    const groups: TaskGroup<T>[] = [...people]
      .sort((a, b) => a[1].localeCompare(b[1]))
      .map(([id, name]) => ({ key: id, label: name, tasks: tasks.filter((t) => t.assignees.some((a) => a.id === id)) }));
    const nobody = tasks.filter((t) => t.assignees.length === 0);
    if (nobody.length > 0) groups.push({ key: "none", label: "Unassigned", tasks: nobody });
    return groups;
  }
  const field = group === "list" ? "listId" : "typeId";
  const known = group === "list" ? names.lists : names.types;
  const groups: TaskGroup<T>[] = known
    .map((n) => ({ key: n.id, label: n.name, color: n.color ?? undefined, tasks: tasks.filter((t) => t[field] === n.id) }))
    .filter((g) => g.tasks.length > 0);
  const ids = new Set(known.map((n) => n.id));
  const rest = tasks.filter((t) => t[field] === null || !ids.has(t[field] as string));
  if (rest.length > 0) groups.push({ key: "none", label: group === "list" ? "No list" : "No type", tasks: rest });
  return groups;
}
