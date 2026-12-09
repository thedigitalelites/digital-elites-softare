/**
 * Read side for the parts of Projects added in milestone 7: folders, private
 * projects and their members, task types and tags, and everything the task
 * panel shows beyond the task itself. Every function applies the access rules.
 */
import "server-only";
import { and, asc, desc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db/client";
import {
  comments,
  automations,
  clients,
  customFields,
  deals,
  folders,
  invoices,
  leaveRequests,
  projectMembers,
  projects,
  qaReviews,
  savedViews,
  statuses,
  tags,
  taskChecklistItems,
  taskDependencies,
  taskLinks,
  taskTags,
  taskTypes,
  taskAssignees,
  taskWatchers,
  tasks,
  templates,
  users,
  workspace,
} from "@/db/schema";
import { can } from "./access";
import type { SessionUser } from "./auth";
import { canSwitchAutomation } from "./automation/access";
import { addDays } from "./format";
import { percent, qaStats } from "./task-rules";
import { buildWorkload, type LoadTask } from "./workload";
import type { LinkType } from "./ops/task-extras";
import { templateOptions } from "./template-data";

// Folders, members and private projects ---------------------------------------

export async function listFolders() {
  return db.select({ id: folders.id, name: folders.name, position: folders.position }).from(folders).orderBy(asc(folders.position), asc(folders.name));
}

/** People who manage settings see every project, so a private one can never be orphaned. */
export const seesAllProjects = (user: SessionUser): boolean => can(user, "settings", "edit");

/**
 * The condition that keeps private projects from people who are not on them.
 * For queries that have `projects` in their FROM. Undefined means no limit.
 */
export function visibleProjectSql(user: SessionUser): SQL | undefined {
  if (seesAllProjects(user)) return undefined;
  return sql`("projects"."is_private" = false or "projects"."lead_id" = ${user.id} or exists (select 1 from project_members pm where pm.project_id = "projects"."id" and pm.user_id = ${user.id}))`;
}

/** Whether a team member may open this project, given that their role opens Projects at all. */
export async function canSeePrivateProject(user: SessionUser, project: { id: string; isPrivate: boolean; leadId: string | null }): Promise<boolean> {
  if (!project.isPrivate || seesAllProjects(user) || project.leadId === user.id) return true;
  const [row] = await db
    .select({ userId: projectMembers.userId })
    .from(projectMembers)
    .where(and(eq(projectMembers.projectId, project.id), eq(projectMembers.userId, user.id)))
    .limit(1);
  return Boolean(row);
}

export async function listProjectMembers(projectId: string) {
  return db
    .select({ id: users.id, name: users.name, role: projectMembers.role, isActive: users.isActive })
    .from(projectMembers)
    .innerJoin(users, eq(projectMembers.userId, users.id))
    .where(eq(projectMembers.projectId, projectId))
    .orderBy(asc(users.name));
}

/** Project templates for the "Create a project" form, with the automations this person could switch on from it. */
export async function projectTemplateOptions(user: SessionUser) {
  const options = await templateOptions("project");
  const keys = [...new Set(options.flatMap((o) => o.automations))];
  const rows = keys.length
    ? await db
        .select({ templateKey: automations.templateKey, name: automations.name, module: automations.module, enabled: automations.enabled })
        .from(automations)
        .where(inArray(automations.templateKey, keys))
    : [];
  return options.map((option) => ({
    ...option,
    automations: option.automations
      .map((key) => rows.find((row) => row.templateKey === key))
      .filter((row): row is (typeof rows)[number] => Boolean(row) && !row!.enabled && canSwitchAutomation(user, row!))
      .map((row) => ({ key: row.templateKey as string, name: row.name })),
  }));
}

// Workload ----------------------------------------------------------------------

/** What each person has on over the coming weeks. Tasks in private projects the viewer is not on are left out. */
export async function getWorkload(user: SessionUser, weekStarts: string[]) {
  const first = weekStarts[0];
  const last = addDays(weekStarts[weekStarts.length - 1], 6);
  const [people, rows, leave, [ws]] = await Promise.all([
    db
      .select({ id: users.id, name: users.name, weeklyCapacityMinutes: users.weeklyCapacityMinutes })
      .from(users)
      .where(and(eq(users.isActive, true), sql`${users.role} <> 'client'`))
      .orderBy(asc(users.name)),
    db
      .select({ id: tasks.id, title: tasks.title, number: tasks.number, projectId: tasks.projectId, projectKey: projects.key, dueDate: tasks.dueDate, startDate: tasks.startDate, estimateMinutes: tasks.estimateMinutes, userId: taskAssignees.userId })
      .from(tasks)
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .innerJoin(taskAssignees, eq(taskAssignees.taskId, tasks.id))
      .where(and(isNull(tasks.completedAt), isNull(tasks.archivedAt), isNull(projects.archivedAt), visibleProjectSql(user)))
      .limit(5000),
    db
      .select({ userId: leaveRequests.userId, startDate: leaveRequests.startDate, endDate: leaveRequests.endDate })
      .from(leaveRequests)
      .where(and(eq(leaveRequests.status, "approved"), sql`${leaveRequests.endDate} >= ${first}`, sql`${leaveRequests.startDate} <= ${last}`)),
    db.select({ weekendDays: workspace.weekendDays }).from(workspace).where(eq(workspace.id, 1)).limit(1),
  ]);
  const byTask = new Map<string, LoadTask>();
  for (const row of rows) {
    const task = byTask.get(row.id) ?? { id: row.id, title: row.title, ref: `${row.projectKey}-${row.number}`, projectId: row.projectId, dueDate: row.dueDate, startDate: row.startDate, estimateMinutes: row.estimateMinutes, assigneeIds: [] };
    task.assigneeIds.push(row.userId);
    byTask.set(row.id, task);
  }
  return buildWorkload({ people, tasks: [...byTask.values()], weekStarts, leave, weekend: ws?.weekendDays ?? [0, 6] });
}

// QA ---------------------------------------------------------------------------

/** Tasks waiting for a QA review, oldest first. Private projects the viewer is not on are left out. */
export async function listQaQueue(user: SessionUser) {
  return db
    .select({
      id: tasks.id,
      number: tasks.number,
      title: tasks.title,
      projectId: projects.id,
      projectKey: projects.key,
      projectName: projects.name,
      reviewerId: tasks.reviewerId,
      reviewerName: users.name,
      qaCycle: tasks.qaCycle,
      dueDate: tasks.dueDate,
      updatedAt: tasks.updatedAt,
    })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .innerJoin(statuses, eq(tasks.statusId, statuses.id))
    .leftJoin(users, eq(tasks.reviewerId, users.id))
    .where(and(eq(statuses.qaStage, "ready"), eq(projects.qaRequired, true), isNull(tasks.archivedAt), isNull(tasks.parentId), isNull(projects.archivedAt), visibleProjectSql(user)))
    .orderBy(asc(tasks.updatedAt))
    .limit(300);
}

// My Work ---------------------------------------------------------------------

/** Where someone has @mentioned this person lately: in comments, and in the descriptions of open tasks. */
export async function listMyMentions(user: SessionUser, sinceDays = 14) {
  const me = sql`${JSON.stringify([user.id])}::jsonb`;
  const [inComments, inDescriptions] = await Promise.all([
    db
      .select({
        key: comments.id,
        taskId: tasks.id,
        number: tasks.number,
        title: tasks.title,
        projectId: projects.id,
        projectKey: projects.key,
        by: users.name,
        text: comments.body,
        at: comments.createdAt,
      })
      .from(comments)
      .innerJoin(tasks, eq(comments.taskId, tasks.id))
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .leftJoin(users, eq(comments.authorId, users.id))
      .where(
        and(
          sql`${comments.mentions} @> ${me}`,
          sql`${comments.createdAt} >= now() - make_interval(days => ${sinceDays})`,
          isNull(tasks.archivedAt),
          isNull(projects.archivedAt),
          visibleProjectSql(user),
        ),
      )
      .orderBy(desc(comments.createdAt))
      .limit(20),
    db
      .select({ key: tasks.id, taskId: tasks.id, number: tasks.number, title: tasks.title, projectId: projects.id, projectKey: projects.key, at: tasks.updatedAt })
      .from(tasks)
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .where(and(sql`${tasks.mentions} @> ${me}`, isNull(tasks.completedAt), isNull(tasks.archivedAt), isNull(projects.archivedAt), visibleProjectSql(user)))
      .orderBy(desc(tasks.updatedAt))
      .limit(20),
  ]);
  return [
    ...inComments.map((c) => ({ ...c, where: "comment" as const, by: c.by ?? "Someone who has left" })),
    ...inDescriptions.map((d) => ({ ...d, where: "description" as const, by: null, text: null })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
}

/** Tasks waiting for this person's QA review. */
export async function listMyReviews(user: SessionUser) {
  return (await listQaQueue(user)).filter((task) => task.reviewerId === user.id);
}

/** First-pass approval and rework per person, from the reviews since a date. */
export async function getQaReport(user: SessionUser, since: string) {
  const [rows, people] = await Promise.all([
    db
      .select({ taskId: qaReviews.taskId, cycle: qaReviews.cycle, result: qaReviews.result, assigneeIds: qaReviews.assigneeIds })
      .from(qaReviews)
      .innerJoin(tasks, eq(qaReviews.taskId, tasks.id))
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .where(and(sql`${qaReviews.createdAt} >= ${since}::date`, visibleProjectSql(user)))
      .limit(20000),
    db.select({ id: users.id, name: users.name }).from(users),
  ]);
  const stats = qaStats(rows);
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const perPerson = [...stats]
    .map(([id, s]) => ({ id, name: nameOf.get(id) ?? "Someone who has left", ...s, firstPassRate: percent(s.firstPass, s.reviewed) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const firsts = new Map<string, string>();
  for (const row of rows) if (row.cycle === 1) firsts.set(row.taskId, row.result);
  const reviewedTasks = new Set(rows.map((r) => r.taskId)).size;
  return {
    perPerson,
    reviews: rows.length,
    reviewedTasks,
    firstPassRate: percent([...firsts.values()].filter((r) => r === "approved").length, firsts.size),
    reworkRounds: rows.filter((r) => r.result === "changes_needed").length,
  };
}

// Types, tags and views ---------------------------------------------------------

export type TaskTypeRow = Awaited<ReturnType<typeof listTaskTypes>>[number];

export async function listTaskTypes() {
  return db
    .select({
      id: taskTypes.id,
      name: taskTypes.name,
      color: taskTypes.color,
      reviewerId: taskTypes.reviewerId,
      reviewerName: users.name,
      qaTemplateId: taskTypes.qaTemplateId,
      qaTemplateName: templates.name,
    })
    .from(taskTypes)
    .leftJoin(users, eq(taskTypes.reviewerId, users.id))
    .leftJoin(templates, eq(taskTypes.qaTemplateId, templates.id))
    .orderBy(asc(taskTypes.position), asc(taskTypes.name));
}

export async function listTags() {
  return db.select({ id: tags.id, name: tags.name, color: tags.color }).from(tags).orderBy(asc(tags.name));
}

/** The names of the tags in use on a project's tasks, for the filter bar. */
export async function listProjectTagNames(projectId: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ name: tags.name })
    .from(taskTags)
    .innerJoin(tags, eq(taskTags.tagId, tags.id))
    .innerJoin(tasks, eq(taskTags.taskId, tasks.id))
    .where(and(eq(tasks.projectId, projectId), isNull(tasks.archivedAt)))
    .orderBy(asc(tags.name));
  return rows.map((r) => r.name);
}

export async function listSavedViews(user: SessionUser, projectId: string) {
  return db
    .select({ id: savedViews.id, name: savedViews.name, params: savedViews.params, shared: savedViews.shared, ownerId: savedViews.ownerId })
    .from(savedViews)
    .where(and(eq(savedViews.projectId, projectId), or(eq(savedViews.shared, true), eq(savedViews.ownerId, user.id))))
    .orderBy(asc(savedViews.name));
}

// The task panel --------------------------------------------------------------

export type TaskRef = { id: string; number: number; title: string; projectId: string; projectKey: string; done: boolean };

/** Everything on a task beyond its own fields. The caller has already checked the task is visible to the user. */
export async function getTaskExtras(user: SessionUser, taskId: string) {
  const ref = { id: tasks.id, number: tasks.number, title: tasks.title, projectId: tasks.projectId, projectKey: projects.key, completedAt: tasks.completedAt };
  const [lines, blockedBy, blocking, watchers, tagRows, links, reviews] = await Promise.all([
    db
      .select({
        id: taskChecklistItems.id,
        kind: taskChecklistItems.kind,
        title: taskChecklistItems.title,
        done: taskChecklistItems.done,
        assigneeId: taskChecklistItems.assigneeId,
        assigneeName: users.name,
        dueDate: taskChecklistItems.dueDate,
      })
      .from(taskChecklistItems)
      .leftJoin(users, eq(taskChecklistItems.assigneeId, users.id))
      .where(eq(taskChecklistItems.taskId, taskId))
      .orderBy(asc(taskChecklistItems.position), asc(taskChecklistItems.createdAt)),
    db.select(ref).from(taskDependencies).innerJoin(tasks, eq(taskDependencies.blockedById, tasks.id)).innerJoin(projects, eq(tasks.projectId, projects.id)).where(eq(taskDependencies.taskId, taskId)).orderBy(asc(tasks.number)),
    db.select(ref).from(taskDependencies).innerJoin(tasks, eq(taskDependencies.taskId, tasks.id)).innerJoin(projects, eq(tasks.projectId, projects.id)).where(eq(taskDependencies.blockedById, taskId)).orderBy(asc(tasks.number)),
    db.select({ id: users.id, name: users.name }).from(taskWatchers).innerJoin(users, eq(taskWatchers.userId, users.id)).where(eq(taskWatchers.taskId, taskId)).orderBy(asc(users.name)),
    db.select({ id: tags.id, name: tags.name, color: tags.color }).from(taskTags).innerJoin(tags, eq(taskTags.tagId, tags.id)).where(eq(taskTags.taskId, taskId)).orderBy(asc(tags.name)),
    db.select().from(taskLinks).where(eq(taskLinks.taskId, taskId)).orderBy(asc(taskLinks.createdAt)),
    db
      .select({ id: qaReviews.id, cycle: qaReviews.cycle, result: qaReviews.result, comment: qaReviews.comment, reason: qaReviews.reason, checklist: qaReviews.checklist, createdAt: qaReviews.createdAt, reviewerName: users.name })
      .from(qaReviews)
      .leftJoin(users, eq(qaReviews.reviewerId, users.id))
      .where(eq(qaReviews.taskId, taskId))
      .orderBy(desc(qaReviews.createdAt)),
  ]);
  const toRef = ({ completedAt, ...row }: (typeof blockedBy)[number]): TaskRef => ({ ...row, done: completedAt !== null });
  return {
    checklist: lines.filter((l) => l.kind !== "qa"),
    qaChecklist: lines.filter((l) => l.kind === "qa"),
    blockedBy: blockedBy.map(toRef),
    blocking: blocking.map(toRef),
    watchers,
    tags: tagRows,
    links: await describeLinks(user, links),
    reviews,
  };
}

export type TaskLinkView = { id: string; type: LinkType; label: string; href: string | null };

/** Names for a task's links. A record the person may not open shows as its kind alone, with no name and no way in. */
async function describeLinks(user: SessionUser, links: (typeof taskLinks.$inferSelect)[]): Promise<TaskLinkView[]> {
  const ids = (type: string) => links.filter((l) => l.entityType === type).map((l) => l.entityId);
  const [dealRows, clientRows, invoiceRows] = await Promise.all([
    ids("deal").length && can(user, "deals") ? db.select({ id: deals.id, label: deals.title }).from(deals).where(inArray(deals.id, ids("deal"))) : [],
    ids("client").length && can(user, "clients") ? db.select({ id: clients.id, label: clients.name }).from(clients).where(inArray(clients.id, ids("client"))) : [],
    ids("invoice").length && can(user, "invoices")
      ? db.select({ id: invoices.id, label: sql<string>`coalesce('Invoice ' || ${invoices.number}::text, 'Draft invoice')` }).from(invoices).where(inArray(invoices.id, ids("invoice")))
      : [],
  ]);
  const found: Record<string, { rows: { id: string; label: string }[]; path: string }> = {
    deal: { rows: dealRows, path: "/sales/deals/" },
    client: { rows: clientRows, path: "/clients/" },
    invoice: { rows: invoiceRows, path: "/finance/invoices/" },
  };
  return links.map((link) => {
    const kind = found[link.entityType];
    const row = kind?.rows.find((r) => r.id === link.entityId);
    return { id: link.id, type: link.entityType as LinkType, label: row?.label ?? "Not open to you", href: row ? `${kind.path}${row.id}` : null };
  });
}

/** Records a task can be linked to, limited to the kinds this person may open. Newest first. */
export async function linkChoices(user: SessionUser) {
  const [dealRows, clientRows, invoiceRows] = await Promise.all([
    can(user, "deals") ? db.select({ id: deals.id, label: deals.title }).from(deals).orderBy(desc(deals.createdAt)).limit(300) : null,
    can(user, "clients") ? db.select({ id: clients.id, label: clients.name }).from(clients).orderBy(asc(clients.name)).limit(300) : null,
    can(user, "invoices")
      ? db.select({ id: invoices.id, label: sql<string>`coalesce('Invoice ' || ${invoices.number}::text, 'Draft invoice')` }).from(invoices).orderBy(desc(invoices.createdAt)).limit(300)
      : null,
  ]);
  return { ...(dealRows ? { deal: dealRows } : {}), ...(clientRows ? { client: clientRows } : {}), ...(invoiceRows ? { invoice: invoiceRows } : {}) };
}

/** The task fields that belong to this project alone. */
export async function listProjectFields(projectId: string) {
  return db
    .select({ id: customFields.id, label: customFields.label, type: customFields.type })
    .from(customFields)
    .where(and(eq(customFields.entity, "task"), eq(customFields.projectId, projectId), isNull(customFields.archivedAt)))
    .orderBy(asc(customFields.position), asc(customFields.createdAt));
}

/** Archived top-level tasks of a project, newest first, for the restore list. */
export async function listArchivedTasks(projectId: string) {
  return db
    .select({ id: tasks.id, number: tasks.number, title: tasks.title, archivedAt: tasks.archivedAt })
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), sql`${tasks.archivedAt} is not null`, isNull(tasks.parentId)))
    .orderBy(desc(tasks.archivedAt))
    .limit(200);
}

/** Tasks of a project to pick from, for "waits for". Open ones first. */
export async function listTaskChoices(projectId: string, exceptId: string) {
  return db
    .select({ id: tasks.id, number: tasks.number, title: tasks.title, done: sql<boolean>`${tasks.completedAt} is not null` })
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), isNull(tasks.archivedAt), sql`${tasks.id} <> ${exceptId}`))
    .orderBy(sql`${tasks.completedAt} is not null`, asc(tasks.number))
    .limit(500);
}
