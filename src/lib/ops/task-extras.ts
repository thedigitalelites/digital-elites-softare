/**
 * The smaller parts of a task: checklist lines, dependencies, watchers, tags,
 * links to other records, archiving, and the QA review. Same rules as
 * ./tasks: no Next.js, callers check permission first.
 */
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db/client";
import {
  clients,
  deals,
  invoices,
  projects,
  qaReviews,
  statuses,
  tags,
  taskAssignees,
  taskChecklistItems,
  taskDependencies,
  taskLinks,
  taskTags,
  taskWatchers,
  tasks,
  users,
} from "@/db/schema";
import { writeAudit } from "../audit-log";
import { notify } from "../notify";
import { QA_STATUSES, reviewProblem, wouldCycle, type Edge, type QaResult } from "../task-rules";
import { ARCHIVED, GONE, TASK_ARCHIVED, activeStaff, loadTask, taskLink, updateTask, type OpActor, type OpResult } from "./tasks";

const no = (error: string): { ok: false; error: string } => ({ ok: false, error });
const done = <T>(value: T): { ok: true; value: T } => ({ ok: true, value });
const via = (actor: OpActor) => (actor.id ? undefined : actor.name);

async function open(taskId: string) {
  const found = await loadTask(taskId);
  if (!found) return no(GONE);
  if (found.projectArchivedAt) return no(ARCHIVED);
  if (found.task.archivedAt) return no(TASK_ARCHIVED);
  return { ok: true as const, ...found };
}

// Checklist ------------------------------------------------------------------

export const MAX_CHECKLIST = 100;

export async function addChecklistItem(actor: OpActor, taskId: string, title: string): Promise<OpResult<{ id: string }>> {
  const found = await open(taskId);
  if (!found.ok) return found;
  const [{ count, next }] = await db
    .select({ count: sql<number>`count(*)::int`, next: sql<number>`coalesce(max(${taskChecklistItems.position}), -1) + 1` })
    .from(taskChecklistItems)
    .where(and(eq(taskChecklistItems.taskId, taskId), eq(taskChecklistItems.kind, "item")));
  if (count >= MAX_CHECKLIST) return no(`A checklist holds up to ${MAX_CHECKLIST} lines.`);
  const [row] = await db.insert(taskChecklistItems).values({ taskId, title, position: next }).returning({ id: taskChecklistItems.id });
  return done({ id: row.id });
}

export type ChecklistChange = { title?: string; done?: boolean; assigneeId?: string | null; dueDate?: string | null };

/** Changes one line. Ticking a QA line is left to the reviewer: pass `mayTickQa` when the caller has checked that. */
export async function updateChecklistItem(actor: OpActor, itemId: string, change: ChecklistChange, opts: { mayTickQa?: boolean } = {}): Promise<OpResult<{ taskId: string }>> {
  const [item] = await db.select().from(taskChecklistItems).where(eq(taskChecklistItems.id, itemId)).limit(1);
  if (!item) return no("That checklist line no longer exists.");
  const found = await open(item.taskId);
  if (!found.ok) return found;
  if (item.kind === "qa") {
    if (change.title !== undefined || change.assigneeId !== undefined || change.dueDate !== undefined) return no("The QA checklist comes from the task type and cannot be edited here.");
    if (!opts.mayTickQa) return no("Only the reviewer ticks the QA checklist.");
  }
  const set: Partial<typeof taskChecklistItems.$inferInsert> = {};
  if (change.title !== undefined) set.title = change.title;
  if (change.dueDate !== undefined) set.dueDate = change.dueDate;
  if (change.done !== undefined && change.done !== item.done) {
    set.done = change.done;
    set.doneBy = change.done ? actor.id : null;
    set.doneAt = change.done ? new Date() : null;
  }
  let newAssignee: string | null = null;
  if (change.assigneeId !== undefined && change.assigneeId !== item.assigneeId) {
    if (change.assigneeId && (await activeStaff([change.assigneeId])).length === 0) return no("Only active team members can be assigned.");
    set.assigneeId = change.assigneeId;
    newAssignee = change.assigneeId;
  }
  if (Object.keys(set).length === 0) return done({ taskId: item.taskId });
  await db.transaction(async (tx) => {
    await tx.update(taskChecklistItems).set(set).where(eq(taskChecklistItems.id, itemId));
    if (newAssignee) {
      await notify(
        {
          userIds: [newAssignee],
          actorId: actor.id,
          event: "assigned",
          module: "projects",
          title: `${actor.name} gave you a checklist line on ${found.ref}: ${set.title ?? item.title}`,
          link: taskLink(found.task.projectId, found.task.id),
        },
        tx,
      );
    }
  });
  return done({ taskId: item.taskId });
}

export async function deleteChecklistItem(actor: OpActor, itemId: string): Promise<OpResult<{ taskId: string }>> {
  const [item] = await db.select().from(taskChecklistItems).where(eq(taskChecklistItems.id, itemId)).limit(1);
  if (!item) return no("That checklist line no longer exists.");
  if (item.kind === "qa") return no("The QA checklist comes from the task type and cannot be edited here.");
  const found = await open(item.taskId);
  if (!found.ok) return found;
  await db.delete(taskChecklistItems).where(eq(taskChecklistItems.id, itemId));
  return done({ taskId: item.taskId });
}

// Dependencies ---------------------------------------------------------------

/** Makes `taskId` wait for `blockerId`. Both must be in projects the caller may edit; the caller checks that. */
export async function addDependency(actor: OpActor, taskId: string, blockerId: string): Promise<OpResult<{ blockerRef: string; open: boolean }>> {
  const found = await open(taskId);
  if (!found.ok) return found;
  const blocker = await loadTask(blockerId);
  if (!blocker) return no("The other task no longer exists.");
  if (blocker.task.archivedAt) return no("The other task is archived.");
  // Only the edges that can form a loop with these two: those of their own projects.
  const rows = await db
    .select({ taskId: taskDependencies.taskId, blockedById: taskDependencies.blockedById })
    .from(taskDependencies)
    .innerJoin(tasks, eq(taskDependencies.taskId, tasks.id))
    .where(inArray(tasks.projectId, [...new Set([found.task.projectId, blocker.task.projectId])]));
  const edges: Edge[] = rows.map((r) => [r.taskId, r.blockedById]);
  if (edges.some(([a, b]) => a === taskId && b === blockerId)) return no(`${found.ref} already waits for ${blocker.ref}.`);
  if (wouldCycle(edges, taskId, blockerId)) {
    return no(taskId === blockerId ? "A task cannot wait for itself." : `${blocker.ref} already waits for ${found.ref}, so this would go in a circle.`);
  }
  await db.transaction(async (tx) => {
    await tx.insert(taskDependencies).values({ taskId, blockedById: blockerId });
    await writeAudit(
      { actorId: actor.id, action: "task.update", entityType: "task", entityId: taskId, summary: `${found.ref}: now waits for ${blocker.ref}`, origin: actor.origin, via: via(actor) },
      tx,
    );
  });
  return done({ blockerRef: blocker.ref, open: blocker.task.completedAt === null });
}

export async function removeDependency(actor: OpActor, taskId: string, blockerId: string): Promise<OpResult<null>> {
  const found = await open(taskId);
  if (!found.ok) return found;
  const removed = await db
    .delete(taskDependencies)
    .where(and(eq(taskDependencies.taskId, taskId), eq(taskDependencies.blockedById, blockerId)))
    .returning({ taskId: taskDependencies.taskId });
  if (removed.length) {
    await writeAudit({ actorId: actor.id, action: "task.update", entityType: "task", entityId: taskId, summary: `${found.ref}: no longer waits for another task`, origin: actor.origin, via: via(actor) });
  }
  return done(null);
}

/** Open tasks this one is waiting for: the warning shown when someone starts or finishes it anyway. */
export async function openBlockers(taskId: string) {
  return db
    .select({ id: tasks.id, number: tasks.number, title: tasks.title, projectId: tasks.projectId, projectKey: projects.key })
    .from(taskDependencies)
    .innerJoin(tasks, eq(taskDependencies.blockedById, tasks.id))
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .where(and(eq(taskDependencies.taskId, taskId), sql`${tasks.completedAt} is null`, sql`${tasks.archivedAt} is null`))
    .orderBy(asc(tasks.number));
}

// Watchers -------------------------------------------------------------------

export async function setWatching(actor: OpActor, taskId: string, userId: string, watching: boolean): Promise<OpResult<null>> {
  const found = await open(taskId);
  if (!found.ok) return found;
  if (watching) {
    if ((await activeStaff([userId])).length === 0) return no("Only active team members can watch a task.");
    await db.insert(taskWatchers).values({ taskId, userId }).onConflictDoNothing();
  } else {
    await db.delete(taskWatchers).where(and(eq(taskWatchers.taskId, taskId), eq(taskWatchers.userId, userId)));
  }
  return done(null);
}

// Tags -----------------------------------------------------------------------

export const TAG_COLORS = ["#8A8780", "#D64545", "#E8590C", "#F59F00", "#0E9F6E", "#0B7285", "#1C7ED6", "#7A5AF8", "#C2255C"];

/** The tag with this name, made if it is new. Names are matched without regard to case. */
export async function ensureTag(name: string, tx: Parameters<Parameters<typeof db.transaction>[0]>[0] | typeof db = db): Promise<string> {
  const clean = name.trim().replace(/\s+/g, " ").slice(0, 40);
  const [existing] = await tx
    .select({ id: tags.id })
    .from(tags)
    .where(sql`lower(${tags.name}) = ${clean.toLowerCase()}`)
    .limit(1);
  if (existing) return existing.id;
  // The colour follows from the name, so the same tag looks the same everywhere it is made.
  const color = TAG_COLORS[[...clean].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % TAG_COLORS.length];
  const [row] = await tx
    .insert(tags)
    .values({ name: clean, color })
    .onConflictDoNothing()
    .returning({ id: tags.id });
  if (row) return row.id;
  const [again] = await tx
    .select({ id: tags.id })
    .from(tags)
    .where(sql`lower(${tags.name}) = ${clean.toLowerCase()}`)
    .limit(1);
  return again.id;
}

export async function setTaskTags(actor: OpActor, taskId: string, names: string[]): Promise<OpResult<null>> {
  const found = await open(taskId);
  if (!found.ok) return found;
  const wanted = [...new Map(names.map((n) => n.trim()).filter(Boolean).map((n) => [n.toLowerCase(), n])).values()].slice(0, 20);
  await db.transaction(async (tx) => {
    const ids: string[] = [];
    for (const name of wanted) ids.push(await ensureTag(name, tx));
    await tx.delete(taskTags).where(eq(taskTags.taskId, taskId));
    if (ids.length) await tx.insert(taskTags).values([...new Set(ids)].map((tagId) => ({ taskId, tagId })));
    await writeAudit(
      {
        actorId: actor.id,
        action: "task.update",
        entityType: "task",
        entityId: taskId,
        summary: wanted.length ? `${found.ref}: tagged it ${wanted.join(", ")}` : `${found.ref}: removed its tags`,
        origin: actor.origin,
        via: via(actor),
      },
      tx,
    );
  });
  return done(null);
}

// Links ----------------------------------------------------------------------

export const LINK_TYPES = { deal: "Deal", client: "Client", invoice: "Invoice" } as const;
export type LinkType = keyof typeof LINK_TYPES;
export const isLinkType = (value: unknown): value is LinkType => typeof value === "string" && Object.prototype.hasOwnProperty.call(LINK_TYPES, value);

async function linkTargetExists(type: LinkType, id: string): Promise<boolean> {
  const table = type === "deal" ? deals : type === "client" ? clients : invoices;
  const [row] = await db.select({ id: table.id }).from(table).where(eq(table.id, id)).limit(1);
  return Boolean(row);
}

export async function addTaskLink(actor: OpActor, taskId: string, type: LinkType, entityId: string): Promise<OpResult<null>> {
  const found = await open(taskId);
  if (!found.ok) return found;
  if (!(await linkTargetExists(type, entityId))) return no(`That ${LINK_TYPES[type].toLowerCase()} no longer exists.`);
  await db.insert(taskLinks).values({ taskId, entityType: type, entityId, createdBy: actor.id }).onConflictDoNothing();
  return done(null);
}

export async function removeTaskLink(actor: OpActor, linkId: string): Promise<OpResult<{ taskId: string }>> {
  const [link] = await db.select().from(taskLinks).where(eq(taskLinks.id, linkId)).limit(1);
  if (!link) return no("That link no longer exists.");
  const found = await open(link.taskId);
  if (!found.ok) return found;
  await db.delete(taskLinks).where(eq(taskLinks.id, linkId));
  return done({ taskId: link.taskId });
}

// Archive --------------------------------------------------------------------

/** Archiving a task takes its subtasks with it; restoring brings them back. */
export async function setTaskArchived(actor: OpActor, taskId: string, archived: boolean): Promise<OpResult<{ ref: string }>> {
  const found = await loadTask(taskId);
  if (!found) return no(GONE);
  if (found.projectArchivedAt) return no(ARCHIVED);
  if ((found.task.archivedAt !== null) === archived) return done({ ref: found.ref });
  await db.transaction(async (tx) => {
    const at = archived ? new Date() : null;
    await tx
      .update(tasks)
      .set({ archivedAt: at, updatedAt: new Date() })
      .where(sql`${tasks.id} = ${taskId} or ${tasks.parentId} = ${taskId}`);
    await writeAudit(
      { actorId: actor.id, action: archived ? "task.archive" : "task.restore", entityType: "task", entityId: taskId, summary: `${found.ref}: ${archived ? "archived" : "restored"} it`, origin: actor.origin, via: via(actor) },
      tx,
    );
  });
  return done({ ref: found.ref });
}

// QA -------------------------------------------------------------------------

/** Turns QA on or off for a project. Turning it on adds the three QA statuses, before the first done status, when they are missing. */
export async function setProjectQa(actor: OpActor, projectId: string, required: boolean): Promise<OpResult<null>> {
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!project) return no("That project no longer exists.");
  if (project.archivedAt) return no(ARCHIVED);
  if (project.qaRequired === required) return done(null);
  await db.transaction(async (tx) => {
    await tx.update(projects).set({ qaRequired: required }).where(eq(projects.id, projectId));
    if (required) {
      const rows = await tx.select().from(statuses).where(eq(statuses.projectId, projectId)).orderBy(asc(statuses.position));
      const firstDone = rows.find((s) => s.category === "done" && !s.qaStage);
      let position = firstDone ? firstDone.position : (rows.at(-1)?.position ?? 0) + 1;
      const missing = QA_STATUSES.filter((qa) => !rows.some((s) => s.qaStage === qa.stage));
      // Make room before Done, then slot the QA statuses in order.
      if (missing.length && firstDone) {
        await tx
          .update(statuses)
          .set({ position: sql`${statuses.position} + ${missing.length}` })
          .where(and(eq(statuses.projectId, projectId), sql`${statuses.position} >= ${firstDone.position}`));
      }
      for (const qa of missing) {
        const sameName = rows.find((s) => !s.qaStage && s.name.toLowerCase() === qa.name.toLowerCase());
        if (sameName) {
          await tx.update(statuses).set({ qaStage: qa.stage }).where(eq(statuses.id, sameName.id));
        } else {
          await tx.insert(statuses).values({ projectId, name: qa.name, color: qa.color, category: "in_progress", qaStage: qa.stage, position: position++ });
        }
      }
    }
    await writeAudit(
      { actorId: actor.id, action: "project.update", entityType: "project", entityId: projectId, summary: `${required ? "turned on" : "turned off"} QA for ${project.name}`, origin: actor.origin, via: via(actor) },
      tx,
    );
  });
  return done(null);
}

export type ReviewInput = { result: QaResult; comment: string; reason: string };

/**
 * The reviewer's decision on a task that is ready for QA. `mayOverride` is for
 * the people who manage settings (owner and admin), who can decide any review.
 */
export async function reviewTask(actor: OpActor, taskId: string, input: ReviewInput, opts: { mayOverride: boolean; today?: string }): Promise<OpResult<{ ref: string; status: string }>> {
  const found = await open(taskId);
  if (!found.ok) return found;
  const { task, ref } = found;
  if (!found.qaRequired) return no("This project does not require QA.");
  const stages = await db.select().from(statuses).where(eq(statuses.projectId, task.projectId));
  const current = stages.find((s) => s.id === task.statusId);
  if (current?.qaStage !== "ready") return no(`${ref} is not waiting for QA. It is reviewed once it is moved to Ready for QA.`);
  if (!actor.id || (actor.id !== task.reviewerId && !opts.mayOverride)) {
    let who = "the project lead";
    if (task.reviewerId) {
      const [reviewer] = await db.select({ name: users.name }).from(users).where(eq(users.id, task.reviewerId)).limit(1);
      who = reviewer?.name ?? who;
    }
    return no(`Only the reviewer (${who}) or an admin can decide this review.`);
  }
  const checklist = await db
    .select({ title: taskChecklistItems.title, done: taskChecklistItems.done })
    .from(taskChecklistItems)
    .where(and(eq(taskChecklistItems.taskId, task.id), eq(taskChecklistItems.kind, "qa")))
    .orderBy(asc(taskChecklistItems.position));
  const problem = reviewProblem({ ...input, checklist });
  if (problem) return no(problem);
  const target = stages.find((s) => s.qaStage === (input.result === "approved" ? "approved" : "changes"));
  if (!target) return no("This project's QA statuses are missing. Turn QA off and on again in the project settings.");

  await db.transaction(async (tx) => {
    const assignees = await tx.select({ userId: taskAssignees.userId }).from(taskAssignees).where(eq(taskAssignees.taskId, task.id));
    await tx.insert(qaReviews).values({
      taskId: task.id,
      cycle: Math.max(1, task.qaCycle),
      reviewerId: actor.id,
      result: input.result,
      comment: input.comment.trim(),
      reason: input.result === "approved" ? input.reason.trim() : "",
      checklist,
      assigneeIds: assignees.map((a) => a.userId),
    });
    const moved = await updateTask(actor, task.id, { statusId: target.id }, { viaReview: true, tx, today: opts.today });
    if (!moved.ok) throw new Error(moved.error);
    await writeAudit(
      {
        actorId: actor.id,
        action: "task.qa_review",
        entityType: "task",
        entityId: task.id,
        summary: `${ref}: QA ${input.result === "approved" ? "approved" : "asked for changes"} (round ${Math.max(1, task.qaCycle)})`,
        origin: actor.origin,
      },
      tx,
    );
    await notify(
      {
        userIds: assignees.map((a) => a.userId),
        actorId: actor.id,
        event: "approval_decided",
        module: "projects",
        title: input.result === "approved" ? `QA approved ${ref}: ${task.title}` : `QA asked for changes on ${ref}: ${task.title}`,
        link: taskLink(task.projectId, task.id),
      },
      tx,
    );
  });
  return done({ ref, status: target.name });
}
