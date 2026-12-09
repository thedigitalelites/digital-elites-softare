/**
 * Creating and changing tasks. The one place these rules live, shared by the
 * screens (server actions), the REST API, automations and imports, so a task
 * made by any of them is numbered, audited and announced the same way. Imports
 * nothing from Next.js. Callers check permission first.
 */
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db } from "@/db/client";
import {
  comments,
  lists,
  projects,
  statuses,
  tags,
  taskAssignees,
  taskChecklistItems,
  taskTags,
  taskTypes,
  taskWatchers,
  tasks,
  templates,
  users,
  type Priority,
  type Recurrence,
  type StatusCategory,
} from "@/db/schema";
import { emitEvent, writeAudit, type Origin } from "../audit-log";
import { formatDate, formatMinutes } from "../format";
import { notify } from "../notify";
import { creationDay, describeRecurrence, nextDates } from "../recurrence";
import { findMentions, reviewerFor } from "../task-rules";

/** Who is making the change. `id` is null for an automation or a service token. */
export type OpActor = { id: string | null; name: string; origin?: Origin };
export type OpResult<T> = { ok: true; value: T } | { ok: false; error: string };
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const no = (error: string): { ok: false; error: string } => ({ ok: false, error });
/** Runs inside the caller's transaction when there is one, so several changes stand or fall together. */
export const within = <T>(outer: Tx | undefined, fn: (tx: Tx) => Promise<T>): Promise<T> => (outer ? fn(outer) : db.transaction(fn));

export const ARCHIVED = "This project is archived. Restore it to make changes.";
export const GONE = "That task no longer exists.";
export const TASK_ARCHIVED = "This task is archived. Restore it to make changes.";
export const QA_USE_REVIEW = "A task is approved through its QA review. Open the task and use Review.";
export const QA_NOT_APPROVED = "This project requires QA. The task has to be approved in a QA review before it can be marked done.";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const utcToday = () => new Date().toISOString().slice(0, 10);

/** The task with the bits of its project that every change needs. */
export async function loadTask(taskId: string, tx: Tx | typeof db = db) {
  if (!UUID.test(taskId)) return null;
  const [row] = await tx
    .select({
      task: tasks,
      projectKey: projects.key,
      projectArchivedAt: projects.archivedAt,
      projectLeadId: projects.leadId,
      qaRequired: projects.qaRequired,
    })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .where(eq(tasks.id, taskId))
    .limit(1);
  if (!row) return null;
  return { ...row, ref: `${row.projectKey}-${row.task.number}` };
}

export async function statusInProject(statusId: string, projectId: string) {
  const [row] = await db
    .select()
    .from(statuses)
    .where(and(eq(statuses.id, statusId), eq(statuses.projectId, projectId)))
    .limit(1);
  return row ?? null;
}

export async function firstStatus(projectId: string, category: StatusCategory, tx: Tx | typeof db = db) {
  const [row] = await tx
    .select()
    .from(statuses)
    .where(and(eq(statuses.projectId, projectId), eq(statuses.category, category), isNull(statuses.qaStage)))
    .orderBy(asc(statuses.position))
    .limit(1);
  return row ?? null;
}

/** A status of the project by name, ignoring case. Lets automations and the API say "In review". */
export async function statusByName(projectId: string, name: string) {
  const [row] = await db
    .select()
    .from(statuses)
    .where(and(eq(statuses.projectId, projectId), sql`lower(${statuses.name}) = ${name.trim().toLowerCase()}`))
    .limit(1);
  return row ?? null;
}

export const taskLink = (projectId: string, taskId: string) => `/projects/${projectId}?task=${taskId}`;

export async function activeStaff(ids: string[], tx: Tx | typeof db = db) {
  if (ids.length === 0) return [];
  return tx
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(inArray(users.id, ids), eq(users.isActive, true), ne(users.role, "client")));
}

/** Every active team member: the people a text can @mention. */
export async function staffDirectory(tx: Tx | typeof db = db) {
  return tx
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(eq(users.isActive, true), ne(users.role, "client")));
}

async function mentionsIn(text: string, tx: Tx | typeof db = db): Promise<string[]> {
  if (!text.includes("@")) return [];
  return findMentions(text, await staffDirectory(tx));
}

/** People who follow the task: assignees, watchers and whoever made it. */
export async function followers(taskId: string, createdBy: string | null, tx: Tx | typeof db = db): Promise<string[]> {
  // One after the other: inside a transaction there is a single connection.
  const assigned = await tx.select({ userId: taskAssignees.userId }).from(taskAssignees).where(eq(taskAssignees.taskId, taskId));
  const watching = await tx.select({ userId: taskWatchers.userId }).from(taskWatchers).where(eq(taskWatchers.taskId, taskId));
  return [...new Set([...assigned.map((a) => a.userId), ...watching.map((w) => w.userId), ...(createdBy ? [createdBy] : [])])];
}

// Create ---------------------------------------------------------------------

export type NewTask = {
  projectId: string;
  title: string;
  description?: string;
  statusId?: string | null;
  listId?: string | null;
  parentId?: string | null;
  startDate?: string | null;
  dueDate?: string | null;
  priority?: Priority;
  assigneeIds?: string[];
  typeId?: string | null;
  estimateMinutes?: number | null;
  clientVisible?: boolean;
  clientTitle?: string;
  isMilestone?: boolean;
  recurrence?: Recurrence | null;
  recurrenceOf?: string | null;
  tagIds?: string[];
  watcherIds?: string[];
  /** Checklist lines to start with. */
  checklist?: string[];
  externalRef?: string | null;
  /** Imports bring hundreds of tasks at once: no notifications for those. */
  quiet?: boolean;
  /** Today in the workspace's time zone, for working out when a repeating task comes round. */
  today?: string;
};

export async function createTask(actor: OpActor, input: NewTask, outer?: Tx): Promise<OpResult<{ id: string; ref: string; projectId: string }>> {
  const { projectId, title, parentId } = input;
  const reader = outer ?? db;
  let listId = input.listId ?? null;

  if (parentId) {
    const [parent] = await reader
      .select()
      .from(tasks)
      .where(and(eq(tasks.id, parentId), eq(tasks.projectId, projectId)))
      .limit(1);
    if (!parent) return no("The parent task no longer exists.");
    if (parent.parentId) return no("Subtasks cannot have their own subtasks yet.");
    listId = parent.listId;
  }

  let status;
  if (input.statusId) {
    [status] = await reader
      .select()
      .from(statuses)
      .where(and(eq(statuses.id, input.statusId), eq(statuses.projectId, projectId)))
      .limit(1);
  } else {
    status = await firstStatus(projectId, "todo", reader);
  }
  if (!status) return no("That status no longer exists in this project.");
  if (status.qaStage === "approved") return no(QA_USE_REVIEW);

  if (listId) {
    const [list] = await reader
      .select({ id: lists.id })
      .from(lists)
      .where(and(eq(lists.id, listId), eq(lists.projectId, projectId)))
      .limit(1);
    if (!list) listId = null;
  }
  if (input.startDate && input.dueDate && input.dueDate < input.startDate) return no("The due date is before the start date.");

  const [home] = await reader.select({ qaRequired: projects.qaRequired }).from(projects).where(eq(projects.id, projectId)).limit(1);
  // Where QA is required, a new task cannot start out finished. Imports are the exception: they bring history.
  if (home?.qaRequired && !parentId && status.category === "done" && !input.quiet) return no(QA_NOT_APPROVED);

  const wanted = [...new Set(input.assigneeIds ?? [])];
  const assignees = await activeStaff(wanted, reader);
  if (assignees.length !== wanted.length) return no("Only active team members can be assigned.");
  const watchers = await activeStaff([...new Set(input.watcherIds ?? [])].filter((id) => !wanted.includes(id)), reader);
  const description = input.description ?? "";
  const mentions = await mentionsIn(description, reader);
  const rule = input.recurrence ?? null;
  const today = input.today ?? utcToday();

  const created = await within(outer, async (tx) => {
    // Taking the next number and bumping the counter in one statement keeps numbers unique.
    const [project] = await tx
      .update(projects)
      .set({ taskSeq: sql`${projects.taskSeq} + 1` })
      .where(and(eq(projects.id, projectId), isNull(projects.archivedAt)))
      .returning({ number: projects.taskSeq, key: projects.key });
    if (!project) return null;
    const [{ next }] = await tx
      .select({ next: sql<number>`coalesce(max(${tasks.position}), 0) + 1000` })
      .from(tasks)
      .where(eq(tasks.projectId, projectId));
    const [task] = await tx
      .insert(tasks)
      .values({
        projectId,
        listId,
        parentId: parentId ?? null,
        number: project.number,
        title,
        description,
        mentions,
        statusId: status.id,
        priority: input.priority ?? "normal",
        startDate: input.startDate ?? null,
        dueDate: input.dueDate ?? null,
        estimateMinutes: input.estimateMinutes ?? null,
        typeId: input.typeId ?? null,
        clientVisible: input.clientVisible ?? false,
        clientTitle: input.clientTitle ?? "",
        isMilestone: input.isMilestone ?? false,
        recurrence: rule,
        recurrenceNextOn: rule?.mode === "schedule" ? creationDay(nextDates(rule, { startDate: input.startDate ?? null, dueDate: input.dueDate ?? null }, today)) : null,
        recurrenceOf: input.recurrenceOf ?? null,
        externalRef: input.externalRef ?? null,
        position: next,
        completedAt: status.category === "done" ? new Date() : null,
        // An imported task that was already closed keeps its place without a review.
        qaApproved: status.category === "done" && input.quiet === true,
        createdBy: actor.id,
      })
      .returning({ id: tasks.id });
    const ref = `${project.key}-${project.number}`;
    if (assignees.length > 0) await tx.insert(taskAssignees).values(assignees.map((a) => ({ taskId: task.id, userId: a.id })));
    if (watchers.length > 0) await tx.insert(taskWatchers).values(watchers.map((w) => ({ taskId: task.id, userId: w.id })));
    if (input.tagIds?.length) {
      const found = await tx.select({ id: tags.id }).from(tags).where(inArray(tags.id, input.tagIds));
      if (found.length) await tx.insert(taskTags).values(found.map((t) => ({ taskId: task.id, tagId: t.id })));
    }
    const lines = (input.checklist ?? []).map((line) => line.trim()).filter(Boolean);
    if (lines.length) await tx.insert(taskChecklistItems).values(lines.map((line, position) => ({ taskId: task.id, title: line.slice(0, 300), position })));
    await writeAudit(
      { actorId: actor.id, action: "task.create", entityType: "task", entityId: task.id, summary: `created ${ref} ${title}`, origin: actor.origin, via: actor.id ? undefined : actor.name },
      tx,
    );
    if (!input.quiet) {
      const link = taskLink(projectId, task.id);
      if (assignees.length > 0) {
        await notify({ userIds: assignees.map((a) => a.id), actorId: actor.id, event: "assigned", module: "projects", title: `${actor.name} assigned you ${ref}: ${title}`, link }, tx);
      }
      const others = mentions.filter((id) => !assignees.some((a) => a.id === id));
      if (others.length > 0) {
        await notify({ userIds: others, actorId: actor.id, event: "mentioned", module: "projects", title: `${actor.name} mentioned you in ${ref}: ${title}`, link }, tx);
      }
    }
    return { id: task.id, ref, projectId };
  });
  if (!created) return no(ARCHIVED);
  return { ok: true, value: created };
}

// Repeating ------------------------------------------------------------------

/**
 * Makes the next task of a repeating series and hands the rule on to it, so
 * each series has one task that carries it. Returns the new task's reference,
 * or null when the task does not repeat.
 */
export async function spawnNext(tx: Tx, actor: OpActor, taskId: string, closedOn: string): Promise<string | null> {
  const [task] = await tx.select().from(tasks).where(eq(tasks.id, taskId)).for("update").limit(1);
  if (!task?.recurrence) return null;
  const rule = task.recurrence;
  const next = nextDates(rule, task, closedOn);
  const assigned = await tx.select({ userId: taskAssignees.userId }).from(taskAssignees).where(eq(taskAssignees.taskId, task.id));
  const watching = await tx.select({ userId: taskWatchers.userId }).from(taskWatchers).where(eq(taskWatchers.taskId, task.id));
  const tagRows = await tx.select({ tagId: taskTags.tagId }).from(taskTags).where(eq(taskTags.taskId, task.id));
  const lines = await tx
    .select({ title: taskChecklistItems.title })
    .from(taskChecklistItems)
    .where(and(eq(taskChecklistItems.taskId, task.id), eq(taskChecklistItems.kind, "item")))
    .orderBy(asc(taskChecklistItems.position));
  // People who have left since are dropped rather than stopping the series.
  const still = await activeStaff([...assigned.map((a) => a.userId), ...watching.map((w) => w.userId)], tx);
  const active = new Set(still.map((s) => s.id));
  await tx.update(tasks).set({ recurrence: null, recurrenceNextOn: null }).where(eq(tasks.id, task.id));
  const made = await createTask(
    actor,
    {
      projectId: task.projectId,
      title: task.title,
      description: task.description,
      listId: task.listId,
      parentId: task.parentId,
      priority: task.priority,
      startDate: next.startDate,
      dueDate: next.dueDate,
      assigneeIds: assigned.map((a) => a.userId).filter((id) => active.has(id)),
      watcherIds: watching.map((w) => w.userId).filter((id) => active.has(id)),
      tagIds: tagRows.map((t) => t.tagId),
      checklist: lines.map((l) => l.title),
      typeId: task.typeId,
      estimateMinutes: task.estimateMinutes,
      clientVisible: task.clientVisible,
      clientTitle: task.clientTitle,
      isMilestone: task.isMilestone,
      recurrence: rule,
      recurrenceOf: task.recurrenceOf ?? task.id,
      today: closedOn,
    },
    tx,
  );
  if (!made.ok) throw new Error(made.error);
  return made.value.ref;
}

/** Scheduled series whose next task is due to be made. Called by the worker; `today` is the workspace's date. */
export async function spawnDueRecurring(today: string, limit = 200): Promise<number> {
  let made = 0;
  for (let pass = 0; pass < 5 && made < limit; pass++) {
    const due = await db
      .select({ id: tasks.id })
      .from(tasks)
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .where(and(sql`${tasks.recurrence} is not null`, sql`${tasks.recurrence}->>'mode' = 'schedule'`, sql`${tasks.recurrenceNextOn} <= ${today}`, isNull(projects.archivedAt), isNull(tasks.archivedAt)))
      .orderBy(asc(tasks.recurrenceNextOn))
      .limit(limit - made);
    if (due.length === 0) break;
    for (const row of due) {
      const ref = await db.transaction((tx) => spawnNext(tx, { id: null, name: "Repeating task" }, row.id, today));
      if (ref) made += 1;
    }
  }
  return made;
}

// QA -------------------------------------------------------------------------

/** The reviewer's checklist for a task, copied from its type's template. Ticks are cleared for each new round. */
async function prepareQaChecklist(tx: Tx, taskId: string, typeId: string | null): Promise<void> {
  const existing = await tx
    .select({ id: taskChecklistItems.id })
    .from(taskChecklistItems)
    .where(and(eq(taskChecklistItems.taskId, taskId), eq(taskChecklistItems.kind, "qa")));
  if (existing.length > 0) {
    await tx
      .update(taskChecklistItems)
      .set({ done: false, doneBy: null, doneAt: null })
      .where(and(eq(taskChecklistItems.taskId, taskId), eq(taskChecklistItems.kind, "qa")));
    return;
  }
  if (!typeId) return;
  const [type] = await tx.select({ qaTemplateId: taskTypes.qaTemplateId }).from(taskTypes).where(eq(taskTypes.id, typeId)).limit(1);
  if (!type?.qaTemplateId) return;
  const [template] = await tx.select({ data: templates.data }).from(templates).where(eq(templates.id, type.qaTemplateId)).limit(1);
  const lines = (template?.data.items ?? []).map((item) => item.title.trim()).filter(Boolean);
  if (lines.length) await tx.insert(taskChecklistItems).values(lines.map((line, position) => ({ taskId, kind: "qa", title: line.slice(0, 300), position })));
}

// Update ---------------------------------------------------------------------

export type TaskChange = {
  title?: string;
  description?: string;
  statusId?: string;
  priority?: Priority;
  startDate?: string | null;
  dueDate?: string | null;
  /** Minutes, or null to clear. */
  estimateMinutes?: number | null;
  listId?: string | null;
  clientVisible?: boolean;
  clientTitle?: string;
  typeId?: string | null;
  isMilestone?: boolean;
  recurrence?: Recurrence | null;
  /** The board's drag and drop: where the task sits in its column. */
  position?: number;
};

export async function updateTask(
  actor: OpActor,
  taskId: string,
  change: TaskChange,
  opts: { viaReview?: boolean; today?: string; tx?: Tx } = {},
): Promise<OpResult<{ changed: boolean; ref: string; next?: string | null }>> {
  const found = await loadTask(taskId, opts.tx ?? db);
  if (!found) return no(GONE);
  if (found.projectArchivedAt) return no(ARCHIVED);
  const { task, ref } = found;
  if (task.archivedAt) return no(TASK_ARCHIVED);
  const today = opts.today ?? utcToday();
  const reader = opts.tx ?? db;

  const set: Partial<typeof tasks.$inferInsert> = {};
  const said: string[] = [];
  const changes: Record<string, [unknown, unknown]> = {};
  let sendToReview: { reviewerId: string | null } | null = null;
  let closing = false;
  let newMentions: string[] = [];

  if (change.title !== undefined && change.title !== task.title) {
    set.title = change.title;
    said.push("renamed it");
    changes.title = [task.title, change.title];
  }
  if (change.description !== undefined && change.description !== task.description) {
    set.description = change.description;
    const mentions = await mentionsIn(change.description, reader);
    set.mentions = mentions;
    newMentions = mentions.filter((id) => !task.mentions.includes(id));
    said.push("edited the description");
    changes.description = [task.description, change.description];
  }
  if (change.typeId !== undefined && change.typeId !== task.typeId) {
    let name = "Task";
    if (change.typeId) {
      const [type] = await reader.select({ name: taskTypes.name }).from(taskTypes).where(eq(taskTypes.id, change.typeId)).limit(1);
      if (!type) return no("That kind of task no longer exists.");
      name = type.name;
    }
    set.typeId = change.typeId;
    said.push(`set the type to ${name}`);
    changes.type = [task.typeId, change.typeId];
  }
  if (change.statusId !== undefined && change.statusId !== task.statusId) {
    const [status] = await reader
      .select()
      .from(statuses)
      .where(and(eq(statuses.id, change.statusId), eq(statuses.projectId, task.projectId)))
      .limit(1);
    if (!status) return no("That status no longer exists in this project.");
    const [before] = await reader.select().from(statuses).where(eq(statuses.id, task.statusId)).limit(1);
    const underQa = found.qaRequired && task.parentId === null;
    if (underQa && !opts.viaReview) {
      if (status.qaStage === "approved") return no(QA_USE_REVIEW);
      if (status.category === "done" && !task.qaApproved) return no(QA_NOT_APPROVED);
    }
    set.statusId = status.id;
    set.completedAt = status.category === "done" ? (task.completedAt ?? new Date()) : null;
    if (underQa) {
      if (status.qaStage === "ready") {
        const typeId = set.typeId !== undefined ? set.typeId : task.typeId;
        let typeReviewerId: string | null = null;
        if (typeId) {
          const [type] = await reader.select({ reviewerId: taskTypes.reviewerId }).from(taskTypes).where(eq(taskTypes.id, typeId)).limit(1);
          typeReviewerId = type?.reviewerId ?? null;
        }
        const reviewerId = reviewerFor({ typeReviewerId, leadId: found.projectLeadId });
        set.reviewerId = reviewerId;
        set.qaCycle = task.qaCycle + 1;
        set.qaApproved = false;
        sendToReview = { reviewerId };
      } else if (status.qaStage === "approved") {
        set.qaApproved = true;
      } else if (status.category !== "done") {
        // Back to work: an earlier approval no longer stands.
        set.qaApproved = false;
      }
    }
    closing = status.category === "done" && task.completedAt === null;
    said.push(`moved it to ${status.name}`);
    changes.status = [before?.name ?? "", status.name];
    if (before?.category !== status.category) changes.status_category = [before?.category ?? "", status.category];
    if ((task.completedAt !== null) !== (status.category === "done")) changes.done = [task.completedAt !== null, status.category === "done"];
  }
  if (change.priority !== undefined && change.priority !== task.priority) {
    set.priority = change.priority;
    said.push(`set priority to ${change.priority}`);
    changes.priority = [task.priority, change.priority];
  }
  const startDate = change.startDate !== undefined ? change.startDate : task.startDate;
  const dueDate = change.dueDate !== undefined ? change.dueDate : task.dueDate;
  if (startDate && dueDate && dueDate < startDate) return no("The due date is before the start date.");
  if (change.startDate !== undefined && change.startDate !== task.startDate) {
    set.startDate = change.startDate;
    said.push(change.startDate ? `set the start date to ${formatDate(change.startDate)}` : "cleared the start date");
    changes.start_date = [task.startDate, change.startDate];
  }
  if (change.dueDate !== undefined && change.dueDate !== task.dueDate) {
    set.dueDate = change.dueDate;
    said.push(change.dueDate ? `set the due date to ${formatDate(change.dueDate)}` : "cleared the due date");
    changes.due_date = [task.dueDate, change.dueDate];
  }
  if (change.estimateMinutes !== undefined && change.estimateMinutes !== task.estimateMinutes) {
    set.estimateMinutes = change.estimateMinutes;
    said.push(change.estimateMinutes ? `set the estimate to ${formatMinutes(change.estimateMinutes)}` : "cleared the estimate");
    changes.estimate_minutes = [task.estimateMinutes, change.estimateMinutes];
  }
  if (change.listId !== undefined && change.listId !== task.listId) {
    if (change.listId) {
      const [list] = await reader
        .select({ id: lists.id })
        .from(lists)
        .where(and(eq(lists.id, change.listId), eq(lists.projectId, task.projectId)))
        .limit(1);
      if (!list) return no("That list no longer exists in this project.");
    }
    set.listId = change.listId;
    said.push("moved it to another list");
    changes.list = [task.listId, change.listId];
  }
  if (change.clientVisible !== undefined && change.clientVisible !== task.clientVisible) {
    set.clientVisible = change.clientVisible;
    said.push(change.clientVisible ? "made it visible to the client" : "hid it from the client");
  }
  if (change.clientTitle !== undefined && change.clientTitle !== task.clientTitle) {
    set.clientTitle = change.clientTitle;
    said.push(change.clientTitle ? "set the title the client sees" : "cleared the title the client sees");
  }
  if (change.isMilestone !== undefined && change.isMilestone !== task.isMilestone) {
    set.isMilestone = change.isMilestone;
    said.push(change.isMilestone ? "marked it as a milestone" : "unmarked it as a milestone");
  }
  if (change.recurrence !== undefined && JSON.stringify(change.recurrence) !== JSON.stringify(task.recurrence)) {
    set.recurrence = change.recurrence;
    said.push(change.recurrence ? `set it to repeat: ${describeRecurrence(change.recurrence).toLowerCase()}` : "stopped it repeating");
  }
  // The day the next one is made follows the rule and the task's own dates.
  const rule = set.recurrence !== undefined ? set.recurrence : task.recurrence;
  if (set.recurrence !== undefined || (rule && (set.startDate !== undefined || set.dueDate !== undefined))) {
    set.recurrenceNextOn = rule?.mode === "schedule" ? creationDay(nextDates(rule, { startDate, dueDate }, today)) : null;
  }
  // A new place in the column is not worth an audit entry on its own.
  if (change.position !== undefined) set.position = change.position;

  if (Object.keys(set).length === 0) return { ok: true, value: { changed: false, ref } };
  const next = await within(opts.tx, async (tx) => {
    await tx
      .update(tasks)
      .set({ ...set, updatedAt: new Date() })
      .where(eq(tasks.id, task.id));
    const link = taskLink(task.projectId, task.id);
    if (said.length > 0) {
      await writeAudit(
        { actorId: actor.id, action: "task.update", entityType: "task", entityId: task.id, summary: `${ref}: ${said.join(", ")}`, changes, origin: actor.origin, via: actor.id ? undefined : actor.name },
        tx,
      );
    }
    if (newMentions.length > 0) {
      await notify({ userIds: newMentions, actorId: actor.id, event: "mentioned", module: "projects", title: `${actor.name} mentioned you in ${ref}: ${task.title}`, link }, tx);
    }
    if (sendToReview) {
      await prepareQaChecklist(tx, task.id, set.typeId !== undefined ? (set.typeId ?? null) : task.typeId);
      await writeAudit(
        { actorId: actor.id, action: "task.qa_submitted", entityType: "task", entityId: task.id, summary: `${ref}: sent for QA (round ${task.qaCycle + 1})`, origin: actor.origin, via: actor.id ? undefined : actor.name },
        tx,
      );
      if (sendToReview.reviewerId) {
        await notify(
          { userIds: [sendToReview.reviewerId], actorId: actor.id, event: "approval_needed", module: "projects", title: `${ref} is ready for your QA review: ${task.title}`, link },
          tx,
        );
      }
    }
    // Closing the last open task of a list is an event of its own, for automations.
    const listId = set.listId !== undefined ? set.listId : task.listId;
    if (closing && listId && !task.parentId) {
      const [open] = await tx
        .select({ id: tasks.id })
        .from(tasks)
        .where(and(eq(tasks.listId, listId), isNull(tasks.parentId), isNull(tasks.completedAt), isNull(tasks.archivedAt)))
        .limit(1);
      if (!open) {
        await emitEvent(
          { type: "list.completed", entityType: "task", entityId: task.id, actorId: actor.id, payload: { summary: `${ref} was the last open task in its list` }, origin: actor.origin },
          tx,
        );
      }
    }
    // A task that repeats after completion makes its successor the moment it is closed.
    if (closing && rule?.mode === "after_completion") return spawnNext(tx, { id: null, name: "Repeating task" }, task.id, today);
    return null;
  });
  return { ok: true, value: { changed: said.length > 0, ref, next } };
}

// Assignees ------------------------------------------------------------------

export async function setTaskAssignees(actor: OpActor, taskId: string, userIds: string[]): Promise<OpResult<{ added: number }>> {
  const found = await loadTask(taskId);
  if (!found) return no(GONE);
  if (found.projectArchivedAt) return no(ARCHIVED);
  const { task, ref } = found;
  if (task.archivedAt) return no(TASK_ARCHIVED);

  const wanted = [...new Set(userIds)];
  const valid = await activeStaff(wanted);
  if (valid.length !== wanted.length) return no("Only active team members can be assigned.");

  const added = await db.transaction(async (tx) => {
    const before = await tx
      .select({ userId: taskAssignees.userId, name: users.name })
      .from(taskAssignees)
      .innerJoin(users, eq(taskAssignees.userId, users.id))
      .where(eq(taskAssignees.taskId, task.id));
    const had = new Set(before.map((b) => b.userId));
    const same = had.size === valid.length && valid.every((v) => had.has(v.id));
    if (same) return 0;
    await tx.delete(taskAssignees).where(eq(taskAssignees.taskId, task.id));
    if (valid.length) {
      await tx.insert(taskAssignees).values(valid.map((v) => ({ taskId: task.id, userId: v.id })));
    }
    await tx.update(tasks).set({ updatedAt: new Date() }).where(eq(tasks.id, task.id));
    await writeAudit(
      {
        actorId: actor.id,
        action: "task.assign",
        entityType: "task",
        entityId: task.id,
        summary: valid.length ? `${ref}: assigned it to ${valid.map((v) => v.name).join(", ")}` : `${ref}: removed all assignees`,
        changes: {
          assignees: [
            before
              .map((b) => b.name)
              .sort()
              .join(", "),
            valid
              .map((v) => v.name)
              .sort()
              .join(", "),
          ],
        },
        origin: actor.origin,
        via: actor.id ? undefined : actor.name,
      },
      tx,
    );
    const newly = valid.filter((v) => !had.has(v.id)).map((v) => v.id);
    await notify(
      {
        userIds: newly,
        actorId: actor.id,
        event: "assigned",
        module: "projects",
        title: `${actor.name} assigned you ${ref}: ${task.title}`,
        link: taskLink(task.projectId, task.id),
      },
      tx,
    );
    return newly.length;
  });
  return { ok: true, value: { added } };
}

// Comments -------------------------------------------------------------------

/** A comment on a task. People it @mentions are told they were mentioned; everyone else following the task is told of the comment. */
export async function addComment(actor: OpActor, taskId: string, body: string, opts: { quiet?: boolean; tx?: Tx } = {}): Promise<OpResult<{ id: string }>> {
  const found = await loadTask(taskId, opts.tx ?? db);
  if (!found) return no(GONE);
  if (found.projectArchivedAt) return no(ARCHIVED);
  const { task, ref } = found;
  const mentions = opts.quiet ? [] : await mentionsIn(body, opts.tx ?? db);
  const id = await within(opts.tx, async (tx) => {
    const [row] = await tx.insert(comments).values({ taskId: task.id, authorId: actor.id, body, mentions }).returning({ id: comments.id });
    if (!opts.quiet) {
      const link = taskLink(task.projectId, task.id);
      const following = (await followers(task.id, task.createdBy, tx)).filter((userId) => !mentions.includes(userId));
      await notify({ userIds: mentions, actorId: actor.id, event: "mentioned", module: "projects", title: `${actor.name} mentioned you on ${ref}: ${task.title}`, link }, tx);
      await notify({ userIds: following, actorId: actor.id, event: "comment", module: "projects", title: `${actor.name} commented on ${ref}: ${task.title}`, link }, tx);
      await writeAudit({ actorId: actor.id, action: "task.comment", entityType: "task", entityId: task.id, summary: `${ref}: commented`, origin: actor.origin, via: actor.id ? undefined : actor.name }, tx);
    }
    return row.id;
  });
  return { ok: true, value: { id } };
}
