/**
 * Turning templates into work: a task list into tasks, and a project template
 * into the lists, team, QA setting and dated tasks of a new project. Shared
 * by the project screens and the automation step. Imports nothing from Next.js.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { automations, lists, projectMembers, projects, taskTypes, type TemplateData } from "@/db/schema";
import { writeAudit } from "../audit-log";
import { render, type Bundle, type RenderOptions } from "../automation/merge";
import { notify } from "../notify";
import { planEnd, planFromTemplate, templateRoles } from "../project-templates";
import { setProjectQa } from "./task-extras";
import { activeStaff, createTask, type OpActor, type OpResult } from "./tasks";

type Options = RenderOptions & {
  /** Day 0 of the template: due dates are counted from here. */
  from: string;
  /** Who fills each of the template's roles on this project. */
  team?: Record<string, string | undefined>;
  /** No "assigned to you" notification per task: the caller sends one summary instead. */
  quiet?: boolean;
};

/**
 * Creates one task per template row, in order, with its checklist, subtasks,
 * type, estimate and repeat rule. Rows naming a list go into the project's
 * list of that name when it has one. Amounts are never merged into task text.
 */
export async function createTasksFromItems(
  actor: OpActor,
  projectId: string,
  items: NonNullable<TemplateData["items"]>,
  bundle: Bundle,
  options: Options,
): Promise<OpResult<string[]>> {
  const [projectLists, types] = await Promise.all([
    db.select({ id: lists.id, name: lists.name }).from(lists).where(eq(lists.projectId, projectId)).orderBy(asc(lists.position)),
    db.select({ id: taskTypes.id, name: taskTypes.name }).from(taskTypes),
  ]);
  const listByName = new Map(projectLists.map((l) => [l.name.toLowerCase(), l.id]));
  const typeByName = new Map(types.map((t) => [t.name.toLowerCase(), t.id]));
  const safe: RenderOptions = { ...options, seesMoney: () => false };
  // The plan resolves lists against the names it is given, so hand it the project's own.
  const plan = planFromTemplate({ items, lists: projectLists.map((l) => l.name) }, options.from, options.team);
  const refs: string[] = [];
  for (const planned of plan.tasks) {
    const title = render(planned.title, bundle, safe).trim().slice(0, 300) || planned.title.slice(0, 300);
    const result = await createTask(actor, {
      projectId,
      title,
      description: render(planned.description, bundle, safe).slice(0, 5000),
      startDate: planned.startDate,
      dueDate: planned.dueDate,
      priority: planned.priority,
      listId: planned.list ? (listByName.get(planned.list.toLowerCase()) ?? null) : null,
      assigneeIds: planned.assigneeId ? [planned.assigneeId] : [],
      typeId: planned.type ? (typeByName.get(planned.type.toLowerCase()) ?? null) : null,
      estimateMinutes: planned.estimateMinutes,
      checklist: planned.checklist,
      recurrence: planned.recurrence,
      isMilestone: planned.isMilestone,
      clientVisible: planned.clientVisible,
      quiet: options.quiet,
      today: options.today,
    });
    if (!result.ok) return result;
    refs.push(result.value.ref);
    for (const sub of planned.subtasks) {
      const child = await createTask(actor, {
        projectId,
        parentId: result.value.id,
        title: sub.slice(0, 300),
        dueDate: planned.dueDate,
        assigneeIds: planned.assigneeId ? [planned.assigneeId] : [],
        quiet: options.quiet,
      });
      if (!child.ok) return child;
    }
  }
  return { ok: true, value: refs };
}

/** The person who answers for a project made from a template: whoever fills a "lead" role, else a "manager" one. */
export function leadFromTeam(roles: string[], team: Record<string, string | undefined>): string | null {
  const filled = roles.filter((role) => team[role]);
  const pick = filled.find((role) => /lead/i.test(role)) ?? filled.find((role) => /manager/i.test(role));
  return pick ? (team[pick] ?? null) : null;
}

/**
 * Fills a project that has just been created from a project template: its
 * lists, team, lead, QA setting, dates and tasks. The project must be empty
 * apart from the "General" list every project starts with.
 */
export async function applyProjectTemplate(
  actor: OpActor,
  projectId: string,
  data: TemplateData,
  bundle: Bundle,
  options: Options & { projectName: string; dueDateGiven: boolean; switchOn?: string[] },
): Promise<OpResult<{ tasks: number; switchedOn: string[] }>> {
  const roles = templateRoles(data);
  const wanted = Object.fromEntries(roles.map((role) => [role, options.team?.[role]]).filter(([, id]) => id)) as Record<string, string>;
  const active = new Set((await activeStaff([...new Set(Object.values(wanted))])).map((p) => p.id));
  const team = Object.fromEntries(Object.entries(wanted).filter(([, id]) => active.has(id)));
  const plan = planFromTemplate(data, options.from, team);

  await db.transaction(async (tx) => {
    if (plan.lists.length > 0) {
      // The template brings its own lists, so the empty "General" one makes way for them.
      await tx.delete(lists).where(eq(lists.projectId, projectId));
      await tx.insert(lists).values(plan.lists.map((name, position) => ({ projectId, name, position })));
    }
    const members = new Map<string, string[]>();
    for (const [role, userId] of Object.entries(team)) members.set(userId, [...(members.get(userId) ?? []), role]);
    if (members.size > 0) {
      await tx
        .insert(projectMembers)
        .values([...members].map(([userId, held]) => ({ projectId, userId, role: held.join(", ").slice(0, 120) })))
        .onConflictDoNothing();
    }
    const leadId = leadFromTeam(roles, team);
    const end = planEnd(plan.tasks);
    await tx
      .update(projects)
      .set({ startDate: options.from, ...(leadId ? { leadId } : {}), ...(!options.dueDateGiven && end ? { dueDate: end } : {}) })
      .where(eq(projects.id, projectId));
  });
  if (data.qaRequired) {
    const qa = await setProjectQa(actor, projectId, true);
    if (!qa.ok) return qa;
  }

  const made = await createTasksFromItems(actor, projectId, data.items ?? [], bundle, { ...options, team, quiet: true });
  if (!made.ok) return made;

  // One message per person instead of one per task.
  const perPerson = new Map<string, number>();
  for (const task of plan.tasks) if (task.assigneeId && task.assigneeId !== actor.id) perPerson.set(task.assigneeId, (perPerson.get(task.assigneeId) ?? 0) + 1);
  for (const [userId, count] of perPerson) {
    await notify({
      userIds: [userId],
      actorId: actor.id,
      event: "assigned",
      module: "projects",
      title: `${actor.name} added you to ${options.projectName} with ${count} task${count === 1 ? "" : "s"}`,
      link: `/projects/${projectId}`,
    });
  }

  // The automations that go with this kind of work, when the person asked for them and they are still off.
  const switchedOn: string[] = [];
  const keys = (options.switchOn ?? []).filter((key) => (data.automations ?? []).includes(key));
  if (keys.length > 0) {
    const rows = await db
      .update(automations)
      .set({ enabled: true, updatedAt: new Date() })
      .where(and(inArray(automations.templateKey, keys), eq(automations.enabled, false)))
      .returning({ id: automations.id, name: automations.name });
    for (const row of rows) {
      switchedOn.push(row.name);
      await writeAudit({ actorId: actor.id, action: "automation.enable", entityType: "automation", entityId: row.id, summary: `switched on the automation ${row.name} while creating ${options.projectName}` });
    }
  }
  return { ok: true, value: { tasks: made.value.length, switchedOn } };
}
