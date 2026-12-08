"use server";

import { and, eq, isNull, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/db/client";
import { clients, projects, templates, workspace } from "@/db/schema";
import { audit } from "@/lib/audit";
import { requireCan } from "@/lib/auth";
import { fail, firstIssue, zId, zName, type FormState } from "@/lib/forms";
import { todayInZone } from "@/lib/format";
import { createTasksFromItems } from "@/lib/ops/templates";
import { isTemplateKind, templateProblem, zTemplate, TEMPLATE_KINDS } from "@/lib/templates";

const MAX_TEMPLATES = 300;

export async function createTemplateAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  const kind = formData.get("kind");
  if (!isTemplateKind(kind)) return fail("Choose what kind of template to make.");
  const name = zName("Template name", 120).safeParse(formData.get("name") ?? "");
  if (!name.success) return fail(firstIssue(name.error));
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(templates);
  if (n >= MAX_TEMPLATES) return fail(`That is the limit of ${MAX_TEMPLATES} templates. Delete one that is no longer used.`);
  const [row] = await db.insert(templates).values({ kind, name: name.data, createdBy: user.id }).returning({ id: templates.id });
  await audit({ actorId: user.id, action: "template.create", entityType: "template", entityId: row.id, summary: `created the ${TEMPLATE_KINDS[kind].label.toLowerCase()} template ${name.data}` });
  redirect(`/admin/templates/${row.id}`);
}

export async function saveTemplateAction(id: string, input: unknown): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  if (!zId.safeParse(id).success) return fail("That template could not be found.");
  const [current] = await db.select().from(templates).where(eq(templates.id, id)).limit(1);
  if (!current || !isTemplateKind(current.kind)) return fail("That template no longer exists.");
  const parsed = zTemplate.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const problem = templateProblem(current.kind, parsed.data);
  if (problem) return fail(problem);
  const { name, description, subject, body, lists, items, fields } = parsed.data;
  await db
    .update(templates)
    .set({ name, description, subject, body, data: { lists, items, fields }, updatedAt: new Date() })
    .where(eq(templates.id, id));
  await audit({ actorId: user.id, action: "template.update", entityType: "template", entityId: id, summary: `changed the template ${name}` });
  refresh();
  return { ok: "Saved." };
}

export async function setTemplateArchivedAction(id: string, archived: boolean): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  if (!zId.safeParse(id).success) return fail("That template could not be found.");
  const [row] = await db
    .update(templates)
    .set({ archivedAt: archived ? new Date() : null })
    .where(eq(templates.id, id))
    .returning({ name: templates.name });
  if (!row) return fail("That template no longer exists.");
  await audit({ actorId: user.id, action: archived ? "template.archive" : "template.restore", entityType: "template", entityId: id, summary: `${archived ? "archived" : "restored"} the template ${row.name}` });
  refresh();
  return { ok: archived ? "Archived. It is no longer offered, and automation steps that use it will fail until they are changed." : "Restored." };
}

export async function deleteTemplateAction(id: string): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  if (!zId.safeParse(id).success) return fail("That template could not be found.");
  const [row] = await db.delete(templates).where(eq(templates.id, id)).returning({ name: templates.name });
  if (!row) return fail("That template no longer exists.");
  await audit({ actorId: user.id, action: "template.delete", entityType: "template", entityId: id, summary: `deleted the template ${row.name}` });
  redirect("/admin/templates");
}

/** Adds the tasks of a task list template to a project. Due dates count from today. */
export async function addTasksFromTemplateAction(projectId: string, _prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("projects", "create");
  const templateId = zId.safeParse(formData.get("templateId"));
  if (!zId.safeParse(projectId).success || !templateId.success) return fail("Choose a task list template.");
  const [template] = await db
    .select()
    .from(templates)
    .where(and(eq(templates.id, templateId.data), eq(templates.kind, "task_list"), isNull(templates.archivedAt)))
    .limit(1);
  if (!template) return fail("That template no longer exists.");
  const [project] = await db
    .select({ name: projects.name, key: projects.key, archivedAt: projects.archivedAt, clientName: clients.name })
    .from(projects)
    .leftJoin(clients, eq(projects.clientId, clients.id))
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!project) return fail("That project no longer exists.");
  if (project.archivedAt) return fail("This project is archived. Restore it to make changes.");
  const items = template.data.items ?? [];
  if (items.length === 0) return fail(`"${template.name}" has no tasks in it yet.`);
  const [ws] = await db.select().from(workspace).where(eq(workspace.id, 1)).limit(1);
  const today = todayInZone(ws?.timezone ?? "UTC");
  const result = await createTasksFromItems(
    user,
    projectId,
    items,
    { project: { name: project.name, key: project.key }, client: { name: project.clientName ?? "" } },
    { today, from: today, currency: ws?.currency ?? "USD", workspaceName: ws?.name ?? "" },
  );
  if (!result.ok) return fail(result.error);
  refresh();
  return { ok: `Added ${result.value.length} tasks from "${template.name}": ${result.value.join(", ")}.` };
}
