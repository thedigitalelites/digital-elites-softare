/** URL helpers shared by server and client components. */

export type SearchParams = Record<string, string | string[] | undefined>;

/** The first value of a search param, trimmed, or undefined. */
export function one(value: string | string[] | undefined): string | undefined {
  const v = Array.isArray(value) ? value[0] : value;
  const trimmed = v?.trim();
  return trimmed ? trimmed : undefined;
}

export const PROJECT_VIEWS = ["list", "board", "table", "calendar", "gantt"] as const;
export type ProjectView = (typeof PROJECT_VIEWS)[number];

export type ProjectQuery = {
  view?: string;
  assignee?: string;
  priority?: string;
  list?: string;
  type?: string;
  tag?: string;
  q?: string;
  /** How the list and table are grouped: status (the default), assignee, priority, list or type. */
  group?: string;
  /** How rows are ordered: manual (the default), due, priority, title or created. */
  sort?: string;
  /** The table's extra columns, comma separated. */
  cols?: string;
  month?: string;
  task?: string;
};

export function readProjectQuery(sp: SearchParams): ProjectQuery {
  return {
    view: one(sp.view),
    assignee: one(sp.assignee),
    priority: one(sp.priority),
    list: one(sp.list),
    type: one(sp.type),
    tag: one(sp.tag),
    group: one(sp.group),
    sort: one(sp.sort),
    cols: one(sp.cols),
    q: one(sp.q),
    month: one(sp.month),
    task: one(sp.task),
  };
}

/** A project URL that keeps the current view and filters, with some values changed or removed. */
export function projectHref(
  projectId: string,
  current: ProjectQuery = {},
  overrides: { [K in keyof ProjectQuery]?: string | null } = {},
): string {
  const merged: Record<string, string | null | undefined> = { ...current, ...overrides };
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(merged)) {
    if (value) sp.set(key, value);
  }
  const qs = sp.toString();
  return `/projects/${projectId}${qs ? `?${qs}` : ""}`;
}

export function taskHref(projectId: string, taskId: string): string {
  return `/projects/${projectId}?task=${taskId}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a well-formed id. Checked before an id from a URL is used in a query. */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}
