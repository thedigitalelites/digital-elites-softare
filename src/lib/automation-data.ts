import "server-only";
import { and, asc, desc, eq, isNull, ne, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { automationRuns, automations, customFields, pipelineStages, projects, roles, statuses, templates, users, webhookEndpoints, webhookSources } from "@/db/schema";
import type { SessionUser } from "./auth";
import { canSeeAutomation, canSeeAutomations } from "./automation/access";

/** Automations the person may see, each with how its runs have gone. */
export async function listAutomations(user: SessionUser) {
  if (!canSeeAutomations(user)) return [];
  // In the subqueries the outer table is named in full: a bare "id" there would mean the run's own id.
  const rows = await db
    .select({
      automation: automations,
      runs: sql<number>`(select count(*)::int from automation_runs r where r.automation_id = "automations"."id")`,
      failed: sql<number>`(select count(*)::int from automation_runs r where r.automation_id = "automations"."id" and r.status = 'failed')`,
      lastStatus: sql<string | null>`(select r.status from automation_runs r where r.automation_id = "automations"."id" order by r.created_at desc limit 1)`,
      lastAt: sql<Date | null>`(select max(r.created_at) from automation_runs r where r.automation_id = "automations"."id")`,
    })
    .from(automations)
    .orderBy(asc(automations.name));
  return rows
    .filter((row) => canSeeAutomation(user, row.automation))
    .map((row) => ({ ...row.automation, runs: row.runs, failed: row.failed, lastStatus: row.lastStatus, lastAt: row.lastAt ? new Date(row.lastAt) : null }));
}

export type AutomationListRow = Awaited<ReturnType<typeof listAutomations>>[number];

export async function getAutomation(user: SessionUser, id: string) {
  const [row] = await db.select().from(automations).where(eq(automations.id, id)).limit(1);
  return row && canSeeAutomation(user, row) ? row : null;
}

export const RUNS_PAGE = 50;

export async function listRuns(automationId: string) {
  return db.select().from(automationRuns).where(eq(automationRuns.automationId, automationId)).orderBy(desc(automationRuns.createdAt)).limit(RUNS_PAGE);
}

/** Everything the builder's pickers offer. Read once per page. */
export async function builderOptions(exceptAutomationId?: string) {
  const [people, roleRows, projectRows, sources, endpoints, others, templateRows, fieldRows, statusRows, stageRows] = await Promise.all([
    db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(eq(users.isActive, true), ne(users.role, "client")))
      .orderBy(asc(users.name)),
    db.select({ id: roles.id, name: roles.name }).from(roles).where(ne(roles.kind, "client")).orderBy(asc(roles.name)),
    db.select({ id: projects.id, name: projects.name }).from(projects).where(isNull(projects.archivedAt)).orderBy(asc(projects.name)),
    db.select({ id: webhookSources.id, name: webhookSources.name }).from(webhookSources).orderBy(asc(webhookSources.name)),
    db.select({ id: webhookEndpoints.id, name: webhookEndpoints.name }).from(webhookEndpoints).orderBy(asc(webhookEndpoints.name)),
    db.select({ id: automations.id, name: automations.name }).from(automations).orderBy(asc(automations.name)),
    db.select({ id: templates.id, name: templates.name, kind: templates.kind, body: templates.body }).from(templates).where(isNull(templates.archivedAt)).orderBy(asc(templates.name)),
    db
      .select({ id: customFields.id, entity: customFields.entity, label: customFields.label, type: customFields.type })
      .from(customFields)
      .where(isNull(customFields.archivedAt))
      .orderBy(asc(customFields.position)),
    db.selectDistinct({ name: statuses.name }).from(statuses).orderBy(asc(statuses.name)),
    db.select({ name: pipelineStages.name }).from(pipelineStages).orderBy(asc(pipelineStages.position)),
  ]);
  return {
    people,
    roles: roleRows,
    projects: projectRows,
    sources,
    endpoints,
    automations: others.filter((a) => a.id !== exceptAutomationId),
    emailTemplates: templateRows.filter((t) => t.kind === "email").map(({ id, name }) => ({ id, name })),
    taskTemplates: templateRows.filter((t) => t.kind === "task_list").map(({ id, name }) => ({ id, name })),
    messageTemplates: templateRows.filter((t) => t.kind === "message").map(({ id, name, body }) => ({ id, name, body })),
    customFields: fieldRows.filter((f) => f.entity !== "employee").map((f) => ({ id: f.id, entity: f.entity as string, label: f.label, type: f.type as string })),
    statusNames: statusRows.map((s) => s.name),
    stageNames: stageRows.map((s) => s.name),
  };
}

export type BuilderOptions = Awaited<ReturnType<typeof builderOptions>>;
