import "server-only";
import { and, asc, eq, gt, inArray, isNull } from "drizzle-orm";
import { db } from "@/db/client";
import { customFields, events, statuses, taskAssignees, tasks, users, projects, type CustomFieldEntity } from "@/db/schema";
import type { SessionUser } from "../auth";
import { CUSTOM_MONEY_AREA, type CustomFieldDef } from "../custom-fields";
import { seesMoney } from "../permissions";
import type { Custom } from "./serialize";

/** The custom fields of a kind of record, with whether this caller may see the money ones. */
export async function customFor(user: SessionUser, entity: CustomFieldEntity): Promise<Custom> {
  const defs: CustomFieldDef[] = await db
    .select({ id: customFields.id, label: customFields.label, type: customFields.type, options: customFields.options })
    .from(customFields)
    // Fields that belong to one project are left out: the API returns the fields every record of the kind has.
    .where(and(eq(customFields.entity, entity), isNull(customFields.archivedAt), isNull(customFields.projectId)))
    .orderBy(asc(customFields.position));
  return { defs, seesMoney: seesMoney(user, CUSTOM_MONEY_AREA[entity]) };
}

export type ApiTask = {
  id: string;
  projectId: string;
  ref: string;
  title: string;
  description: string;
  status: string;
  statusCategory: string;
  priority: string;
  startDate: string | null;
  dueDate: string | null;
  estimateMinutes: number | null;
  done: boolean;
  assignees: { id: string; name: string }[];
  createdAt: Date;
  updatedAt: Date;
  customValues: typeof tasks.$inferSelect.customValues;
};

/** Tasks for the API: by project, or one by id. Subtasks are included, unlike on the board. */
export async function apiTasks(filter: { projectId: string } | { id: string }, opts: { done?: boolean; assigneeId?: string } = {}): Promise<ApiTask[]> {
  const rows = await db
    .select({ task: tasks, key: projects.key, statusName: statuses.name, statusCategory: statuses.category })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .innerJoin(statuses, eq(tasks.statusId, statuses.id))
    .where("id" in filter ? eq(tasks.id, filter.id) : eq(tasks.projectId, filter.projectId))
    .orderBy(asc(tasks.number))
    .limit(5000);
  const ids = rows.map((r) => r.task.id);
  const assigned = ids.length
    ? await db
        .select({ taskId: taskAssignees.taskId, id: users.id, name: users.name })
        .from(taskAssignees)
        .innerJoin(users, eq(taskAssignees.userId, users.id))
        .where(inArray(taskAssignees.taskId, ids))
        .orderBy(asc(users.name))
    : [];
  const byTask = new Map<string, { id: string; name: string }[]>();
  for (const a of assigned) byTask.set(a.taskId, [...(byTask.get(a.taskId) ?? []), { id: a.id, name: a.name }]);
  return rows
    .map(({ task, key, statusName, statusCategory }) => ({
      id: task.id,
      projectId: task.projectId,
      ref: `${key}-${task.number}`,
      title: task.title,
      description: task.description,
      status: statusName,
      statusCategory,
      priority: task.priority,
      startDate: task.startDate,
      dueDate: task.dueDate,
      estimateMinutes: task.estimateMinutes,
      done: task.completedAt !== null,
      assignees: byTask.get(task.id) ?? [],
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
      customValues: task.customValues,
    }))
    .filter((t) => (opts.done === undefined || t.done === opts.done) && (!opts.assigneeId || t.assignees.some((a) => a.id === opts.assigneeId)));
}

/** Events after a sequence number, oldest first. */
export async function eventsAfter(sequence: number, limit: number) {
  return db.select().from(events).where(gt(events.seq, sequence)).orderBy(asc(events.seq)).limit(limit);
}
