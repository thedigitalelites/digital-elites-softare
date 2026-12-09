/**
 * Reading a ClickUp export and deciding what it becomes here. Three sources
 * end in the same shape: the workspace CSV export, a JSON file of tasks in
 * the form ClickUp's API returns, and the API itself (see ./clickup-api).
 * Nothing here touches the database, so the dry run and the import are the
 * same plan.
 *
 * How ClickUp maps: a Space becomes a folder, a Folder becomes a project, a
 * List becomes a list. A List that sits in no Folder becomes a project of its
 * own with one list.
 */
import type { Priority, StatusCategory } from "@/db/schema";
import { parseCsv } from "./csv";
import { todayInZone } from "./format";

export type CuTask = {
  id: string;
  name: string;
  description: string;
  status: string;
  /** Known from the API; worked out from the name for a CSV export. */
  statusCategory: StatusCategory | null;
  startDate: string | null;
  dueDate: string | null;
  parentId: string | null;
  /** Emails where the source has them, otherwise names. */
  assignees: string[];
  tags: string[];
  priority: Priority | null;
  space: string;
  folder: string | null;
  list: string;
  estimateMinutes: number | null;
  checklist: { title: string; done: boolean }[];
  comments: { text: string; by: string | null; at: string | null }[];
  attachments: { title: string; url: string }[];
  /** Custom fields, as the text ClickUp showed. */
  fields: Record<string, string>;
};

export type ReportLine = { kind: string; item: string; reason: string };
export type CuExport = { tasks: CuTask[]; report: ReportLine[] };

export const MAX_IMPORT_TASKS = 20_000;
export const MAX_IMPORT_BYTES = 25 * 1024 * 1024;

// Reading values --------------------------------------------------------------

const clean = (value: unknown): string => (value === null || value === undefined ? "" : String(value).trim());
const blank = (value: string) => value === "" || value.toLowerCase() === "null" || value === "[]" || value === "{}";

/** A date from ClickUp: milliseconds since 1970 as it exports them, or a date in words. */
export function readDate(value: unknown, timezone: string): string | null {
  const text = clean(value);
  if (blank(text)) return null;
  if (/^\d{11,14}$/.test(text)) return todayInZone(timezone, new Date(Number(text)));
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const parsed = Date.parse(text);
  return Number.isNaN(parsed) ? null : todayInZone(timezone, new Date(parsed));
}

/** "[one,two]" as ClickUp writes lists in a CSV cell, or a JSON array, or one value. */
export function readList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => clean(typeof v === "object" && v !== null ? ((v as Record<string, unknown>).name ?? (v as Record<string, unknown>).username ?? (v as Record<string, unknown>).email) : v)).filter(Boolean);
  const text = clean(value);
  if (blank(text)) return [];
  if (text.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (Array.isArray(parsed)) return readList(parsed);
    } catch {
      // Not JSON: ClickUp's own bracketed list, handled below.
    }
  }
  return text
    .replace(/^\[|\]$/g, "")
    .split(/,(?![^(]*\))/)
    .map((part) => part.trim().replace(/^"|"$/g, ""))
    .filter(Boolean);
}

export function readPriority(value: unknown): Priority | null {
  const raw = typeof value === "object" && value !== null ? clean((value as Record<string, unknown>).priority ?? (value as Record<string, unknown>).id) : clean(value);
  const text = raw.toLowerCase();
  if (text === "1" || text === "urgent") return "urgent";
  if (text === "2" || text === "high") return "high";
  if (text === "3" || text === "normal") return "normal";
  if (text === "4" || text === "low") return "low";
  return null;
}

/** Minutes from ClickUp's milliseconds, or from text such as "2h 30m". */
export function readEstimate(ms: unknown, text?: unknown): number | null {
  const raw = clean(ms);
  if (/^\d+$/.test(raw) && Number(raw) > 0) return Math.max(1, Math.round(Number(raw) / 60_000));
  const words = clean(text).toLowerCase();
  if (blank(words)) return null;
  const parts = [...words.matchAll(/(\d+(?:\.\d+)?)\s*(w|d|h|m)/g)];
  if (parts.length === 0) return null;
  const per: Record<string, number> = { w: 40 * 60, d: 8 * 60, h: 60, m: 1 };
  const total = parts.reduce((sum, [, n, unit]) => sum + Number(n) * per[unit], 0);
  return total > 0 ? Math.round(total) : null;
}

/** What a status counts as, from its name, when the source does not say. */
export function guessCategory(status: string): StatusCategory {
  const name = status.toLowerCase();
  if (/(^|\b)(done|complete|completed|closed|shipped|live|published|approved|won|cancel+ed|resolved)(\b|$)/.test(name)) return "done";
  if (/(^|\b)(to ?do|open|backlog|new|not started|planned|queued|upcoming|ideas?)(\b|$)/.test(name)) return "todo";
  return "in_progress";
}

const categoryOfType = (type: unknown): StatusCategory | null => {
  const text = clean(type).toLowerCase();
  if (text === "open") return "todo";
  if (text === "closed" || text === "done") return "done";
  if (text === "custom") return "in_progress";
  return null;
};

function readChecklist(value: unknown): { title: string; done: boolean }[] {
  let data: unknown = value;
  if (typeof value === "string") {
    const text = value.trim();
    if (blank(text)) return [];
    try {
      data = JSON.parse(text);
    } catch {
      return text.split(/\r?\n|;/).map((line) => ({ title: line.trim(), done: false })).filter((line) => line.title);
    }
  }
  const out: { title: string; done: boolean }[] = [];
  const item = (raw: unknown) => {
    if (typeof raw === "string") out.push({ title: raw.trim(), done: false });
    else if (raw && typeof raw === "object") {
      const o = raw as Record<string, unknown>;
      const title = clean(o.name ?? o.title);
      if (title) out.push({ title, done: o.resolved === true || o.checked === true || o.done === true });
    }
  };
  const walk = (node: unknown) => {
    if (Array.isArray(node)) {
      for (const entry of node) {
        // A list of checklists, each with its items; or a plain list of items.
        if (entry && typeof entry === "object" && Array.isArray((entry as Record<string, unknown>).items)) walk((entry as Record<string, unknown>).items);
        else item(entry);
      }
    } else if (node && typeof node === "object") {
      for (const entry of Object.values(node as Record<string, unknown>)) walk(entry);
    }
  };
  walk(data);
  return out.filter((line) => line.title).slice(0, 100);
}

function readComments(value: unknown, timezone: string): CuTask["comments"] {
  let data: unknown = value;
  if (typeof value === "string") {
    const text = value.trim();
    if (blank(text)) return [];
    try {
      data = JSON.parse(text);
    } catch {
      return [{ text, by: null, at: null }];
    }
  }
  if (!Array.isArray(data)) return [];
  return data
    .map((raw) => {
      if (typeof raw === "string") return { text: raw.trim(), by: null, at: null };
      const o = (raw ?? {}) as Record<string, unknown>;
      const user = (o.user ?? o.by) as Record<string, unknown> | string | undefined;
      const by = typeof user === "string" ? user : clean(user?.email ?? user?.username ?? user?.name);
      return { text: clean(o.comment_text ?? o.text ?? o.comment), by: by || null, at: readDate(o.date, timezone) };
    })
    .filter((c) => c.text);
}

function readAttachments(value: unknown): CuTask["attachments"] {
  let data: unknown = value;
  if (typeof value === "string") {
    const text = value.trim();
    if (blank(text)) return [];
    try {
      data = JSON.parse(text);
    } catch {
      return [...text.matchAll(/https?:\/\/[^\s,"'\]]+/g)].map(([url]) => ({ title: url.split("/").pop() || "Attachment", url }));
    }
  }
  if (!Array.isArray(data)) return [];
  return data
    .map((raw) => {
      if (typeof raw === "string") return { title: raw.split("/").pop() || "Attachment", url: raw };
      const o = (raw ?? {}) as Record<string, unknown>;
      return { title: clean(o.title ?? o.name) || "Attachment", url: clean(o.url ?? o.url_w_query) };
    })
    .filter((a) => /^https?:\/\//.test(a.url));
}

// CSV -------------------------------------------------------------------------

const KNOWN: Record<string, string[]> = {
  id: ["task id"],
  customId: ["task custom id"],
  name: ["task name", "name"],
  content: ["task content", "description content", "description"],
  status: ["status"],
  due: ["due date"],
  dueText: ["due date text"],
  start: ["start date"],
  startText: ["start date text"],
  parent: ["parent id"],
  attachments: ["attachments"],
  assignees: ["assignees", "assignee"],
  tags: ["tags"],
  priority: ["priority"],
  list: ["list name", "list"],
  folder: ["folder name", "folder name/path", "folder"],
  space: ["space name", "space"],
  estimate: ["time estimated", "time estimate"],
  estimateText: ["time estimated text"],
  checklists: ["checklists"],
  comments: ["comments"],
};
/** Columns of the export that are not custom fields and are not brought in. */
const IGNORED = ["date created", "date created text", "date updated", "date updated text", "date closed", "date closed text", "date done", "date done text", "assigned comments", "time spent", "time spent text", "rolled up time", "rolled up time text", "time logged", "time logged text", "task type", "linked tasks", "linked docs", "created by", "points", "sprint points", "url", "task url", "latest comment", "comment count"];

/** Reads ClickUp's workspace CSV export (Settings, Imports / Exports, or a List's "Export"). */
export function readClickUpCsv(text: string, timezone: string): CuExport {
  const rows = parseCsv(text.replace(/^﻿/, ""));
  const report: ReportLine[] = [];
  if (rows.length < 2) return { tasks: [], report: [{ kind: "file", item: "CSV", reason: "The file has no rows under its header." }] };
  const header = rows[0].map((h) => h.trim());
  const lower = header.map((h) => h.toLowerCase());
  const col: Record<string, number> = {};
  for (const [key, names] of Object.entries(KNOWN)) col[key] = lower.findIndex((h) => names.includes(h));
  if (col.name < 0) return { tasks: [], report: [{ kind: "file", item: "CSV", reason: 'There is no "Task Name" column, so this does not look like a ClickUp export.' }] };
  const used = new Set(Object.values(col).filter((i) => i >= 0));
  const fieldColumns = header.map((name, index) => ({ name, index })).filter(({ name, index }) => name && !used.has(index) && !IGNORED.includes(name.toLowerCase()));
  const get = (row: string[], key: string) => (col[key] >= 0 ? (row[col[key]] ?? "") : "");

  const tasks: CuTask[] = [];
  rows.slice(1).forEach((row, index) => {
    if (row.every((cell) => cell.trim() === "")) return;
    const name = get(row, "name").trim();
    if (!name) {
      report.push({ kind: "task", item: `Row ${index + 2}`, reason: "It has no task name." });
      return;
    }
    const status = get(row, "status").trim() || "Open";
    const fields: Record<string, string> = {};
    for (const { name: field, index: at } of fieldColumns) {
      const value = (row[at] ?? "").trim();
      if (!blank(value)) fields[field] = value.slice(0, 2000);
    }
    const folder = get(row, "folder").trim();
    tasks.push({
      id: get(row, "id").trim() || get(row, "customId").trim() || `row-${index + 2}`,
      name: name.slice(0, 300),
      description: get(row, "content").trim().toLowerCase() === "null" ? "" : get(row, "content").trim(),
      status,
      statusCategory: null,
      startDate: readDate(get(row, "start"), timezone) ?? readDate(get(row, "startText"), timezone),
      dueDate: readDate(get(row, "due"), timezone) ?? readDate(get(row, "dueText"), timezone),
      parentId: blank(get(row, "parent").trim()) ? null : get(row, "parent").trim(),
      assignees: readList(get(row, "assignees")),
      tags: readList(get(row, "tags")),
      priority: readPriority(get(row, "priority")),
      space: get(row, "space").trim() || "ClickUp",
      // ClickUp writes "hidden" for a List that sits directly in a Space.
      folder: blank(folder) || folder.toLowerCase() === "hidden" || folder === "-" ? null : folder,
      list: get(row, "list").trim() || "General",
      estimateMinutes: readEstimate(get(row, "estimate"), get(row, "estimateText")),
      checklist: readChecklist(get(row, "checklists")),
      comments: readComments(get(row, "comments"), timezone),
      attachments: readAttachments(get(row, "attachments")),
      fields,
    });
  });
  return { tasks, report };
}

// JSON ------------------------------------------------------------------------

type Json = Record<string, unknown>;

/** One task in the shape ClickUp's API returns. `spaceNames` fills in what the task itself leaves out. */
export function readApiTask(raw: Json, timezone: string, spaceNames: Record<string, string> = {}): CuTask | null {
  const name = clean(raw.name);
  const id = clean(raw.id);
  if (!name || !id) return null;
  const status = (raw.status ?? {}) as Json;
  const space = (raw.space ?? {}) as Json;
  const folder = (raw.folder ?? raw.project ?? {}) as Json;
  const list = (raw.list ?? {}) as Json;
  const fields: Record<string, string> = {};
  for (const field of (Array.isArray(raw.custom_fields) ? raw.custom_fields : []) as Json[]) {
    const label = clean(field.name);
    const value = fieldText(field);
    if (label && value) fields[label] = value.slice(0, 2000);
  }
  return {
    id,
    name: name.slice(0, 300),
    description: clean(raw.text_content ?? raw.description),
    status: clean(typeof raw.status === "string" ? raw.status : status.status) || "Open",
    statusCategory: categoryOfType(status.type),
    startDate: readDate(raw.start_date, timezone),
    dueDate: readDate(raw.due_date, timezone),
    parentId: clean(raw.parent) || null,
    assignees: ((Array.isArray(raw.assignees) ? raw.assignees : []) as Json[]).map((a) => clean(a.email) || clean(a.username)).filter(Boolean),
    tags: readList(raw.tags),
    priority: readPriority(raw.priority),
    space: clean(space.name) || spaceNames[clean(space.id)] || "ClickUp",
    folder: folder.hidden === true || blank(clean(folder.name)) || clean(folder.name).toLowerCase() === "hidden" ? null : clean(folder.name),
    list: clean(list.name) || "General",
    estimateMinutes: readEstimate(raw.time_estimate),
    checklist: readChecklist(raw.checklists),
    comments: readComments(raw.comments, timezone),
    attachments: readAttachments(raw.attachments),
    fields,
  };
}

/** A custom field's value as text. Dropdowns and labels are looked up in the field's own options. */
function fieldText(field: Json): string {
  const value = field.value;
  if (value === null || value === undefined || value === "") return "";
  const options = ((field.type_config as Json | undefined)?.options ?? []) as Json[];
  const optionName = (key: unknown) => {
    const hit = options.find((o) => o.id === key || o.orderindex === key || String(o.orderindex) === String(key));
    return clean(hit?.name ?? hit?.label);
  };
  switch (clean(field.type)) {
    case "drop_down":
      return optionName(value) || clean(value);
    case "labels":
      return (Array.isArray(value) ? value : [value]).map((v) => optionName(v) || clean(v)).join(", ");
    case "date":
      return /^\d{11,14}$/.test(clean(value)) ? new Date(Number(value)).toISOString().slice(0, 10) : clean(value);
    case "users":
      return (Array.isArray(value) ? (value as Json[]) : []).map((u) => clean(u.email) || clean(u.username)).join(", ");
    case "checkbox":
      return value === true || value === "true" ? "Yes" : "No";
    default:
      return typeof value === "object" ? JSON.stringify(value).slice(0, 500) : clean(value);
  }
}

/** Reads a JSON file: a list of tasks, `{ "tasks": [...] }`, or spaces holding folders, lists and tasks. */
export function readClickUpJson(text: string, timezone: string): CuExport {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^﻿/, ""));
  } catch {
    return { tasks: [], report: [{ kind: "file", item: "JSON", reason: "The file is not valid JSON." }] };
  }
  const tasks: CuTask[] = [];
  const report: ReportLine[] = [];
  const take = (raw: unknown, context: { space?: string; folder?: string | null; list?: string } = {}) => {
    if (!raw || typeof raw !== "object") return;
    const task = readApiTask(raw as Json, timezone);
    if (!task) {
      report.push({ kind: "task", item: clean((raw as Json).id) || "A task", reason: "It has no name or no id." });
      return;
    }
    if (context.space) task.space = context.space;
    if (context.folder !== undefined) task.folder = context.folder;
    if (context.list) task.list = context.list;
    tasks.push(task);
    for (const sub of (Array.isArray((raw as Json).subtasks) ? ((raw as Json).subtasks as Json[]) : [])) take({ ...sub, parent: sub.parent ?? task.id }, context);
  };
  const root = data as Json;
  if (Array.isArray(data)) data.forEach((t) => take(t));
  else if (Array.isArray(root?.tasks)) (root.tasks as unknown[]).forEach((t) => take(t));
  else if (Array.isArray(root?.spaces)) {
    for (const space of root.spaces as Json[]) {
      const spaceName = clean(space.name) || "ClickUp";
      for (const folder of (Array.isArray(space.folders) ? space.folders : []) as Json[]) {
        for (const list of (Array.isArray(folder.lists) ? folder.lists : []) as Json[]) {
          for (const t of (Array.isArray(list.tasks) ? list.tasks : []) as unknown[]) take(t, { space: spaceName, folder: clean(folder.name) || null, list: clean(list.name) || "General" });
        }
      }
      for (const list of (Array.isArray(space.lists) ? space.lists : []) as Json[]) {
        for (const t of (Array.isArray(list.tasks) ? list.tasks : []) as unknown[]) take(t, { space: spaceName, folder: null, list: clean(list.name) || "General" });
      }
    }
  } else report.push({ kind: "file", item: "JSON", reason: 'No tasks found. The file should be a list of tasks, or hold them under "tasks" or "spaces".' });
  return { tasks, report };
}

// Planning --------------------------------------------------------------------

export type PlanContext = {
  people: { id: string; name: string; email: string }[];
  /** References of tasks and projects imported before, such as "clickup:86abc". */
  existingRefs: Set<string>;
  /** Project keys already taken. */
  existingKeys: Set<string>;
};

export type PlannedProject = {
  ref: string;
  name: string;
  folder: string;
  key: string;
  lists: string[];
  statuses: { name: string; category: StatusCategory }[];
  fields: string[];
  /** True when a project with this reference was imported before: new tasks join it. */
  exists: boolean;
};

export type PlannedImportTask = Omit<CuTask, "assignees" | "parentId" | "statusCategory" | "space" | "folder"> & {
  ref: string;
  projectRef: string;
  parentRef: string | null;
  assigneeIds: string[];
};

export type ImportPlan = { folders: string[]; projects: PlannedProject[]; tasks: PlannedImportTask[]; report: ReportLine[]; summary: Record<string, number> };

const refOf = (id: string) => `clickup:${id}`;

/** A project key from a name: letters only, two to six of them, not taken yet. */
export function makeKey(name: string, taken: Set<string>): string {
  const words = name.toUpperCase().replace(/[^A-Z\s]/g, " ").split(/\s+/).filter(Boolean);
  let base = words.length === 0 ? "CU" : words.length === 1 ? words[0].slice(0, 4) : words.slice(0, 4).map((w) => w[0]).join("");
  if (base.length < 2) base = `${base}X`.slice(0, 2).padEnd(2, "X");
  if (!taken.has(base)) return base;
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  for (const a of letters) if (!taken.has(`${base.slice(0, 5)}${a}`)) return `${base.slice(0, 5)}${a}`;
  for (const a of letters) for (const b of letters) if (!taken.has(`${base.slice(0, 4)}${a}${b}`)) return `${base.slice(0, 4)}${a}${b}`;
  return `${base.slice(0, 3)}${letters[taken.size % 26]}${letters[(taken.size >> 5) % 26]}${letters[(taken.size >> 10) % 26]}`;
}

/** Decides what an export becomes: the same answer for the preview and for the import itself. */
export function planImport(source: CuExport, ctx: PlanContext): ImportPlan {
  const report: ReportLine[] = [...source.report];
  const byEmail = new Map(ctx.people.map((p) => [p.email.toLowerCase(), p.id]));
  const byName = new Map(ctx.people.map((p) => [p.name.toLowerCase(), p.id]));
  const unmatched = new Map<string, number>();
  const keys = new Set(ctx.existingKeys);
  const projects = new Map<string, PlannedProject>();
  const ids = new Set(source.tasks.map((t) => t.id));
  const parentOf = new Map(source.tasks.map((t) => [t.id, t.parentId]));
  const seen = new Set<string>();
  const tasks: PlannedImportTask[] = [];
  let already = 0;
  let flattened = 0;
  let orphaned = 0;

  if (source.tasks.length > MAX_IMPORT_TASKS) report.push({ kind: "file", item: `${source.tasks.length} tasks`, reason: `Only the first ${MAX_IMPORT_TASKS} are imported at a time. Export Space by Space for the rest.` });

  for (const task of source.tasks.slice(0, MAX_IMPORT_TASKS)) {
    const ref = refOf(task.id);
    if (seen.has(task.id)) {
      report.push({ kind: "task", item: task.name, reason: "It appears twice in the file; the second copy is skipped." });
      continue;
    }
    seen.add(task.id);
    if (ctx.existingRefs.has(ref)) {
      already += 1;
      continue;
    }
    const projectRef = task.folder ? `clickup:folder:${task.space}/${task.folder}` : `clickup:list:${task.space}/${task.list}`;
    let project = projects.get(projectRef);
    if (!project) {
      const name = (task.folder ?? task.list).slice(0, 120);
      const exists = ctx.existingRefs.has(projectRef);
      const key = exists ? "" : makeKey(name, keys);
      if (key) keys.add(key);
      project = { ref: projectRef, name, folder: task.space.slice(0, 60), key, lists: [], statuses: [], fields: [], exists };
      projects.set(projectRef, project);
    }
    if (!project.lists.some((l) => l.toLowerCase() === task.list.toLowerCase())) project.lists.push(task.list.slice(0, 120));
    if (!project.statuses.some((s) => s.name.toLowerCase() === task.status.toLowerCase())) {
      project.statuses.push({ name: task.status.slice(0, 60), category: task.statusCategory ?? guessCategory(task.status) });
    }
    for (const field of Object.keys(task.fields)) if (!project.fields.includes(field)) project.fields.push(field);

    const assigneeIds: string[] = [];
    for (const who of task.assignees) {
      const id = byEmail.get(who.toLowerCase()) ?? byName.get(who.toLowerCase());
      if (id) assigneeIds.push(id);
      else unmatched.set(who, (unmatched.get(who) ?? 0) + 1);
    }

    // One level of subtasks here: deeper ones are attached to the top task of their branch.
    let parentRef: string | null = null;
    if (task.parentId) {
      if (!ids.has(task.parentId)) orphaned += 1;
      else {
        let top = task.parentId;
        let hops = 0;
        while (parentOf.get(top) && ids.has(parentOf.get(top)!) && hops < 20) {
          top = parentOf.get(top)!;
          hops += 1;
        }
        if (hops > 0) flattened += 1;
        parentRef = refOf(top);
      }
    }
    tasks.push({
      id: task.id,
      name: task.name,
      description: task.description,
      status: task.status,
      startDate: task.startDate,
      dueDate: task.dueDate,
      tags: task.tags,
      priority: task.priority,
      list: task.list,
      estimateMinutes: task.estimateMinutes,
      checklist: task.checklist,
      comments: task.comments,
      attachments: task.attachments,
      fields: task.fields,
      ref,
      projectRef,
      parentRef,
      assigneeIds: [...new Set(assigneeIds)],
    });
  }

  // A subtask whose parent was imported in an earlier run cannot be told apart from an orphan here, so it comes in as a task.
  for (const project of projects.values()) {
    // Every project needs somewhere to start and somewhere to finish.
    if (!project.statuses.some((s) => s.category === "todo")) project.statuses.unshift({ name: "To do", category: "todo" });
    if (!project.statuses.some((s) => s.category === "done")) project.statuses.push({ name: "Done", category: "done" });
    if (project.fields.length > 30) {
      report.push({ kind: "custom field", item: project.name, reason: `It has ${project.fields.length} custom fields; the first 30 are kept.` });
      project.fields = project.fields.slice(0, 30);
    }
  }
  for (const [who, count] of unmatched) {
    report.push({ kind: "assignee", item: who, reason: `No active team member has this email or name. ${count} task${count === 1 ? " is" : "s are"} imported without this person.` });
  }
  if (already > 0) report.push({ kind: "task", item: `${already} task${already === 1 ? "" : "s"}`, reason: "Imported before, so skipped this time." });
  if (flattened > 0) report.push({ kind: "subtask", item: `${flattened} nested subtask${flattened === 1 ? "" : "s"}`, reason: "Subtasks go one level deep here, so these are attached to the top task of their branch." });
  if (orphaned > 0) report.push({ kind: "subtask", item: `${orphaned} subtask${orphaned === 1 ? "" : "s"}`, reason: "The parent task is not in this export, so these are imported as tasks of their own." });
  const fieldCount = [...projects.values()].reduce((sum, p) => sum + p.fields.length, 0);
  if (fieldCount > 0) report.push({ kind: "custom field", item: `${fieldCount} custom field${fieldCount === 1 ? "" : "s"}`, reason: "Brought in as text fields on their project, with the value ClickUp showed." });
  const attachmentCount = tasks.reduce((sum, t) => sum + t.attachments.length, 0);
  if (attachmentCount > 0) report.push({ kind: "attachment", item: `${attachmentCount} attachment${attachmentCount === 1 ? "" : "s"}`, reason: "Kept as links in the task description. The files themselves stay in ClickUp." });

  const list = [...projects.values()];
  return {
    folders: [...new Set(list.map((p) => p.folder))],
    projects: list,
    tasks,
    report,
    summary: {
      folders: new Set(list.map((p) => p.folder)).size,
      projects: list.filter((p) => !p.exists).length,
      lists: list.reduce((sum, p) => sum + p.lists.length, 0),
      tasks: tasks.filter((t) => !t.parentRef).length,
      subtasks: tasks.filter((t) => t.parentRef).length,
      comments: tasks.reduce((sum, t) => sum + t.comments.length, 0),
      checklistLines: tasks.reduce((sum, t) => sum + t.checklist.length, 0),
      tags: new Set(tasks.flatMap((t) => t.tags.map((tag) => tag.toLowerCase()))).size,
      peopleMatched: new Set(tasks.flatMap((t) => t.assigneeIds)).size,
      peopleNotMatched: unmatched.size,
      alreadyImported: already,
    },
  };
}

/** The description of an imported task: ClickUp's text, with its attachments listed as links underneath. */
export function importedDescription(task: Pick<CuTask, "description" | "attachments">): string {
  if (task.attachments.length === 0) return task.description.slice(0, 20000);
  const links = task.attachments.map((a) => `- [${a.title.replace(/[[\]]/g, "")}](${a.url})`).join("\n");
  return `${task.description}\n\n## Attachments in ClickUp\n${links}`.trim().slice(0, 20000);
}
