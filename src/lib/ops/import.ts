/**
 * Carrying out a ClickUp import: the plan from ../clickup made real, in one
 * transaction, so an import either lands whole or leaves nothing behind.
 * Imports nothing from Next.js. Callers check permission first.
 */
import { and, eq, isNotNull, ne, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { comments, customFields, folders, imports, lists, projects, statuses, taskChecklistItems, tasks, users, type CustomValues, type StatusCategory } from "@/db/schema";
import { writeAudit } from "../audit-log";
import { importedDescription, planImport, type CuExport, type ImportPlan, type PlanContext, type ReportLine } from "../clickup";
import { ensureTag } from "./task-extras";
import { createTask, type OpActor, type OpResult, type Tx } from "./tasks";

const STATUS_COLOR: Record<StatusCategory, string> = { todo: "#8A8780", in_progress: "#2F7DE1", done: "#189E73" };
const ORDER: Record<StatusCategory, number> = { todo: 0, in_progress: 1, done: 2 };

/** What the plan needs to know about this workspace: who is on the team, and what was imported before. */
export async function importContext(): Promise<PlanContext> {
  const [people, taskRefs, projectRows] = await Promise.all([
    db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(and(eq(users.isActive, true), ne(users.role, "client"))),
    db.select({ ref: tasks.externalRef }).from(tasks).where(isNotNull(tasks.externalRef)),
    db.select({ ref: projects.externalRef, key: projects.key }).from(projects),
  ]);
  return {
    people,
    existingRefs: new Set([...taskRefs.map((t) => t.ref as string), ...projectRows.filter((p) => p.ref).map((p) => p.ref as string)]),
    existingKeys: new Set(projectRows.map((p) => p.key)),
  };
}

async function ensureFolder(tx: Tx, name: string): Promise<string> {
  const [existing] = await tx
    .select({ id: folders.id })
    .from(folders)
    .where(sql`lower(${folders.name}) = ${name.toLowerCase()}`)
    .limit(1);
  if (existing) return existing.id;
  const [{ next }] = await tx.select({ next: sql<number>`coalesce(max(${folders.position}), -1) + 1` }).from(folders);
  const [row] = await tx.insert(folders).values({ name, position: next }).returning({ id: folders.id });
  return row.id;
}

type ProjectHome = { id: string; lists: Map<string, string>; statuses: Map<string, string>; fields: Map<string, string> };

async function ensureProject(tx: Tx, actor: OpActor, planned: ImportPlan["projects"][number], folderId: string): Promise<ProjectHome> {
  let projectId: string;
  const [existing] = await tx.select({ id: projects.id, archivedAt: projects.archivedAt }).from(projects).where(eq(projects.externalRef, planned.ref)).limit(1);
  if (existing) {
    projectId = existing.id;
    if (existing.archivedAt) throw new ImportProblem(`The project "${planned.name}" was imported before and is now archived. Restore it, then import again.`);
  } else {
    const [row] = await tx
      .insert(projects)
      .values({ name: planned.name, key: planned.key, folderId, externalRef: planned.ref, description: "Imported from ClickUp.", createdBy: actor.id })
      .returning({ id: projects.id });
    projectId = row.id;
    await writeAudit({ actorId: actor.id, action: "project.create", entityType: "project", entityId: projectId, summary: `created the project ${planned.name} from a ClickUp import` }, tx);
  }

  const haveLists = await tx.select({ id: lists.id, name: lists.name, position: lists.position }).from(lists).where(eq(lists.projectId, projectId));
  const listIds = new Map(haveLists.map((l) => [l.name.toLowerCase(), l.id]));
  let listPosition = haveLists.reduce((max, l) => Math.max(max, l.position + 1), 0);
  for (const name of planned.lists) {
    if (listIds.has(name.toLowerCase())) continue;
    const [row] = await tx.insert(lists).values({ projectId, name, position: listPosition++ }).returning({ id: lists.id });
    listIds.set(name.toLowerCase(), row.id);
  }

  const haveStatuses = await tx.select({ id: statuses.id, name: statuses.name, position: statuses.position }).from(statuses).where(eq(statuses.projectId, projectId));
  const statusIds = new Map(haveStatuses.map((s) => [s.name.toLowerCase(), s.id]));
  let statusPosition = haveStatuses.reduce((max, s) => Math.max(max, s.position + 1), 0);
  // Not started first, done last, each group in the order ClickUp had them.
  const ordered = planned.statuses.map((s, index) => ({ ...s, index })).sort((a, b) => ORDER[a.category] - ORDER[b.category] || a.index - b.index);
  for (const status of ordered) {
    if (statusIds.has(status.name.toLowerCase())) continue;
    const [row] = await tx
      .insert(statuses)
      .values({ projectId, name: status.name, category: status.category, color: STATUS_COLOR[status.category], position: statusPosition++ })
      .returning({ id: statuses.id });
    statusIds.set(status.name.toLowerCase(), row.id);
  }

  const haveFields = await tx.select({ id: customFields.id, label: customFields.label }).from(customFields).where(and(eq(customFields.entity, "task"), eq(customFields.projectId, projectId)));
  const fieldIds = new Map(haveFields.map((f) => [f.label.toLowerCase(), f.id]));
  let fieldPosition = haveFields.length;
  for (const label of planned.fields) {
    if (fieldIds.has(label.toLowerCase())) continue;
    const [row] = await tx.insert(customFields).values({ entity: "task", label: label.slice(0, 80), type: "text", projectId, position: fieldPosition++ }).returning({ id: customFields.id });
    fieldIds.set(label.toLowerCase(), row.id);
  }
  return { id: projectId, lists: listIds, statuses: statusIds, fields: fieldIds };
}

class ImportProblem extends Error {}

/**
 * Runs the import of a stored export. Tasks come in without notifications,
 * with the status, people, dates, tags, checklist, comments and custom fields
 * the plan gave them. Returns what was made and what was left out.
 */
export async function runImport(actor: OpActor, source: CuExport, today: string): Promise<OpResult<{ summary: Record<string, number>; report: ReportLine[] }>> {
  const ctx = await importContext();
  const plan = planImport(source, ctx);
  const report: ReportLine[] = [...plan.report];
  const made = { folders: 0, projects: 0, tasks: 0, subtasks: 0, comments: 0, checklistLines: 0, skipped: 0 };
  const peopleByKey = new Map<string, string>();
  for (const p of ctx.people) {
    peopleByKey.set(p.email.toLowerCase(), p.id);
    peopleByKey.set(p.name.toLowerCase(), p.id);
  }

  try {
    await db.transaction(async (tx) => {
      const folderIds = new Map<string, string>();
      const before = await tx.select({ name: folders.name }).from(folders);
      for (const name of plan.folders) folderIds.set(name, await ensureFolder(tx, name));
      made.folders = plan.folders.filter((name) => !before.some((b) => b.name.toLowerCase() === name.toLowerCase())).length;

      const homes = new Map<string, ProjectHome>();
      for (const planned of plan.projects) {
        homes.set(planned.ref, await ensureProject(tx, actor, planned, folderIds.get(planned.folder)!));
        if (!planned.exists) made.projects += 1;
      }

      const tagIds = new Map<string, string>();
      const taskIds = new Map<string, string>();
      // Parents before their subtasks.
      const ordered = [...plan.tasks.filter((t) => !t.parentRef), ...plan.tasks.filter((t) => t.parentRef)];
      for (const task of ordered) {
        const home = homes.get(task.projectRef)!;
        let parentId = task.parentRef ? taskIds.get(task.parentRef) : undefined;
        if (task.parentRef && !parentId) {
          // The parent may have come in with an earlier import.
          const [earlier] = await tx.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.externalRef, task.parentRef), eq(tasks.projectId, home.id))).limit(1);
          parentId = earlier?.id;
        }
        if (task.parentRef && !parentId) {
          report.push({ kind: "subtask", item: task.name, reason: "Its parent could not be imported, so it comes in as a task of its own." });
        }
        const ids: string[] = [];
        for (const tag of task.tags.slice(0, 20)) {
          const key = tag.toLowerCase();
          if (!tagIds.has(key)) tagIds.set(key, await ensureTag(tag, tx));
          ids.push(tagIds.get(key)!);
        }
        let startDate = task.startDate;
        if (startDate && task.dueDate && startDate > task.dueDate) {
          startDate = null;
          report.push({ kind: "task", item: task.name, reason: "Its start date was after its due date, so the start date is left empty." });
        }
        const created = await createTask(
          actor,
          {
            projectId: home.id,
            title: task.name,
            description: importedDescription(task),
            statusId: home.statuses.get(task.status.toLowerCase()) ?? null,
            listId: home.lists.get(task.list.toLowerCase()) ?? null,
            parentId: parentId ?? null,
            startDate,
            dueDate: task.dueDate,
            priority: task.priority ?? "normal",
            assigneeIds: task.assigneeIds,
            tagIds: [...new Set(ids)],
            estimateMinutes: task.estimateMinutes,
            checklist: task.checklist.map((line) => line.title),
            externalRef: task.ref,
            quiet: true,
            today,
          },
          tx,
        );
        if (!created.ok) {
          made.skipped += 1;
          report.push({ kind: "task", item: task.name, reason: created.error });
          continue;
        }
        taskIds.set(task.ref, created.value.id);
        if (parentId) made.subtasks += 1;
        else made.tasks += 1;

        const ticked = task.checklist.filter((line) => line.done).map((line) => line.title.slice(0, 300));
        made.checklistLines += task.checklist.length;
        if (ticked.length) {
          await tx
            .update(taskChecklistItems)
            .set({ done: true, doneAt: new Date() })
            .where(and(eq(taskChecklistItems.taskId, created.value.id), sql`${taskChecklistItems.title} in (${sql.join(ticked.map((t) => sql`${t}`), sql`, `)})`));
        }
        if (task.comments.length) {
          await tx.insert(comments).values(
            task.comments.slice(0, 200).map((comment) => {
              const authorId = comment.by ? (peopleByKey.get(comment.by.toLowerCase()) ?? null) : null;
              const lead = !authorId && (comment.by || comment.at) ? `**${comment.by ?? "Someone"}${comment.at ? `, ${comment.at}` : ""}:** ` : "";
              return { taskId: created.value.id, authorId, body: `${lead}${comment.text}`.slice(0, 5000) };
            }),
          );
          made.comments += Math.min(200, task.comments.length);
        }
        const values: CustomValues = {};
        for (const [label, value] of Object.entries(task.fields)) {
          const fieldId = home.fields.get(label.toLowerCase());
          if (fieldId) values[fieldId] = value;
        }
        if (Object.keys(values).length) await tx.update(tasks).set({ customValues: values }).where(eq(tasks.id, created.value.id));
      }
      await writeAudit(
        {
          actorId: actor.id,
          action: "import.run",
          entityType: "workspace",
          entityId: "import",
          summary: `imported ${made.tasks + made.subtasks} tasks into ${plan.projects.length} project${plan.projects.length === 1 ? "" : "s"} from ClickUp`,
        },
        tx,
      );
    });
  } catch (err) {
    if (err instanceof ImportProblem) return { ok: false, error: err.message };
    throw err;
  }
  return { ok: true, value: { summary: { ...plan.summary, ...made }, report } };
}

/** Marks a stored import as finished, with what it made and what it left out. */
export async function finishImport(importId: string, status: "done" | "failed", summary: Record<string, number>, report: ReportLine[]): Promise<void> {
  // The export itself is dropped once it has been used: it can hold a whole workspace.
  await db
    .update(imports)
    .set({ status, summary, report: report.slice(0, 2000), finishedAt: new Date(), ...(status === "done" ? { snapshot: {} } : {}) })
    .where(eq(imports.id, importId));
}
