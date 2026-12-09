/**
 * Read side of the data access layer. Every function that returns project or
 * task data takes the signed-in user and applies the access rules itself, so
 * a page cannot forget to.
 */
import "server-only";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { db } from "@/db/client";
import {
  auditLog,
  clients,
  comments,
  folders,
  lists,
  notifications,
  projects,
  roles,
  statuses,
  tags,
  taskAssignees,
  taskDependencies,
  taskTags,
  tasks,
  timeEntries,
  users,
  type Priority,
} from "@/db/schema";
import { can, canViewProject, isStaff, seesMoney, seesProspects } from "./access";
import type { SessionUser } from "./auth";
import { addDays, escapeLike } from "./format";
import { canSeePrivateProject, visibleProjectSql } from "./project-data";

const count = sql<number>`count(*)::int`;

// People ---------------------------------------------------------------------

export type Person = { id: string; name: string };

/** Active team members, for assignee pickers. */
export async function listStaff(): Promise<Person[]> {
  return db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(eq(users.isActive, true), ne(users.role, "client")))
    .orderBy(asc(users.name));
}

export async function listUsers() {
  return db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: users.role,
      isActive: users.isActive,
      roleId: users.roleId,
      roleName: roles.name,
      roleKey: roles.key,
      twoFactorOn: sql<boolean>`${users.totpEnabledAt} is not null`,
      passwordSetAt: users.passwordSetAt,
      costRate: users.costRate,
      clientId: users.clientId,
      clientName: clients.name,
      lastLoginAt: users.lastLoginAt,
      mustChangePassword: users.mustChangePassword,
    })
    .from(users)
    .innerJoin(roles, eq(users.roleId, roles.id))
    .leftJoin(clients, eq(users.clientId, clients.id))
    .orderBy(asc(users.name));
}

// Clients --------------------------------------------------------------------

/**
 * Clients by default. Prospects (companies still in the sales pipeline) are
 * returned only when asked for, and pages ask only for people with Sales access.
 */
export async function listClients(
  opts: { includeArchived?: boolean; lifecycle?: "client" | "prospect" | "all" } = {},
) {
  const lifecycle = opts.lifecycle ?? "client";
  const projectCounts = db
    .select({ clientId: projects.clientId, n: count.as("n") })
    .from(projects)
    .where(isNull(projects.archivedAt))
    .groupBy(projects.clientId)
    .as("project_counts");
  return db
    .select({
      id: clients.id,
      name: clients.name,
      contactName: clients.contactName,
      contactEmail: clients.contactEmail,
      lifecycle: clients.lifecycle,
      archivedAt: clients.archivedAt,
      projectCount: sql<number>`coalesce(${projectCounts.n}, 0)`,
    })
    .from(clients)
    .leftJoin(projectCounts, eq(projectCounts.clientId, clients.id))
    .where(
      and(
        opts.includeArchived ? undefined : isNull(clients.archivedAt),
        lifecycle === "all" ? undefined : eq(clients.lifecycle, lifecycle),
      ),
    )
    .orderBy(asc(clients.name));
}

export async function getClient(id: string) {
  const [client] = await db.select().from(clients).where(eq(clients.id, id)).limit(1);
  if (!client) return null;
  const portalUsers = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      isActive: users.isActive,
      lastLoginAt: users.lastLoginAt,
      roleId: users.roleId,
      roleName: roles.name,
      passwordSetAt: users.passwordSetAt,
      twoFactorOn: sql<boolean>`${users.totpEnabledAt} is not null`,
    })
    .from(users)
    .innerJoin(roles, eq(users.roleId, roles.id))
    .where(and(eq(users.clientId, id), eq(users.role, "client")))
    .orderBy(asc(users.name));
  return { client, portalUsers };
}

// Projects -------------------------------------------------------------------

function taskCounts() {
  return db
    .select({
      projectId: tasks.projectId,
      total: count.as("total"),
      done: sql<number>`count(${tasks.completedAt})::int`.as("done"),
    })
    .from(tasks)
    .where(and(isNull(tasks.parentId), isNull(tasks.archivedAt)))
    .groupBy(tasks.projectId)
    .as("task_counts");
}

export type ProjectRow = Awaited<ReturnType<typeof listProjects>>[number];

export async function listProjects(
  user: SessionUser,
  opts: { clientId?: string; includeArchived?: boolean } = {},
) {
  if (!isStaff(user.role)) return [];
  const counts = taskCounts();
  // Private projects are listed only for the people on them.
  const where: (SQL | undefined)[] = [visibleProjectSql(user)];
  if (!opts.includeArchived) where.push(isNull(projects.archivedAt));
  if (opts.clientId) where.push(eq(projects.clientId, opts.clientId));
  return db
    .select({
      id: projects.id,
      name: projects.name,
      key: projects.key,
      status: projects.status,
      dueDate: projects.dueDate,
      clientId: projects.clientId,
      clientName: clients.name,
      clientVisible: projects.clientVisible,
      archivedAt: projects.archivedAt,
      folderId: projects.folderId,
      folderName: folders.name,
      folderPosition: folders.position,
      isPrivate: projects.isPrivate,
      total: sql<number>`coalesce(${counts.total}, 0)`,
      done: sql<number>`coalesce(${counts.done}, 0)`,
    })
    .from(projects)
    .leftJoin(clients, eq(projects.clientId, clients.id))
    .leftJoin(folders, eq(projects.folderId, folders.id))
    .leftJoin(counts, eq(counts.projectId, projects.id))
    .where(and(...where))
    .orderBy(asc(projects.name));
}

/** A project the user is allowed to see, or null. */
export async function getProject(user: SessionUser, id: string) {
  const [row] = await db
    .select({ project: projects, clientName: clients.name })
    .from(projects)
    .leftJoin(clients, eq(projects.clientId, clients.id))
    .where(eq(projects.id, id))
    .limit(1);
  if (!row || !canViewProject(user, row.project)) return null;
  if (isStaff(user.role) && !(await canSeePrivateProject(user, row.project))) return null;
  // The agreed fee and the billing rate are money on the client's record: they are
  // returned only to roles that may see money there, and blanked for everyone else.
  const money = seesMoney(user, "clients");
  return { ...row.project, contractValue: money ? row.project.contractValue : null, hourlyRate: money ? row.project.hourlyRate : null, clientName: row.clientName };
}

export type StatusRow = typeof statuses.$inferSelect;
export type ListRow = typeof lists.$inferSelect;

export async function getProjectMeta(projectId: string): Promise<{ statuses: StatusRow[]; lists: ListRow[] }> {
  const [statusRows, listRows] = await Promise.all([
    db.select().from(statuses).where(eq(statuses.projectId, projectId)).orderBy(asc(statuses.position)),
    db.select().from(lists).where(eq(lists.projectId, projectId)).orderBy(asc(lists.position)),
  ]);
  return { statuses: statusRows, lists: listRows };
}

// Tasks ----------------------------------------------------------------------

export type TaskFilters = {
  assigneeId?: string;
  priority?: Priority;
  listId?: string;
  typeId?: string;
  /** A tag's name, matched without regard to case. */
  tag?: string;
  q?: string;
};

export type TaskRow = {
  id: string;
  number: number;
  title: string;
  statusId: string;
  priority: Priority;
  startDate: string | null;
  dueDate: string | null;
  estimateMinutes: number | null;
  position: number;
  listId: string | null;
  typeId: string | null;
  isMilestone: boolean;
  /** True while a task this one waits for is still open. */
  blocked: boolean;
  /** Tasks this one waits for, for the timeline's arrows. */
  blockedBy: string[];
  tags: { name: string; color: string }[];
  done: boolean;
  assignees: Person[];
  subtaskTotal: number;
  subtaskDone: number;
};

async function assigneesFor(taskIds: string[]): Promise<Map<string, Person[]>> {
  const map = new Map<string, Person[]>();
  if (taskIds.length === 0) return map;
  const rows = await db
    .select({ taskId: taskAssignees.taskId, id: users.id, name: users.name })
    .from(taskAssignees)
    .innerJoin(users, eq(taskAssignees.userId, users.id))
    .where(inArray(taskAssignees.taskId, taskIds))
    .orderBy(asc(users.name));
  for (const r of rows) {
    const list = map.get(r.taskId) ?? [];
    list.push({ id: r.id, name: r.name });
    map.set(r.taskId, list);
  }
  return map;
}

/** Top-level tasks of a project. The caller must already have checked project access. */
export async function listTasks(projectId: string, filters: TaskFilters = {}): Promise<TaskRow[]> {
  const where: (SQL | undefined)[] = [eq(tasks.projectId, projectId), isNull(tasks.parentId), isNull(tasks.archivedAt)];
  if (filters.priority) where.push(eq(tasks.priority, filters.priority));
  if (filters.listId) where.push(eq(tasks.listId, filters.listId));
  if (filters.typeId) where.push(eq(tasks.typeId, filters.typeId));
  if (filters.tag) {
    where.push(
      sql`exists (select 1 from ${taskTags} inner join ${tags} on ${tags.id} = ${taskTags.tagId} where ${taskTags.taskId} = ${tasks.id} and lower(${tags.name}) = ${filters.tag.toLowerCase()})`,
    );
  }
  if (filters.q) where.push(ilike(tasks.title, `%${escapeLike(filters.q)}%`));
  if (filters.assigneeId) {
    where.push(
      sql`exists (select 1 from ${taskAssignees} where ${taskAssignees.taskId} = ${tasks.id} and ${taskAssignees.userId} = ${filters.assigneeId})`,
    );
  }
  const rows = await db
    .select({
      id: tasks.id,
      number: tasks.number,
      title: tasks.title,
      statusId: tasks.statusId,
      priority: tasks.priority,
      startDate: tasks.startDate,
      dueDate: tasks.dueDate,
      estimateMinutes: tasks.estimateMinutes,
      position: tasks.position,
      listId: tasks.listId,
      typeId: tasks.typeId,
      isMilestone: tasks.isMilestone,
      completedAt: tasks.completedAt,
    })
    .from(tasks)
    .where(and(...where))
    .orderBy(asc(tasks.position), asc(tasks.number))
    .limit(2000);

  const ids = rows.map((r) => r.id);
  const [assigneeMap, subRows, tagRows, depRows] = await Promise.all([
    assigneesFor(ids),
    ids.length
      ? db
          .select({
            parentId: tasks.parentId,
            total: count,
            done: sql<number>`count(${tasks.completedAt})::int`,
          })
          .from(tasks)
          .where(and(inArray(tasks.parentId, ids), isNull(tasks.archivedAt)))
          .groupBy(tasks.parentId)
      : Promise.resolve([]),
    ids.length
      ? db.select({ taskId: taskTags.taskId, name: tags.name, color: tags.color }).from(taskTags).innerJoin(tags, eq(taskTags.tagId, tags.id)).where(inArray(taskTags.taskId, ids)).orderBy(asc(tags.name))
      : Promise.resolve([]),
    ids.length
      ? db
          .select({ taskId: taskDependencies.taskId, blockedById: taskDependencies.blockedById, open: sql<boolean>`blocker.completed_at is null and blocker.archived_at is null` })
          .from(taskDependencies)
          .innerJoin(sql`tasks blocker`, sql`blocker.id = ${taskDependencies.blockedById}`)
          .where(inArray(taskDependencies.taskId, ids))
      : Promise.resolve([]),
  ]);
  const subMap = new Map(subRows.map((s) => [s.parentId, s]));
  const tagMap = new Map<string, { name: string; color: string }[]>();
  for (const t of tagRows) tagMap.set(t.taskId, [...(tagMap.get(t.taskId) ?? []), { name: t.name, color: t.color }]);

  return rows.map(({ completedAt, ...r }) => ({
    ...r,
    done: completedAt !== null,
    blocked: depRows.some((d) => d.taskId === r.id && d.open),
    blockedBy: depRows.filter((d) => d.taskId === r.id).map((d) => d.blockedById),
    tags: tagMap.get(r.id) ?? [],
    assignees: assigneeMap.get(r.id) ?? [],
    subtaskTotal: subMap.get(r.id)?.total ?? 0,
    subtaskDone: subMap.get(r.id)?.done ?? 0,
  }));
}

/** Everything the task panel shows. Returns null if the task is missing or not visible to the user. */
export async function getTaskDetail(user: SessionUser, taskId: string) {
  if (!isStaff(user.role)) return null;
  const [row] = await db
    .select({ task: tasks, projectKey: projects.key, projectName: projects.name, isPrivate: projects.isPrivate, leadId: projects.leadId })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .where(eq(tasks.id, taskId))
    .limit(1);
  if (!row) return null;
  if (!(await canSeePrivateProject(user, { id: row.task.projectId, isPrivate: row.isPrivate, leadId: row.leadId }))) return null;

  const [assigneeMap, subtasks, commentRows, activity, entries, parentRows] = await Promise.all([
    assigneesFor([taskId]),
    db
      .select({
        id: tasks.id,
        number: tasks.number,
        title: tasks.title,
        statusId: tasks.statusId,
        completedAt: tasks.completedAt,
      })
      .from(tasks)
      .where(and(eq(tasks.parentId, taskId), isNull(tasks.archivedAt)))
      .orderBy(asc(tasks.position), asc(tasks.number)),
    db
      .select({
        id: comments.id,
        body: comments.body,
        createdAt: comments.createdAt,
        authorId: comments.authorId,
        authorName: users.name,
      })
      .from(comments)
      .leftJoin(users, eq(comments.authorId, users.id))
      .where(eq(comments.taskId, taskId))
      .orderBy(asc(comments.createdAt)),
    db
      .select({
        id: auditLog.id,
        summary: auditLog.summary,
        createdAt: auditLog.createdAt,
        actorName: users.name,
      })
      .from(auditLog)
      .leftJoin(users, eq(auditLog.actorId, users.id))
      .where(and(eq(auditLog.entityType, "task"), eq(auditLog.entityId, taskId)))
      .orderBy(desc(auditLog.createdAt))
      .limit(30),
    db
      .select({
        id: timeEntries.id,
        userId: timeEntries.userId,
        userName: users.name,
        workDate: timeEntries.workDate,
        minutes: timeEntries.minutes,
        endedAt: timeEntries.endedAt,
        startedAt: timeEntries.startedAt,
        billable: timeEntries.billable,
        note: timeEntries.note,
      })
      .from(timeEntries)
      .innerJoin(users, eq(timeEntries.userId, users.id))
      .where(eq(timeEntries.taskId, taskId))
      .orderBy(desc(timeEntries.startedAt))
      .limit(50),
    row.task.parentId
      ? db
          .select({ id: tasks.id, number: tasks.number, title: tasks.title })
          .from(tasks)
          .where(eq(tasks.id, row.task.parentId))
          .limit(1)
      : Promise.resolve([]),
  ]);

  return {
    task: row.task,
    projectKey: row.projectKey,
    projectName: row.projectName,
    assignees: assigneeMap.get(taskId) ?? [],
    subtasks: subtasks.map(({ completedAt, ...s }) => ({ ...s, done: completedAt !== null })),
    comments: commentRows,
    activity,
    timeEntries: entries,
    trackedMinutes: entries.reduce((sum, e) => sum + e.minutes, 0),
    parent: parentRows[0] ?? null,
  };
}

export type MyTask = Awaited<ReturnType<typeof listMyTasks>>[number];

/** Open tasks assigned to the user, across all projects, soonest due first. */
export async function listMyTasks(user: SessionUser) {
  if (!isStaff(user.role)) return [];
  return db
    .select({
      id: tasks.id,
      number: tasks.number,
      title: tasks.title,
      priority: tasks.priority,
      dueDate: tasks.dueDate,
      projectId: projects.id,
      projectKey: projects.key,
      projectName: projects.name,
      statusName: statuses.name,
      statusColor: statuses.color,
    })
    .from(taskAssignees)
    .innerJoin(tasks, eq(taskAssignees.taskId, tasks.id))
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .innerJoin(statuses, eq(tasks.statusId, statuses.id))
    .where(
      and(eq(taskAssignees.userId, user.id), isNull(tasks.completedAt), isNull(tasks.archivedAt), isNull(projects.archivedAt), visibleProjectSql(user)),
    )
    .orderBy(sql`${tasks.dueDate} asc nulls last`, asc(tasks.createdAt))
    .limit(500);
}

// Time -----------------------------------------------------------------------

export type RunningTimer = {
  id: string;
  startedAt: Date;
  projectId: string;
  projectKey: string;
  taskId: string | null;
  taskNumber: number | null;
  taskTitle: string | null;
};

export async function getRunningTimer(userId: string): Promise<RunningTimer | null> {
  const [row] = await db
    .select({
      id: timeEntries.id,
      startedAt: timeEntries.startedAt,
      projectId: projects.id,
      projectKey: projects.key,
      taskId: tasks.id,
      taskNumber: tasks.number,
      taskTitle: tasks.title,
    })
    .from(timeEntries)
    .innerJoin(projects, eq(timeEntries.projectId, projects.id))
    .leftJoin(tasks, eq(timeEntries.taskId, tasks.id))
    .where(and(eq(timeEntries.userId, userId), isNull(timeEntries.endedAt)))
    .limit(1);
  return row ?? null;
}

/** Finished time entries for one person in the seven days starting at weekStart. */
export async function getTimesheet(userId: string, weekStart: string) {
  return db
    .select({
      id: timeEntries.id,
      workDate: timeEntries.workDate,
      minutes: timeEntries.minutes,
      billable: timeEntries.billable,
      note: timeEntries.note,
      projectId: projects.id,
      projectName: projects.name,
      projectKey: projects.key,
      taskId: tasks.id,
      taskNumber: tasks.number,
      taskTitle: tasks.title,
    })
    .from(timeEntries)
    .innerJoin(projects, eq(timeEntries.projectId, projects.id))
    .leftJoin(tasks, eq(timeEntries.taskId, tasks.id))
    .where(
      and(
        eq(timeEntries.userId, userId),
        isNotNull(timeEntries.endedAt),
        gte(timeEntries.workDate, weekStart),
        lte(timeEntries.workDate, addDays(weekStart, 6)),
      ),
    )
    .orderBy(asc(timeEntries.workDate), asc(timeEntries.startedAt));
}

/** Minutes tracked on a project, for the budget bar. */
export async function getProjectTrackedMinutes(projectId: string): Promise<number> {
  const [row] = await db
    .select({ minutes: sql<number>`coalesce(sum(${timeEntries.minutes}), 0)::int` })
    .from(timeEntries)
    .where(eq(timeEntries.projectId, projectId));
  return row?.minutes ?? 0;
}

// Home -----------------------------------------------------------------------

export async function getHomeStats(user: SessionUser, today: string, weekStart: string) {
  const mine = and(eq(taskAssignees.userId, user.id), isNull(tasks.completedAt), isNull(tasks.archivedAt), isNull(projects.archivedAt));
  const [taskStats] = await db
    .select({
      open: count,
      overdue: sql<number>`count(*) filter (where ${tasks.dueDate} < ${today})::int`,
      dueThisWeek: sql<number>`count(*) filter (where ${tasks.dueDate} >= ${today} and ${tasks.dueDate} <= ${addDays(weekStart, 6)})::int`,
    })
    .from(taskAssignees)
    .innerJoin(tasks, eq(taskAssignees.taskId, tasks.id))
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .where(mine);
  const [timeStats] = await db
    .select({ minutes: sql<number>`coalesce(sum(${timeEntries.minutes}), 0)::int` })
    .from(timeEntries)
    .where(
      and(
        eq(timeEntries.userId, user.id),
        gte(timeEntries.workDate, weekStart),
        lte(timeEntries.workDate, addDays(weekStart, 6)),
      ),
    );
  return {
    open: taskStats?.open ?? 0,
    overdue: taskStats?.overdue ?? 0,
    dueThisWeek: taskStats?.dueThisWeek ?? 0,
    minutesThisWeek: timeStats?.minutes ?? 0,
  };
}

export async function listRecentActivity(limit = 12) {
  return db
    .select({
      id: auditLog.id,
      summary: auditLog.summary,
      action: auditLog.action,
      createdAt: auditLog.createdAt,
      actorName: users.name,
    })
    .from(auditLog)
    .leftJoin(users, eq(auditLog.actorId, users.id))
    // Prospect entries belong to Sales and stay off the shared home page.
    .where(and(inArray(auditLog.entityType, ["task", "project", "client"]), sql`${auditLog.action} not like 'prospect.%'`))
    .orderBy(desc(auditLog.createdAt))
    .limit(limit);
}

// Search ---------------------------------------------------------------------

export async function searchAll(user: SessionUser, query: string) {
  const q = query.trim().slice(0, 100);
  if (!isStaff(user.role) || q.length < 2) return { tasks: [], projects: [], clients: [] };
  const pattern = `%${escapeLike(q)}%`;
  // "WEB-12" style keys match the task directly.
  const keyMatch = /^([a-z]{2,6})-(\d+)$/i.exec(q);
  const [taskRows, projectRows, clientRows] = await Promise.all([
    db
      .select({
        id: tasks.id,
        number: tasks.number,
        title: tasks.title,
        projectId: projects.id,
        projectKey: projects.key,
        done: sql<boolean>`${tasks.completedAt} is not null`,
      })
      .from(tasks)
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .where(
        and(
          isNull(projects.archivedAt),
          isNull(tasks.archivedAt),
          visibleProjectSql(user),
          keyMatch
            ? or(
                ilike(tasks.title, pattern),
                and(eq(projects.key, keyMatch[1].toUpperCase()), eq(tasks.number, Number(keyMatch[2]))),
              )
            : ilike(tasks.title, pattern),
        ),
      )
      .orderBy(desc(tasks.updatedAt))
      .limit(25),
    db
      .select({ id: projects.id, name: projects.name, key: projects.key })
      .from(projects)
      .where(and(isNull(projects.archivedAt), visibleProjectSql(user), or(ilike(projects.name, pattern), ilike(projects.key, pattern))))
      .orderBy(asc(projects.name))
      .limit(10),
    db
      .select({ id: clients.id, name: clients.name })
      .from(clients)
      .where(
        and(
          isNull(clients.archivedAt),
          ilike(clients.name, pattern),
          seesProspects(user) ? undefined : eq(clients.lifecycle, "client"),
        ),
      )
      .orderBy(asc(clients.name))
      .limit(10),
  ]);
  // Each kind of result is returned only when the person's role opens that area.
  const seesProjects = can(user, "projects");
  return { tasks: seesProjects ? taskRows : [], projects: seesProjects ? projectRows : [], clients: can(user, "clients") ? clientRows : [] };
}

// Notifications --------------------------------------------------------------

/** Unread counts per module, for the filter tabs. */
export async function countUnreadByModule(userId: string): Promise<Record<string, number>> {
  const rows = await db
    .select({ module: notifications.module, n: count })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.inApp, true), isNull(notifications.readAt)))
    .groupBy(notifications.module);
  return Object.fromEntries(rows.map((r) => [r.module, r.n]));
}

/** The person's notification centre. In-app can be switched off per event; those rows only drive email or push. */
export async function listNotifications(userId: string, filter: { module?: string; unreadOnly?: boolean } = {}) {
  return db
    .select({
      id: notifications.id,
      kind: notifications.kind,
      module: notifications.module,
      title: notifications.title,
      link: notifications.link,
      readAt: notifications.readAt,
      createdAt: notifications.createdAt,
      actorName: users.name,
    })
    .from(notifications)
    .leftJoin(users, eq(notifications.actorId, users.id))
    .where(
      and(
        eq(notifications.userId, userId),
        eq(notifications.inApp, true),
        filter.module ? eq(notifications.module, filter.module) : undefined,
        filter.unreadOnly ? isNull(notifications.readAt) : undefined,
      ),
    )
    .orderBy(desc(notifications.createdAt))
    .limit(100);
}

export async function countUnread(userId: string): Promise<number> {
  const [row] = await db
    .select({ n: count })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.inApp, true), isNull(notifications.readAt)));
  return row?.n ?? 0;
}

// Audit ----------------------------------------------------------------------

export const AUDIT_PAGE_SIZE = 50;

export async function listAudit(user: SessionUser, page: number) {
  if (!can(user, "audit")) return [];
  return db
    .select({
      id: auditLog.id,
      action: auditLog.action,
      summary: auditLog.summary,
      createdAt: auditLog.createdAt,
      actorName: users.name,
      actorId: auditLog.actorId,
      via: sql<string | null>`${auditLog.meta}->>'via'`,
    })
    .from(auditLog)
    .leftJoin(users, eq(auditLog.actorId, users.id))
    .orderBy(desc(auditLog.createdAt))
    .limit(AUDIT_PAGE_SIZE + 1)
    .offset((page - 1) * AUDIT_PAGE_SIZE);
}

// Client portal --------------------------------------------------------------

/** Shared, unarchived projects of the client account the user belongs to. */
export async function listPortalProjects(user: SessionUser) {
  if (isStaff(user.role) || !user.clientId) return [];
  const counts = db
    .select({
      projectId: tasks.projectId,
      total: count.as("total"),
      done: sql<number>`count(${tasks.completedAt})::int`.as("done"),
    })
    .from(tasks)
    .where(and(isNull(tasks.parentId), isNull(tasks.archivedAt), eq(tasks.clientVisible, true)))
    .groupBy(tasks.projectId)
    .as("portal_counts");
  return db
    .select({
      id: projects.id,
      name: projects.name,
      status: projects.status,
      dueDate: projects.dueDate,
      total: sql<number>`coalesce(${counts.total}, 0)`,
      done: sql<number>`coalesce(${counts.done}, 0)`,
    })
    .from(projects)
    .leftJoin(counts, eq(counts.projectId, projects.id))
    .where(
      and(eq(projects.clientId, user.clientId), eq(projects.clientVisible, true), isNull(projects.archivedAt)),
    )
    .orderBy(asc(projects.name));
}

/**
 * One shared project with the tasks marked visible to the client. Exposes
 * only what a client should see: no descriptions, comments, time or people.
 */
export async function getPortalProject(user: SessionUser, projectId: string) {
  if (isStaff(user.role)) return null;
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!project || !canViewProject(user, project)) return null;
  const rows = await db
    .select({
      id: tasks.id,
      // The client reads the title written for them when there is one.
      title: sql<string>`coalesce(nullif(${tasks.clientTitle}, ''), ${tasks.title})`,
      dueDate: tasks.dueDate,
      done: sql<boolean>`${tasks.completedAt} is not null`,
      statusName: statuses.name,
      statusCategory: statuses.category,
      statusColor: statuses.color,
    })
    .from(tasks)
    .innerJoin(statuses, eq(tasks.statusId, statuses.id))
    .where(and(eq(tasks.projectId, projectId), isNull(tasks.parentId), isNull(tasks.archivedAt), eq(tasks.clientVisible, true)))
    .orderBy(asc(statuses.position), asc(tasks.position));
  return {
    project: {
      id: project.id,
      name: project.name,
      status: project.status,
      startDate: project.startDate,
      dueDate: project.dueDate,
    },
    tasks: rows,
  };
}
