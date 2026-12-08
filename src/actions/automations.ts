"use server";

import { eq, inArray } from "drizzle-orm";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/db/client";
import { automationRuns, automations, projects, roles, templates, users, webhookEndpoints, webhookSources, workspace } from "@/db/schema";
import { audit } from "@/lib/audit";
import { requireCan, requireStaff } from "@/lib/auth";
import { canSwitchAutomation } from "@/lib/automation/access";
import { problemsIn, zDefinition, type Definition, type PersonTarget } from "@/lib/automation/definition";
import { enqueueRun, nextRunFor, retryRun } from "@/lib/automation/engine";
import { fail, firstIssue, zId, type FormState } from "@/lib/forms";

const MAX_AUTOMATIONS = 200;

/** Checks that everything a definition points at still exists, so a rule cannot be saved pointing at nothing. */
async function missingReferences(def: Definition, selfId: string | null): Promise<string | null> {
  const people: PersonTarget[] = [];
  const wanted = { users: new Set<string>(), roles: new Set<string>(), projects: new Set<string>(), templates: new Set<string>(), endpoints: new Set<string>(), sources: new Set<string>(), automations: new Set<string>() };
  if (def.trigger.kind === "webhook_received") wanted.sources.add(def.trigger.sourceId);
  for (const step of def.steps) {
    if (step.kind === "notify" || step.kind === "assign") people.push(...step.to);
    if (step.kind === "create_task") people.push(...step.assign);
    if (step.kind === "create_deal" && step.owner) people.push(step.owner);
    if (step.kind === "send_email" && step.to.type === "user") wanted.users.add(step.to.id);
    if (step.kind === "send_email" && step.templateId) wanted.templates.add(step.templateId);
    if ((step.kind === "create_task" || step.kind === "create_tasks") && step.project !== "record") wanted.projects.add(step.project);
    if (step.kind === "create_tasks") wanted.templates.add(step.templateId);
    if (step.kind === "call_webhook") wanted.endpoints.add(step.endpointId);
    if (step.kind === "start_automation") {
      if (step.automationId === selfId) return "An automation cannot start itself.";
      wanted.automations.add(step.automationId);
    }
  }
  for (const person of people) {
    if (person.type === "user") wanted.users.add(person.id);
    if (person.type === "role") wanted.roles.add(person.id);
  }
  const count = async (table: typeof users | typeof roles | typeof projects | typeof templates | typeof webhookEndpoints | typeof webhookSources | typeof automations, ids: Set<string>) =>
    ids.size === 0 ? 0 : (await db.select({ id: table.id }).from(table).where(inArray(table.id, [...ids]))).length;
  if ((await count(users, wanted.users)) !== wanted.users.size) return "One of the people chosen no longer exists.";
  if ((await count(roles, wanted.roles)) !== wanted.roles.size) return "One of the roles chosen no longer exists.";
  if ((await count(projects, wanted.projects)) !== wanted.projects.size) return "The project chosen for new tasks no longer exists.";
  if ((await count(templates, wanted.templates)) !== wanted.templates.size) return "A template this automation uses no longer exists.";
  if ((await count(webhookEndpoints, wanted.endpoints)) !== wanted.endpoints.size) return "The webhook endpoint chosen no longer exists.";
  if ((await count(webhookSources, wanted.sources)) !== wanted.sources.size) return "The incoming webhook chosen no longer exists.";
  if ((await count(automations, wanted.automations)) !== wanted.automations.size) return "The automation to start no longer exists.";
  return null;
}

async function workspaceTimezone(): Promise<string> {
  const [ws] = await db.select({ timezone: workspace.timezone }).from(workspace).where(eq(workspace.id, 1)).limit(1);
  return ws?.timezone ?? "UTC";
}

/** Creates an automation (id null) or saves changes to one. New automations start switched off. */
export async function saveAutomationAction(id: string | null, input: unknown): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  if (id !== null && !zId.safeParse(id).success) return fail("That automation could not be found.");
  const parsed = zDefinition.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const def = parsed.data;
  const problems = problemsIn(def);
  if (problems.length > 0) return fail(problems[0]);
  const missing = await missingReferences(def, id);
  if (missing) return fail(missing);
  const timezone = await workspaceTimezone();
  const values = { name: def.name, description: def.description, module: def.module, trigger: def.trigger, conditions: def.conditions, steps: def.steps, updatedAt: new Date() };

  if (id === null) {
    const all = await db.select({ id: automations.id }).from(automations);
    if (all.length >= MAX_AUTOMATIONS) return fail(`That is the limit of ${MAX_AUTOMATIONS} automations. Delete one you no longer use.`);
    const [row] = await db
      .insert(automations)
      .values({ ...values, enabled: false, createdBy: user.id })
      .returning({ id: automations.id });
    await audit({ actorId: user.id, action: "automation.create", entityType: "automation", entityId: row.id, summary: `created the automation ${def.name}` });
    redirect(`/admin/automations/${row.id}?saved=1`);
  }
  const [current] = await db.select({ enabled: automations.enabled }).from(automations).where(eq(automations.id, id)).limit(1);
  if (!current) return fail("That automation no longer exists.");
  await db
    .update(automations)
    .set({ ...values, nextRunAt: current.enabled ? nextRunFor(def, timezone) : null })
    .where(eq(automations.id, id));
  await audit({ actorId: user.id, action: "automation.update", entityType: "automation", entityId: id, summary: `changed the automation ${def.name}` });
  refresh();
  return { ok: "Saved." };
}

export async function setAutomationEnabledAction(id: string, enabled: boolean): Promise<FormState> {
  const user = await requireStaff();
  if (!zId.safeParse(id).success) return fail("That automation could not be found.");
  const [row] = await db.select().from(automations).where(eq(automations.id, id)).limit(1);
  if (!row || !canSwitchAutomation(user, row)) return fail("That automation could not be found.");
  const parsed = zDefinition.safeParse({ name: row.name, description: row.description, module: row.module, trigger: row.trigger, conditions: row.conditions, steps: row.steps });
  if (enabled && !parsed.success) return fail("This automation's set-up is not complete. Open it and save it first.");
  const nextRunAt = enabled && parsed.success ? nextRunFor(parsed.data, await workspaceTimezone()) : null;
  await db.update(automations).set({ enabled, nextRunAt, updatedAt: new Date() }).where(eq(automations.id, id));
  await audit({ actorId: user.id, action: enabled ? "automation.enable" : "automation.disable", entityType: "automation", entityId: id, summary: `switched ${enabled ? "on" : "off"} the automation ${row.name}` });
  refresh();
  return { ok: enabled ? "Switched on." : "Switched off." };
}

export async function deleteAutomationAction(id: string): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  if (!zId.safeParse(id).success) return fail("That automation could not be found.");
  const [row] = await db.delete(automations).where(eq(automations.id, id)).returning({ name: automations.name });
  if (!row) return fail("That automation no longer exists.");
  await audit({ actorId: user.id, action: "automation.delete", entityType: "automation", entityId: id, summary: `deleted the automation ${row.name}` });
  redirect("/admin/automations");
}

/** Runs a scheduled automation once, now, without waiting for its time. */
export async function runAutomationNowAction(id: string): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  if (!zId.safeParse(id).success) return fail("That automation could not be found.");
  const [row] = await db.select().from(automations).where(eq(automations.id, id)).limit(1);
  if (!row) return fail("That automation no longer exists.");
  if (row.trigger.kind !== "schedule") return fail("Only automations on a schedule can be run by hand. The others run when their trigger happens.");
  await enqueueRun({ automationId: id, reason: `Run by hand by ${user.name}`, context: { eventType: "manual", manual: true } });
  await audit({ actorId: user.id, action: "automation.run", entityType: "automation", entityId: id, summary: `ran the automation ${row.name} by hand` });
  refresh();
  return { ok: "Queued. It runs within a few seconds; reload to see the result." };
}

export async function retryRunAction(runId: string): Promise<FormState> {
  const user = await requireCan("settings", "edit");
  if (!zId.safeParse(runId).success) return fail("That run could not be found.");
  const [run] = await db.select({ automationId: automationRuns.automationId }).from(automationRuns).where(eq(automationRuns.id, runId)).limit(1);
  if (!run) return fail("That run no longer exists.");
  if (!(await retryRun(runId, user.name))) return fail("Only a failed run can be retried.");
  await audit({ actorId: user.id, action: "automation.retry", entityType: "automation", entityId: run.automationId, summary: "retried a failed automation run" });
  refresh();
  return { ok: "Retry queued. It carries on from the failed step within a few seconds; reload to see the result." };
}
