/**
 * The rule engine. Turns events into runs, fires date and schedule triggers,
 * and executes runs step by step with a log, waits, retries and a way to
 * carry on from a failed step. Runs in the worker (and from "Run now" and
 * "Retry" on the screens), so it imports nothing from Next.js.
 *
 * A run acts with no person behind it. Every change it makes goes through the
 * same operations the screens use, is written to the audit log under the
 * automation's name, and carries the run's id so that chains of automations
 * can be traced and loops stopped.
 */
import { and, asc, eq, inArray, isNull, like, lt, lte, sql } from "drizzle-orm";
import { db, type Tx } from "@/db/client";
import { automationRuns, automations, events, roles, templates, users, webhookEndpoints, type AutomationRow, type AutomationRunRow, type RunLogEntry } from "@/db/schema";
import { emailBrand, emailReady, queueEmail } from "../email/outbox";
import { messageEmail } from "../email/templates";
import { addDays, isIsoDate, todayInZone } from "../format";
import { parseMoney } from "../money";
import { localClock, type ModuleKey } from "../notifications";
import { notify } from "../notify";
import { assignRecord, setField } from "../ops/fields";
import { createDeal, createDraftInvoice, createLead } from "../ops/sales";
import { createTask, type OpActor } from "../ops/tasks";
import { createTasksFromItems } from "../ops/templates";
import { can, permissionsOf, seesMoney, type Area, type Grantee } from "../permissions";
import { activeUserIdsWhere } from "../role-data";
import { attemptDelivery, buildBody, loadDefsByEntity, queueDelivery } from "../webhooks/deliver";
import { EVENT_TYPES, isEntityKey, isEventType, type EntityKey } from "./catalog";
import { holds } from "./conditions";
import { cronFor, nextRun, zonedTime } from "./cron";
import { STEP_KINDS, describeTrigger, matches, triggerEntity, zDefinition, type Definition, type PersonTarget, type Step } from "./definition";
import { lookup, moneyAreasIn, render, type Bundle, type RenderOptions } from "./merge";
import { loadRecord, recordsOnDate, userNames, workspaceInfo, type Loaded, type Refs, type WorkspaceInfo } from "./records";

/** How many automations may set each other off in a row before the chain is stopped as a loop. */
export const MAX_DEPTH = 5;
/** Automatic tries of a step that failed for a passing reason, such as a webhook that is down. */
export const MAX_STEP_ATTEMPTS = 5;
const RETRY_MINUTES = [1, 5, 15, 60];
const STALE_LOCK_MS = 15 * 60_000;
const POLL_MS = 5 * 60_000;

/** A failure worth trying again by itself: the other side may be back in a minute. */
class Transient extends Error {}

export function parseAutomation(row: Pick<AutomationRow, "name" | "description" | "module" | "trigger" | "conditions" | "steps">): Definition | null {
  const parsed = zDefinition.safeParse({ name: row.name, description: row.description, module: row.module, trigger: row.trigger, conditions: row.conditions, steps: row.steps });
  return parsed.success ? parsed.data : null;
}

// Queueing -------------------------------------------------------------------------

export type RunRequest = {
  automationId: string;
  reason: string;
  eventId?: string | null;
  entity?: EntityKey | null;
  entityId?: string | null;
  context?: Record<string, unknown>;
  dedupeKey?: string | null;
  depth?: number;
  /** Set to record a run that is refused before it starts, so the refusal shows in the log. */
  refused?: string;
};

/** Adds a run to the queue. Returns null when a run with the same dedupe key already exists. */
export async function enqueueRun(request: RunRequest, tx?: Tx): Promise<string | null> {
  const now = new Date();
  const rows = await (tx ?? db)
    .insert(automationRuns)
    .values({
      automationId: request.automationId,
      reason: request.reason.slice(0, 300),
      eventId: request.eventId ?? null,
      entityType: request.entity ?? null,
      entityId: request.entityId ?? null,
      context: request.context ?? {},
      dedupeKey: request.dedupeKey ?? null,
      depth: request.depth ?? 0,
      ...(request.refused
        ? { status: "failed", error: request.refused, finishedAt: now, log: [{ at: now.toISOString(), step: null, label: "Not started", ok: false, detail: request.refused }] }
        : {}),
    })
    .onConflictDoNothing()
    .returning({ id: automationRuns.id });
  return rows[0]?.id ?? null;
}

const LOOP = `Stopped: more than ${MAX_DEPTH} automations set each other off in a row, which usually means a loop. Check which automations change the fields that others watch.`;

/** Adds what the trigger carried (a payment, a form, a webhook body) to the record's bundle. */
function withTriggerData(def: Definition, bundle: Bundle, data: unknown): Bundle {
  if (!data || typeof data !== "object") return bundle;
  if (def.trigger.kind === "payment_received") return { ...bundle, payment: data as Record<string, unknown> };
  if (def.trigger.kind === "webhook_received" || def.trigger.kind === "form_submitted") return { ...bundle, payload: data as Record<string, unknown> };
  return bundle;
}

/** The record an event is about, as automations and webhooks see it. */
function eventEntity(event: { type: string; entityType: string }): EntityKey | null {
  if (event.type === "payment.received") return "invoice";
  return isEntityKey(event.entityType) ? event.entityType : null;
}

/**
 * Turns events that have not been looked at yet into runs and webhook
 * deliveries. Several workers can do this at once: each takes its events
 * under a lock, and marks them in the same transaction as what it queues.
 */
export async function dispatchEvents(limit = 100): Promise<{ events: number; runs: number; deliveries: number }> {
  const ws = await workspaceInfo();
  const today = todayInZone(ws.timezone);
  return db.transaction(async (tx) => {
    const pending = await tx.select().from(events).where(isNull(events.dispatchedAt)).orderBy(asc(events.seq)).limit(limit).for("update", { skipLocked: true });
    const tally = { events: pending.length, runs: 0, deliveries: 0 };
    if (pending.length === 0) return tally;
    const active = await tx.select().from(automations).where(eq(automations.enabled, true));
    const endpoints = await tx.select().from(webhookEndpoints).where(eq(webhookEndpoints.enabled, true));
    const defs = endpoints.length > 0 ? await loadDefsByEntity() : new Map();
    // Which automation caused each event, so an automation is never set off by its own change.
    const causeIds = [...new Set(pending.map((e) => e.causedByRunId).filter((id): id is string => id !== null))];
    const causes = causeIds.length > 0 ? await tx.select({ id: automationRuns.id, automationId: automationRuns.automationId }).from(automationRuns).where(inArray(automationRuns.id, causeIds)) : [];
    const causedBy = new Map(causes.map((c) => [c.id, c.automationId]));

    for (const event of pending) {
      const entity = eventEntity(event);
      let loaded: Loaded | null | undefined;
      const load = async () => {
        if (loaded === undefined) loaded = entity ? await loadRecord(entity, event.entityId, ws) : null;
        return loaded;
      };
      const label = isEventType(event.type) ? EVENT_TYPES[event.type].label : event.type;

      for (const automation of active) {
        const def = parseAutomation(automation);
        if (!def || !matches(def.trigger, event)) continue;
        if (event.causedByRunId && causedBy.get(event.causedByRunId) === automation.id) continue;
        const wanted = triggerEntity(def.trigger);
        const record = wanted ? await load() : null;
        if (wanted && !record) continue;
        if (!holds(def.conditions, withTriggerData(def, record?.bundle ?? {}, event.payload.data), today)) continue;
        const id = await enqueueRun(
          {
            automationId: automation.id,
            reason: `${label}${record ? `: ${record.refs.label}` : event.payload.summary ? `: ${event.payload.summary}` : ""}`,
            eventId: event.id,
            entity: wanted,
            entityId: wanted ? event.entityId : null,
            context: { eventType: event.type, data: event.payload.data ?? null, changes: event.payload.changes ?? null },
            depth: event.depth,
            refused: event.depth >= MAX_DEPTH ? LOOP : undefined,
          },
          tx,
        );
        if (id) tally.runs++;
      }

      for (const endpoint of endpoints) {
        if (!endpoint.events.includes(event.type)) continue;
        const record = await load();
        await queueDelivery({ endpointId: endpoint.id, eventId: event.id, eventType: event.type, body: buildBody(event, record?.bundle ?? null, defs, endpoint, ws.name) }, tx);
        tally.deliveries++;
      }
      await tx.update(events).set({ dispatchedAt: new Date() }).where(eq(events.id, event.id));
    }
    return tally;
  });
}

/** Records already weighed today and found not to meet the conditions, so each is weighed once a day per worker. */
const weighed = new Set<string>();
let weighedDay = "";

/** "A date is reached" triggers: once the time of day has come, queue a run for every record whose date matches. */
export async function fireDateTriggers(now: Date = new Date()): Promise<number> {
  const ws = await workspaceInfo();
  const clock = localClock(now, ws.timezone);
  if (weighedDay !== clock.date) {
    weighed.clear();
    weighedDay = clock.date;
  }
  const active = await db.select().from(automations).where(eq(automations.enabled, true));
  let queued = 0;
  for (const automation of active) {
    const def = parseAutomation(automation);
    if (!def || def.trigger.kind !== "date_reached") continue;
    const trigger = def.trigger;
    const [hour, minute] = trigger.at.split(":").map(Number);
    if (clock.minutes < hour * 60 + minute) continue;
    // A trigger "2 days after the due date" fires today for records due two days ago.
    const ids = await recordsOnDate(trigger.entity, trigger.field, addDays(clock.date, -trigger.offsetDays));
    if (ids.length === 0) continue;
    const prefix = `${clock.date}:`;
    const existing = await db
      .select({ key: automationRuns.dedupeKey })
      .from(automationRuns)
      .where(and(eq(automationRuns.automationId, automation.id), like(automationRuns.dedupeKey, `${prefix}%`)));
    const already = new Set(existing.map((row) => row.key));
    for (const id of ids) {
      const key = `${prefix}${id}`;
      if (already.has(key) || weighed.has(`${automation.id}:${key}`)) continue;
      const record = await loadRecord(trigger.entity, id, ws);
      if (!record || !holds(def.conditions, record.bundle, clock.date)) {
        weighed.add(`${automation.id}:${key}`);
        continue;
      }
      const runId = await enqueueRun({ automationId: automation.id, reason: `${describeTrigger(trigger)}: ${record.refs.label}`, entity: trigger.entity, entityId: id, dedupeKey: key, context: { eventType: "date.reached" } });
      if (runId) queued++;
    }
  }
  return queued;
}

/** Schedule triggers: queue a run for each automation whose time has come, and work out its next time. */
export async function fireSchedules(now: Date = new Date()): Promise<number> {
  const due = await db
    .select()
    .from(automations)
    .where(and(eq(automations.enabled, true), lte(automations.nextRunAt, now)));
  if (due.length === 0) return 0;
  const ws = await workspaceInfo();
  let queued = 0;
  for (const automation of due) {
    const def = parseAutomation(automation);
    if (!def || def.trigger.kind !== "schedule" || !automation.nextRunAt) {
      await db.update(automations).set({ nextRunAt: null }).where(eq(automations.id, automation.id));
      continue;
    }
    const runId = await enqueueRun({
      automationId: automation.id,
      reason: describeTrigger(def.trigger),
      dedupeKey: `schedule:${automation.nextRunAt.toISOString()}`,
      context: { eventType: "schedule" },
    });
    if (runId) queued++;
    await db
      .update(automations)
      .set({ nextRunAt: nextRun(cronFor(def.trigger), now, ws.timezone) })
      .where(eq(automations.id, automation.id));
  }
  return queued;
}

/** When a schedule-triggered automation should run next, or null for every other kind. */
export function nextRunFor(def: Definition, timezone: string, now: Date = new Date()): Date | null {
  return def.trigger.kind === "schedule" ? nextRun(cronFor(def.trigger), now, timezone) : null;
}

// Running --------------------------------------------------------------------------

type Outcome = { done: string } | { wait: Date; advance: boolean; detail: string | null };

type Env = {
  run: AutomationRunRow;
  automation: AutomationRow;
  def: Definition;
  ws: WorkspaceInfo;
  today: string;
  bundle: Bundle;
  refs: Refs | null;
  actor: OpActor;
  context: Record<string, unknown>;
  /** Saves the context straight away, for steps that must remember something before they can fail. */
  remember: () => Promise<void>;
};

const done = (detail: string): Outcome => ({ done: detail });

const renderOptions = (env: Env, extra: Partial<RenderOptions> = {}): RenderOptions => ({ today: env.today, currency: env.ws.currency, workspaceName: env.ws.name, ...extra });

async function granteesOf(ids: string[]): Promise<Map<string, Grantee>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: users.id, key: roles.key, kind: roles.kind, permissions: roles.permissions })
    .from(users)
    .innerJoin(roles, eq(users.roleId, roles.id))
    .where(inArray(users.id, ids));
  return new Map(rows.map((row) => [row.id, { role: row.kind, permissions: permissionsOf(row) }]));
}

/** The people a step points at, for this record. People who cannot be worked out are simply absent. */
async function resolvePeople(targets: PersonTarget[], refs: Refs | null): Promise<string[]> {
  const ids = new Set<string>();
  for (const target of targets) {
    if (target.type === "user") ids.add(target.id);
    else if (target.type === "role") {
      const rows = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.roleId, target.id), eq(users.isActive, true)));
      for (const row of rows) ids.add(row.id);
    } else if (target.type === "project_lead" && refs?.projectLeadId) ids.add(refs.projectLeadId);
    else if (target.type === "assignees") for (const id of refs?.assigneeIds ?? []) ids.add(id);
    else if (target.type === "owner" && refs?.ownerId) ids.add(refs.ownerId);
    else if (target.type === "creator" && refs?.creatorId) ids.add(refs.creatorId);
  }
  return [...ids];
}

const describeTargets = (targets: PersonTarget[]): string =>
  targets
    .map((t) => (t.type === "project_lead" ? "the project has no lead" : t.type === "assignees" ? "the task has no assignees" : t.type === "owner" ? "the record has no owner" : t.type === "creator" ? "nobody is recorded as its creator" : "the person or role chosen has nobody active"))
    .filter((text, i, all) => all.indexOf(text) === i)
    .join(", and ");

function projectFor(step: { project: string }, env: Env): string {
  const projectId = step.project === "record" ? env.refs?.projectId : step.project;
  if (!projectId) throw new Error("This record has no project to put the task in.");
  return projectId;
}

const STEPS: { [K in Step["kind"]]: (step: Extract<Step, { kind: K }>, index: number, env: Env) => Promise<Outcome> } = {
  async notify(step, _index, env) {
    const names = await userNames(await resolvePeople(step.to, env.refs));
    if (names.size === 0) return done(`Nobody to notify: ${describeTargets(step.to)}.`);
    const ids = [...names.keys()];
    const areas = moneyAreasIn(step.message);
    // Someone whose role hides amounts gets the same message with the amounts hidden.
    const grantees = areas.length > 0 ? await granteesOf(ids) : new Map<string, Grantee>();
    const sees = (id: string) => areas.every((area) => seesMoney(grantees.get(id) ?? { role: "member", permissions: {} }, area));
    const groups = areas.length === 0 ? [{ ids, money: true }] : [{ ids: ids.filter(sees), money: true }, { ids: ids.filter((id) => !sees(id)), money: false }];
    const module_: ModuleKey = env.automation.module === "general" ? "automation" : (env.automation.module as ModuleKey);
    for (const group of groups) {
      if (group.ids.length === 0) continue;
      await notify({
        userIds: group.ids,
        actorId: null,
        event: "automation",
        module: module_,
        title: render(step.message, env.bundle, renderOptions(env, { seesMoney: () => group.money })),
        link: env.refs?.link ?? "/inbox",
      });
    }
    return done(`Notified ${[...names.values()].join(", ")}.`);
  },

  async send_email(step, _index, env) {
    let to = "";
    let toName = "";
    let userId: string | null = null;
    let money: (area: Area) => boolean = () => true;
    if (step.to.type === "record") {
      to = env.refs?.email ?? "";
      toName = env.refs?.emailName ?? "";
      if (!to) throw new Error("The record has no email address to send to.");
    } else if (step.to.type === "user") {
      const [person] = await db
        .select({ id: users.id, email: users.email, name: users.name })
        .from(users)
        .where(and(eq(users.id, step.to.id), eq(users.isActive, true)))
        .limit(1);
      if (!person) throw new Error("The person this email goes to is no longer active.");
      const grantee = (await granteesOf([person.id])).get(person.id);
      money = (area) => (grantee ? seesMoney(grantee, area) : false);
      [to, toName, userId] = [person.email, person.name, person.id];
    } else to = step.to.address;

    let { subject, body } = step;
    if (step.templateId) {
      const [template] = await db
        .select({ subject: templates.subject, body: templates.body })
        .from(templates)
        .where(and(eq(templates.id, step.templateId), eq(templates.kind, "email"), isNull(templates.archivedAt)))
        .limit(1);
      if (!template) throw new Error("The email template this step uses no longer exists.");
      ({ subject, body } = template);
    }
    const ready = await emailReady();
    if (!ready.ready) throw new Error(`Email is not set up: ${ready.reason}`);
    const options = renderOptions(env, { seesMoney: money });
    const message = messageEmail(await emailBrand(), { subject: render(subject, env.bundle, options), body: render(body, env.bundle, options) });
    await queueEmail({ ...message, to, toName, template: "automation", entityType: env.refs?.entity, entityId: env.refs?.id, userId });
    return done(`Queued an email to ${to}.`);
  },

  async create_task(step, _index, env) {
    // What a task says is read by everyone on the project, so amounts never go into it.
    const options = renderOptions(env, { seesMoney: () => false });
    const result = await createTask(env.actor, {
      projectId: projectFor(step, env),
      title: render(step.title, env.bundle, options).slice(0, 300),
      description: render(step.description, env.bundle, options).slice(0, 5000),
      dueDate: step.dueInDays === null ? null : addDays(env.today, step.dueInDays),
      priority: step.priority,
      assigneeIds: [...(await userNames(await resolvePeople(step.assign, env.refs))).keys()],
    });
    if (!result.ok) throw new Error(result.error);
    return done(`Created task ${result.value.ref}.`);
  },

  async create_tasks(step, _index, env) {
    const [template] = await db
      .select()
      .from(templates)
      .where(and(eq(templates.id, step.templateId), eq(templates.kind, "task_list"), isNull(templates.archivedAt)))
      .limit(1);
    if (!template) throw new Error("The task list template this step uses no longer exists.");
    const created = await createTasksFromItems(env.actor, projectFor(step, env), template.data.items ?? [], env.bundle, { ...renderOptions(env), from: env.today });
    if (!created.ok) throw new Error(created.error);
    const refs = created.value;
    return done(refs.length > 0 ? `Created ${refs.length} tasks from "${template.name}": ${refs.join(", ")}.` : `"${template.name}" has no tasks in it.`);
  },

  async create_lead(step, _index, env) {
    const options = renderOptions(env, { seesMoney: () => false, raw: true });
    const text = (template: string) => render(template, env.bundle, options).trim();
    const result = await createLead(env.actor, { name: text(step.name), email: text(step.email), phone: text(step.phone), companyName: text(step.company), message: text(step.message), source: text(step.source) });
    if (!result.ok) throw new Error(result.error);
    env.context.createdLeadId = result.value.id;
    return done(`Created the lead ${result.value.name}.`);
  },

  async create_deal(step, _index, env) {
    const options = renderOptions(env, { raw: true });
    const valueText = render(step.value, env.bundle, options).trim();
    const amount = valueText === "" ? 0 : parseMoney(valueText);
    if (amount === null) throw new Error(`"${valueText}" is not an amount.`);
    const owners = step.owner ? [...(await userNames(await resolvePeople([step.owner], env.refs))).keys()] : [];
    const result = await createDeal(env.actor, {
      title: render(step.title, env.bundle, renderOptions(env, { seesMoney: () => false })),
      amount,
      clientId: env.refs?.clientId ?? null,
      ownerId: owners[0] ?? null,
      leadId: env.refs?.entity === "lead" ? env.refs.id : null,
    });
    if (!result.ok) throw new Error(result.error);
    return done(`Created the deal ${result.value.ref}.`);
  },

  async create_invoice(step, _index, env) {
    if (!env.refs?.clientId) throw new Error("This record has no client to invoice.");
    const amountText = render(step.amount, env.bundle, renderOptions(env, { raw: true })).trim();
    const amount = parseMoney(amountText);
    if (amount === null || amount <= 0) throw new Error(`"${amountText}" is not an amount above zero.`);
    const result = await createDraftInvoice(env.actor, {
      clientId: env.refs.clientId,
      projectId: env.refs.projectId,
      description: render(step.description, env.bundle, renderOptions(env)),
      amount,
    });
    if (!result.ok) throw new Error(result.error);
    return done("Started a draft invoice. A person issues it after checking it.");
  },

  async update_field(step, _index, env) {
    if (!env.refs) throw new Error("There is no record to update.");
    const [ns, ...rest] = step.field.split(".");
    if (ns !== env.refs.entity) throw new Error(`Only the ${env.refs.entity}'s own fields can be updated.`);
    const result = await setField(env.actor, env.refs.entity, env.refs.id, rest.join("."), render(step.value, env.bundle, renderOptions(env, { seesMoney: () => false, raw: true })));
    if (!result.ok) throw new Error(result.error);
    return done(result.value);
  },

  async assign(step, _index, env) {
    if (!env.refs) throw new Error("There is no record to assign.");
    const ids = [...(await userNames(await resolvePeople(step.to, env.refs))).keys()];
    if (ids.length === 0) return done(`Nobody to assign: ${describeTargets(step.to)}.`);
    const result = await assignRecord(env.actor, env.refs.entity, env.refs.id, ids);
    if (!result.ok) throw new Error(result.error);
    return done(result.value);
  },

  async wait(step, index, env) {
    const now = Date.now();
    if (step.mode === "duration") {
      const ms = step.amount * { minutes: 60_000, hours: 3_600_000, days: 86_400_000 }[step.unit];
      return { wait: new Date(now + ms), advance: true, detail: `Waiting ${step.amount} ${step.amount === 1 ? step.unit.replace(/s$/, "") : step.unit}.` };
    }
    if (step.mode === "until_date") {
      const value = lookup(env.bundle, step.field);
      if (!isIsoDate(value)) return done("There is no date to wait for, so it carried on.");
      const day = addDays(value, step.offsetDays);
      const [y, m, d] = day.split("-").map(Number);
      const target = zonedTime(y, m, d, 9, 0, env.ws.timezone);
      if (target.getTime() <= now) return done("That date has already come, so it carried on.");
      return { wait: target, advance: true, detail: `Waiting until ${day}.` };
    }
    if (holds(step.conditions, env.bundle, env.today)) return done("The condition is met.");
    const key = `waitDeadline${index}`;
    const first = typeof env.context[key] !== "number";
    if (first) env.context[key] = now + step.timeoutDays * 86_400_000;
    if (now >= (env.context[key] as number)) throw new Error(`Waited ${step.timeoutDays} days and the condition was still not met.`);
    return { wait: new Date(now + POLL_MS), advance: false, detail: first ? `Waiting for the condition, for up to ${step.timeoutDays} days.` : null };
  },

  async call_webhook(step, index, env) {
    const [endpoint] = await db.select().from(webhookEndpoints).where(eq(webhookEndpoints.id, step.endpointId)).limit(1);
    if (!endpoint) throw new Error("The webhook endpoint this step calls no longer exists.");
    if (!endpoint.enabled) throw new Error(`The endpoint "${endpoint.name}" is switched off.`);
    const deliveries = (env.context.deliveries ?? {}) as Record<string, string>;
    let deliveryId = deliveries[String(index)];
    if (!deliveryId) {
      const eventType = typeof env.context.eventType === "string" ? env.context.eventType : "automation.step";
      const body = buildBody(
        {
          id: env.run.eventId ?? env.run.id,
          seq: 0,
          type: eventType,
          entityType: env.run.entityType ?? "automation",
          entityId: env.run.entityId ?? env.automation.id,
          payload: { summary: env.run.reason, changes: (env.context.changes ?? undefined) as Record<string, [unknown, unknown]> | undefined, data: (env.context.data ?? undefined) as Record<string, unknown> | undefined },
          createdAt: env.run.createdAt,
        },
        Object.keys(env.bundle).length > 0 ? env.bundle : null,
        await loadDefsByEntity(),
        endpoint,
        env.ws.name,
      );
      deliveryId = await queueDelivery({ endpointId: endpoint.id, eventId: env.run.eventId, eventType, body, runId: env.run.id });
      // Remembered before sending, so a retry sends the same delivery again instead of making a second one.
      env.context.deliveries = { ...deliveries, [String(index)]: deliveryId };
      await env.remember();
    }
    const result = await attemptDelivery(deliveryId);
    if (result.ok) return done(`Sent to ${endpoint.name}, which answered ${result.status}.`);
    if (result.retryable) throw new Transient(`${endpoint.name}: ${result.error}`);
    throw new Error(`${endpoint.name}: ${result.error}`);
  },

  async start_automation(step, _index, env) {
    const [target] = await db.select().from(automations).where(eq(automations.id, step.automationId)).limit(1);
    if (!target) throw new Error("The automation this step starts no longer exists.");
    if (target.id === env.automation.id) throw new Error("An automation cannot start itself.");
    if (!target.enabled) throw new Error(`"${target.name}" is switched off.`);
    if (env.run.depth + 1 >= MAX_DEPTH) throw new Error(LOOP);
    await enqueueRun({
      automationId: target.id,
      reason: `Started by "${env.automation.name}"${env.refs ? `: ${env.refs.label}` : ""}`,
      entity: isEntityKey(env.run.entityType) ? env.run.entityType : null,
      entityId: env.run.entityId,
      context: { eventType: env.context.eventType ?? null, data: env.context.data ?? null },
      depth: env.run.depth + 1,
    });
    return done(`Started "${target.name}".`);
  },
};

async function tellAdmins(automation: AutomationRow, run: AutomationRunRow, error: string): Promise<void> {
  const admins = await activeUserIdsWhere((role) => can(role, "settings", "edit"));
  await notify({
    userIds: admins,
    actorId: null,
    event: "automation_failed",
    module: "automation",
    title: `The automation "${automation.name}" failed: ${error}`.slice(0, 280),
    link: `/admin/automations/${automation.id}?run=${run.id}`,
  });
}

/** Runs one claimed run from where it stands until it finishes, waits, or fails. */
async function executeRun(runId: string): Promise<AutomationRunRow["status"]> {
  const [row] = await db
    .select({ run: automationRuns, automation: automations })
    .from(automationRuns)
    .innerJoin(automations, eq(automationRuns.automationId, automations.id))
    .where(eq(automationRuns.id, runId))
    .limit(1);
  if (!row) return "failed";
  const { run, automation } = row;
  const log: RunLogEntry[] = [...run.log];
  const context: Record<string, unknown> = { ...run.context };
  let stepIndex = run.stepIndex;
  let attempts = run.attempts;

  const save = (patch: Partial<typeof automationRuns.$inferInsert>) =>
    db
      .update(automationRuns)
      .set({ log, context, stepIndex, attempts, ...patch })
      .where(eq(automationRuns.id, run.id));
  const note = (step: number | null, label: string, ok: boolean, detail: string) => log.push({ at: new Date().toISOString(), step, label, ok, detail });
  const finish = async (status: "succeeded" | "failed" | "stopped", error = "") => {
    await save({ status, error, lockedAt: null, finishedAt: new Date() });
    if (status === "failed") await tellAdmins(automation, run, error);
    return status;
  };

  const def = parseAutomation(automation);
  if (!def) {
    const error = "This automation's set-up is no longer valid. Open it, check each part and save it again.";
    note(null, "Not started", false, error);
    return finish("failed", error);
  }
  if (!automation.enabled && run.context.manual !== true) {
    note(null, "Stopped", true, "The automation was switched off, so this run went no further.");
    return finish("stopped");
  }
  const ws = await workspaceInfo();
  const actor: OpActor = { id: null, name: `Automation: ${automation.name}`, origin: { runId: run.id, depth: run.depth } };
  const entity = isEntityKey(run.entityType) ? run.entityType : null;

  while (stepIndex < def.steps.length) {
    const step = def.steps[stepIndex];
    const label = STEP_KINDS[step.kind];
    const loaded = entity && run.entityId ? await loadRecord(entity, run.entityId, ws) : null;
    if (entity && run.entityId && !loaded) {
      const error = "The record this run was about no longer exists.";
      note(stepIndex, label, false, error);
      return finish("failed", error);
    }
    const env: Env = {
      run,
      automation,
      def,
      ws,
      today: todayInZone(ws.timezone),
      bundle: withTriggerData(def, loaded?.bundle ?? {}, context.data),
      refs: loaded?.refs ?? null,
      actor,
      context,
      remember: async () => {
        await save({});
      },
    };
    try {
      const outcome = await (STEPS[step.kind] as (s: Step, i: number, e: Env) => Promise<Outcome>)(step, stepIndex, env);
      attempts = 0;
      if ("wait" in outcome) {
        if (outcome.detail) note(stepIndex, label, true, outcome.detail);
        if (outcome.advance) stepIndex++;
        await save({ status: "waiting", resumeAt: outcome.wait, lockedAt: null, error: "" });
        return "waiting";
      }
      note(stepIndex, label, true, outcome.done);
      stepIndex++;
      await save({});
    } catch (caught) {
      const error = caught instanceof Error ? caught.message : "Something went wrong.";
      const delay = RETRY_MINUTES[attempts];
      if (caught instanceof Transient && attempts + 1 < MAX_STEP_ATTEMPTS && delay !== undefined) {
        attempts++;
        note(stepIndex, label, false, `${error} Trying again in ${delay} ${delay === 1 ? "minute" : "minutes"} (attempt ${attempts} of ${MAX_STEP_ATTEMPTS}).`);
        await save({ status: "retrying", resumeAt: new Date(Date.now() + delay * 60_000), lockedAt: null, error });
        return "retrying";
      }
      note(stepIndex, label, false, error);
      return finish("failed", error);
    }
  }
  return finish("succeeded");
}

/** Runs everything that is due. Each worker takes its runs under a lock, so two workers never run the same one. */
export async function runDueAutomations(limit = 20): Promise<Record<string, number>> {
  const stuck = "The worker stopped while this run was in progress. Check what its last step did, then retry to carry on from there.";
  await db
    .update(automationRuns)
    .set({ status: "failed", error: stuck, lockedAt: null, finishedAt: new Date() })
    .where(and(eq(automationRuns.status, "running"), lt(automationRuns.lockedAt, new Date(Date.now() - STALE_LOCK_MS))));
  const claimed = await db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: automationRuns.id })
      .from(automationRuns)
      .where(and(inArray(automationRuns.status, ["queued", "waiting", "retrying"]), lte(automationRuns.resumeAt, sql`now()`)))
      .orderBy(asc(automationRuns.resumeAt))
      .limit(limit)
      .for("update", { skipLocked: true });
    const ids = rows.map((r) => r.id);
    if (ids.length > 0) {
      await tx
        .update(automationRuns)
        .set({ status: "running", lockedAt: new Date(), startedAt: sql`coalesce(${automationRuns.startedAt}, now())` })
        .where(inArray(automationRuns.id, ids));
    }
    return ids;
  });
  const tally: Record<string, number> = {};
  for (const id of claimed) {
    let status: string;
    try {
      status = await executeRun(id);
    } catch (caught) {
      // A fault in the engine itself, not in a step. The run is marked failed so it never stays locked.
      const error = caught instanceof Error ? caught.message : "Something went wrong.";
      await db.update(automationRuns).set({ status: "failed", error, lockedAt: null, finishedAt: new Date() }).where(eq(automationRuns.id, id));
      status = "failed";
    }
    tally[status] = (tally[status] ?? 0) + 1;
    await db
      .update(automations)
      .set({ lastRunAt: new Date() })
      .where(eq(automations.id, sql`(select automation_id from automation_runs where id = ${id})`));
  }
  return tally;
}

/** Puts a failed run back in the queue, to carry on from the step that failed. */
export async function retryRun(runId: string, byName: string): Promise<boolean> {
  const [run] = await db.select().from(automationRuns).where(eq(automationRuns.id, runId)).limit(1);
  if (!run || run.status !== "failed") return false;
  const rows = await db
    .update(automationRuns)
    .set({
      status: "queued",
      resumeAt: new Date(),
      attempts: 0,
      error: "",
      finishedAt: null,
      log: [...run.log, { at: new Date().toISOString(), step: null, label: "Retry", ok: true, detail: `${byName} asked for a retry. Carrying on from step ${run.stepIndex + 1}.` }],
    })
    .where(and(eq(automationRuns.id, runId), eq(automationRuns.status, "failed")))
    .returning({ id: automationRuns.id });
  return rows.length === 1;
}

/** One pass of everything the worker does for automations. */
export async function automationPass(options: { timed?: boolean } = {}): Promise<string> {
  // Date and schedule triggers are checked about once a minute; events and due runs on every pass.
  const dated = options.timed === false ? 0 : await fireDateTriggers();
  const scheduled = options.timed === false ? 0 : await fireSchedules();
  const dispatched = await dispatchEvents();
  const ran = await runDueAutomations();
  const parts = [
    dispatched.events ? `${dispatched.events} events` : "",
    dated + scheduled ? `${dated + scheduled} timed` : "",
    dispatched.deliveries ? `${dispatched.deliveries} webhooks queued` : "",
    ...Object.entries(ran).map(([status, n]) => `${n} ${status}`),
  ].filter(Boolean);
  return parts.join(", ");
}
