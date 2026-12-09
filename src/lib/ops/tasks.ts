/**
 * Creating and changing tasks. The one place these rules live, shared by the
 * screens (server actions), the REST API and automations, so a task made by
 * any of them is numbered, audited and announced the same way. Imports
 * nothing from Next.js. Callers check permission first.
 */
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { lists, projects, statuses, taskAssignees, tasks, users, type Priority, type StatusCategory } from "@/db/schema";
import { writeAudit, type Origin } from "../audit-log";
import { formatDate, formatMinutes } from "../format";
import { notify } from "../notify";

/** Who is making the change. `id` is null for an automation or a service token. */
export type OpActor = { id: string | null; name: string; origin?: Origin };
export type OpResult<T> = { ok: true; value: T } | { ok: false; error: string };

const no = (error: string): { ok: false; error: string } => ({ ok: false, error });

export const ARCHIVED = "This project is archived. Restore it to make changes.";
export const GONE = "That task no longer exists.";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The task with the bits of its project that every change needs. */
export async function loadTask(taskId: string) {
  if (!UUID.test(taskId)) return null;
  const [row] = await db
    .select({ task: tasks, projectKey: projects.key, projectArchivedAt: projects.archivedAt })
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

export async function firstStatus(projectId: string, category: StatusCategory) {
  const [row] = await db
    .select()
    .from(statuses)
    .where(and(eq(statuses.projectId, projectId), eq(statuses.category, category)))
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

const taskLink = (projectId: string, taskId: string) => `/projects/${projectId}?task=${taskId}`;

async function activeStaff(ids: string[]) {
  if (ids.length === 0) return [];
  return db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(inArray(users.id, ids), eq(users.isActive, true), ne(users.role, "client")));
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
};

export async function createTask(actor: OpActor, input: NewTask): Promise<OpResult<{ id: string; ref: string; projectId: string }>> {
  const { projectId, title, parentId } = input;
  let listId = input.listId ?? null;

  if (parentId) {
    const [parent] = await db
      .select()
      .from(tasks)
      .where(and(eq(tasks.id, parentId), eq(tasks.projectId, projectId)))
      .limit(1);
    if (!parent) return no("The parent task no longer exists.");
    if (parent.parentId) return no("Subtasks cannot have their own subtasks yet.");
    listId = parent.listId;
  }

  const status = input.statusId ? await statusInProject(input.statusId, projectId) : await firstStatus(projectId, "todo");
  if (!status) return no("That status no longer exists in this project.");

  if (listId) {
    const [list] = await db
      .select({ id: lists.id })
      .from(lists)
      .where(and(eq(lists.id, listId), eq(lists.projectId, projectId)))
      .limit(1);
    if (!list) listId = null;
  }
  if (input.startDate && input.dueDate && input.dueDate < input.startDate) return no("The due date is before the start date.");

  const wanted = [...new Set(input.assigneeIds ?? [])];
  const assignees = await activeStaff(wanted);
  if (assignees.length !== wanted.length) return no("Only active team members can be assigned.");

  const created = await db.transaction(async (tx) => {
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
        description: input.description ?? "",
        statusId: status.id,
        priority: input.priority ?? "normal",
        startDate: input.startDate ?? null,
        dueDate: input.dueDate ?? null,
        position: next,
        completedAt: status.category === "done" ? new Date() : null,
        createdBy: actor.id,
      })
      .returning({ id: tasks.id });
    const ref = `${project.key}-${project.number}`;
    if (assignees.length > 0) {
      await tx.insert(taskAssignees).values(assignees.map((a) => ({ taskId: task.id, userId: a.id })));
    }
    await writeAudit(
      { actorId: actor.id, action: "task.create", entityType: "task", entityId: task.id, summary: `created ${ref} ${title}`, origin: actor.origin, via: actor.id ? undefined : actor.name },
      tx,
    );
    if (assignees.length > 0) {
      await notify(
        {
          userIds: assignees.map((a) => a.id),
          actorId: actor.id,
          event: "assigned",
          module: "projects",
          title: `${actor.name} assigned you ${ref}: ${title}`,
          link: taskLink(projectId, task.id),
        },
        tx,
      );
    }
    return { id: task.id, ref, projectId };
  });
  if (!created) return no(ARCHIVED);
  return { ok: true, value: created };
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
  /** The board's drag and drop: where the task sits in its column. */
  position?: number;
};

export async function updateTask(actor: OpActor, taskId: string, change: TaskChange): Promise<OpResult<{ changed: boolean; ref: string }>> {
  const found = await loadTask(taskId);
  if (!found) return no(GONE);
  if (found.projectArchivedAt) return no(ARCHIVED);
  const { task, ref } = found;

  const set: Partial<typeof tasks.$inferInsert> = {};
  const said: string[] = [];
  const changes: Record<string, [unknown, unknown]> = {};

  if (change.title !== undefined && change.title !== task.title) {
    set.title = change.title;
    said.push("renamed it");
    changes.title = [task.title, change.title];
  }
  if (change.description !== undefined && change.description !== task.description) {
    set.description = change.description;
    said.push("edited the description");
    changes.description = [task.description, change.description];
  }
  if (change.statusId !== undefined && change.statusId !== task.statusId) {
    const status = await statusInProject(change.statusId, task.projectId);
    if (!status) return no("That status no longer exists in this project.");
    const before = await statusInProject(task.statusId, task.projectId);
    set.statusId = status.id;
    set.completedAt = status.category === "done" ? (task.completedAt ?? new Date()) : null;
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
      const [list] = await db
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
  // A new place in the column is not worth an audit entry on its own.
  if (change.position !== undefined) set.position = change.position;

  if (Object.keys(set).length === 0) return { ok: true, value: { changed: false, ref } };
  await db.transaction(async (tx) => {
    await tx
      .update(tasks)
      .set({ ...set, updatedAt: new Date() })
      .where(eq(tasks.id, task.id));
    if (said.length > 0) {
      await writeAudit(
        { actorId: actor.id, action: "task.update", entityType: "task", entityId: task.id, summary: `${ref}: ${said.join(", ")}`, changes, origin: actor.origin, via: actor.id ? undefined : actor.name },
        tx,
      );
    }
  });
  return { ok: true, value: { changed: said.length > 0, ref } };
}

// Assignees ------------------------------------------------------------------

export async function setTaskAssignees(actor: OpActor, taskId: string, userIds: string[]): Promise<OpResult<{ added: number }>> {
  const found = await loadTask(taskId);
  if (!found) return no(GONE);
  if (found.projectArchivedAt) return no(ARCHIVED);
  const { task, ref } = found;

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
