/**
 * The shape of an automation: its trigger, its conditions and its steps.
 * Validation, matching events to triggers, and plain-word descriptions. Pure.
 */
import { z } from "zod";
import { ENTITIES, ENTITY_KEYS, dateFieldsOf, fieldInfo, namespacesOf, type EntityKey, type EventType, type ModuleName } from "./catalog";
import { OPERATOR_KEYS, describeRule, type Conditions } from "./conditions";
import { cronFor, describeSchedule, isClockTime, parseCron } from "./cron";
import { unknownFields } from "./merge";

const zUuid = z.uuid();
const zEntity = z.enum(ENTITY_KEYS);
const zTemplate = (max: number) => z.string().trim().max(max);

// Triggers -----------------------------------------------------------------------

export const TRIGGER_KINDS = {
  record_created: "A record is created",
  record_updated: "A record is changed",
  field_changed: "A field changes",
  status_changed: "The status changes",
  date_reached: "A date is reached",
  form_submitted: "The enquiry form is submitted",
  payment_received: "A payment is received",
  list_completed: "Every task in a list is done",
  webhook_received: "An incoming webhook arrives",
  schedule: "On a schedule",
} as const;
export type TriggerKind = keyof typeof TRIGGER_KINDS;

const zTrigger = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("record_created"), entity: zEntity }),
  z.object({ kind: z.literal("record_updated"), entity: zEntity }),
  z.object({ kind: z.literal("field_changed"), entity: zEntity, field: z.string().trim().min(1).max(60), to: zTemplate(200).default("") }),
  z.object({ kind: z.literal("status_changed"), entity: zEntity, to: zTemplate(200).default("") }),
  z.object({
    kind: z.literal("date_reached"),
    entity: zEntity,
    field: z.string().trim().min(1).max(60),
    /** Negative is before the date, positive after, zero on the day. */
    offsetDays: z.number().int().min(-365).max(365),
    at: z.string().refine(isClockTime, "Enter the time as HH:MM."),
  }),
  z.object({ kind: z.literal("form_submitted") }),
  z.object({ kind: z.literal("payment_received") }),
  z.object({ kind: z.literal("list_completed") }),
  z.object({ kind: z.literal("webhook_received"), sourceId: zUuid }),
  z.object({
    kind: z.literal("schedule"),
    every: z.enum(["day", "week", "month", "cron"]),
    time: z.string().refine(isClockTime, "Enter the time as HH:MM."),
    weekday: z.number().int().min(0).max(6),
    day: z.number().int().min(1).max(28),
    cron: z.string().trim().max(60),
  }),
]);
export type Trigger = z.infer<typeof zTrigger>;

/** The record a trigger hands to the conditions and steps, if it has one. */
export function triggerEntity(trigger: Trigger): EntityKey | null {
  if ("entity" in trigger) return trigger.entity;
  if (trigger.kind === "form_submitted") return "lead";
  if (trigger.kind === "payment_received") return "invoice";
  // The task that was closed last. Its list and project are what the steps usually name.
  if (trigger.kind === "list_completed") return "task";
  return null;
}

/** The namespaces merge fields and conditions can read for a trigger. */
export function triggerNamespaces(trigger: Trigger): string[] {
  const entity = triggerEntity(trigger);
  const out: string[] = entity ? [...namespacesOf(entity)] : [];
  if (trigger.kind === "payment_received") out.unshift("payment");
  if (trigger.kind === "webhook_received" || trigger.kind === "form_submitted") out.push("payload");
  return out;
}

// Steps --------------------------------------------------------------------------

/** Who a step notifies, emails or assigns. */
const zPerson = z.discriminatedUnion("type", [
  z.object({ type: z.literal("user"), id: zUuid }),
  z.object({ type: z.literal("role"), id: zUuid }),
  z.object({ type: z.literal("project_lead") }),
  z.object({ type: z.literal("assignees") }),
  z.object({ type: z.literal("owner") }),
  z.object({ type: z.literal("creator") }),
]);
export type PersonTarget = z.infer<typeof zPerson>;

export const PERSON_TARGET_LABEL: Record<Exclude<PersonTarget["type"], "user" | "role">, string> = {
  project_lead: "The project lead",
  assignees: "The task's assignees",
  owner: "The record's owner",
  creator: "Whoever created the record",
};

const zRule = z.object({ field: z.string().trim().min(3).max(120), op: z.enum(OPERATOR_KEYS as [string, ...string[]]), value: zTemplate(300).optional() });
const zConditions = z.object({ match: z.enum(["all", "any"]), rules: z.array(zRule).max(12) });

export const STEP_KINDS = {
  notify: "Notify people",
  send_email: "Send an email",
  create_task: "Create a task",
  create_tasks: "Create tasks from a template",
  create_lead: "Create a lead",
  create_deal: "Create a deal",
  create_invoice: "Create a draft invoice",
  update_field: "Update a field",
  assign: "Assign",
  wait: "Wait",
  call_webhook: "Call a webhook",
  start_automation: "Start another automation",
} as const;
export type StepKind = keyof typeof STEP_KINDS;

const zProjectChoice = z.object({
  /** "record" uses the project of the record that set the automation off. */
  project: z.union([z.literal("record"), zUuid]),
});

const zStep = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("notify"), to: z.array(zPerson).min(1, "Choose who to notify.").max(10), message: zTemplate(280).min(1, "Write the notification.") }),
  z.object({
    kind: z.literal("send_email"),
    /** "record" is the email address on the record (lead, contact or client). */
    to: z.discriminatedUnion("type", [
      z.object({ type: z.literal("record") }),
      z.object({ type: z.literal("user"), id: zUuid }),
      z.object({ type: z.literal("address"), address: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.")) }),
    ]),
    /** When set, the subject and body come from the email template. */
    templateId: zUuid.nullable().default(null),
    subject: zTemplate(200).default(""),
    body: zTemplate(10_000).default(""),
  }),
  zProjectChoice.extend({
    kind: z.literal("create_task"),
    title: zTemplate(300).min(1, "Give the new task a name."),
    description: zTemplate(5000).default(""),
    dueInDays: z.number().int().min(0).max(730).nullable().default(null),
    priority: z.enum(["urgent", "high", "normal", "low"]).default("normal"),
    assign: z.array(zPerson).max(5).default([]),
  }),
  zProjectChoice.extend({ kind: z.literal("create_tasks"), templateId: zUuid }),
  z.object({
    kind: z.literal("create_lead"),
    name: zTemplate(200).min(1, "Say where the lead's name comes from."),
    email: zTemplate(200).default(""),
    phone: zTemplate(200).default(""),
    company: zTemplate(200).default(""),
    message: zTemplate(5000).default(""),
    source: zTemplate(120).default(""),
  }),
  z.object({ kind: z.literal("create_deal"), title: zTemplate(200).min(1, "Give the new deal a name."), value: zTemplate(40).default(""), owner: zPerson.nullable().default(null) }),
  z.object({ kind: z.literal("create_invoice"), description: zTemplate(300).min(1, "Describe the invoice line."), amount: zTemplate(40).min(1, "Enter the amount.") }),
  z.object({ kind: z.literal("update_field"), field: z.string().trim().min(3).max(120), value: zTemplate(2000) }),
  z.object({ kind: z.literal("assign"), to: z.array(zPerson).min(1, "Choose who to assign.").max(5) }),
  z.object({
    kind: z.literal("wait"),
    mode: z.enum(["duration", "until_date", "until_condition"]),
    amount: z.number().int().min(1).max(10_000).default(1),
    unit: z.enum(["minutes", "hours", "days"]).default("days"),
    /** until_date: the date field to wait for, and how many days either side. */
    field: z.string().trim().max(120).default(""),
    offsetDays: z.number().int().min(-365).max(365).default(0),
    /** until_condition: what must become true, and how long to keep checking. */
    conditions: zConditions.default({ match: "all", rules: [] }),
    timeoutDays: z.number().int().min(1).max(365).default(30),
  }),
  z.object({ kind: z.literal("call_webhook"), endpointId: zUuid }),
  z.object({ kind: z.literal("start_automation"), automationId: zUuid }),
]);
export type Step = z.infer<typeof zStep>;

export const MAX_STEPS = 20;

export const zDefinition = z.object({
  name: z.string().trim().min(1, "Give the automation a name.").max(120, "Keep the name under 120 characters."),
  description: z.string().trim().max(500).default(""),
  module: z.enum(["projects", "sales", "finance", "general"]),
  trigger: zTrigger,
  conditions: zConditions,
  steps: z.array(zStep).min(1, "Add at least one step.").max(MAX_STEPS, `An automation can have up to ${MAX_STEPS} steps.`),
});
export type Definition = z.infer<typeof zDefinition>;

/** Checks that go beyond shape: fields exist, dates are dates, steps make sense for the trigger. */
export function problemsIn(def: Definition): string[] {
  const problems: string[] = [];
  const { trigger } = def;
  const entity = triggerEntity(trigger);
  const namespaces = triggerNamespaces(trigger);

  if (trigger.kind === "field_changed" && !(trigger.field in ENTITIES[trigger.entity].fields) && !trigger.field.startsWith("cf_")) {
    problems.push(`${ENTITIES[trigger.entity].plural} have no field called "${trigger.field}".`);
  }
  if (trigger.kind === "status_changed" && !ENTITIES[trigger.entity].statusField) {
    problems.push(`${ENTITIES[trigger.entity].plural} have no status to watch.`);
  }
  if (trigger.kind === "date_reached" && !dateFieldsOf(trigger.entity).includes(trigger.field)) {
    problems.push("Choose which date to wait for.");
  }
  if (trigger.kind === "schedule" && !parseCron(cronFor(trigger))) {
    problems.push("That schedule is not valid. Use five fields: minute, hour, day of month, month, day of week.");
  }

  const checkRules = (rules: { field: string; op: string; value?: string }[], where: string) => {
    for (const rule of rules) {
      const ns = rule.field.split(".")[0];
      if (!namespaces.includes(ns)) problems.push(`${where}: "${rule.field}" is not available with this trigger.`);
      if (!["is_empty", "is_not_empty"].includes(rule.op) && (rule.value ?? "") === "") problems.push(`${where}: say what "${fieldLabel(rule.field)}" is compared with.`);
    }
  };
  checkRules(def.conditions.rules, "Conditions");

  def.steps.forEach((step, index) => {
    const at = `Step ${index + 1}`;
    // A merge field the trigger cannot fill in comes out empty, so a typo is refused here and not found in an email.
    for (const text of textsOf(step)) {
      for (const name of unknownFields(text, namespaces)) problems.push(`${at}: {{${name}}} is not a field this trigger can fill in. Use "Insert a field" to pick one that is.`);
    }
    const needsRecord = (what: string) => {
      if (!entity) problems.push(`${at}: ${what} needs a record, and this trigger has none.`);
    };
    switch (step.kind) {
      case "notify":
        for (const person of step.to) checkPerson(person, entity, at, problems);
        break;
      case "send_email":
        if (step.to.type === "record" && (!entity || !["lead", "contact", "client", "deal", "invoice"].includes(entity))) {
          problems.push(`${at}: this trigger's record has no email address. Choose a person or type an address.`);
        }
        if (!step.templateId && (!step.subject || !step.body)) problems.push(`${at}: write a subject and a message, or choose an email template.`);
        break;
      case "create_task":
      case "create_tasks":
        if (step.project === "record" && (!entity || !["task", "project", "deal", "invoice", "expense"].includes(entity))) {
          problems.push(`${at}: this trigger's record has no project. Choose the project the tasks go in.`);
        }
        if (step.kind === "create_task") for (const person of step.assign) checkPerson(person, entity, at, problems);
        break;
      case "create_deal":
        if (step.owner) checkPerson(step.owner, entity, at, problems);
        break;
      case "create_invoice":
        if (!entity || !["client", "deal", "project", "invoice"].includes(entity)) problems.push(`${at}: an invoice needs a client, and this trigger's record has none.`);
        break;
      case "update_field": {
        needsRecord("updating a field");
        const info = fieldInfo(step.field);
        const ns = step.field.split(".")[0];
        if (entity && ns !== entity) problems.push(`${at}: only the ${ENTITIES[entity].label.toLowerCase()}'s own fields can be updated.`);
        else if (!info?.settable && !step.field.includes(".cf_")) problems.push(`${at}: "${fieldLabel(step.field)}" cannot be set by an automation.`);
        break;
      }
      case "assign":
        if (!entity || !["task", "deal", "lead", "contact"].includes(entity)) problems.push(`${at}: only tasks, deals, leads and contacts can be assigned.`);
        for (const person of step.to) checkPerson(person, entity, at, problems);
        break;
      case "wait":
        if (step.mode === "until_date") {
          needsRecord("waiting for a date");
          if (fieldInfo(step.field)?.kind !== "date") problems.push(`${at}: choose which date to wait for.`);
        }
        if (step.mode === "until_condition") {
          if (step.conditions.rules.length === 0) problems.push(`${at}: say what to wait for.`);
          checkRules(step.conditions.rules, at);
        }
        break;
      default:
        break;
    }
  });
  return [...new Set(problems)];
}

/** Every text of a step that may hold merge fields. A template chosen by id is checked on its own page. */
function textsOf(step: Step): string[] {
  switch (step.kind) {
    case "notify":
      return [step.message];
    case "send_email":
      return step.templateId ? [] : [step.subject, step.body];
    case "create_task":
      return [step.title, step.description];
    case "create_lead":
      return [step.name, step.email, step.phone, step.company, step.message, step.source];
    case "create_deal":
      return [step.title, step.value];
    case "create_invoice":
      return [step.description, step.amount];
    case "update_field":
      return [step.value];
    default:
      return [];
  }
}

function checkPerson(person: PersonTarget, entity: EntityKey | null, at: string, problems: string[]): void {
  if (person.type === "project_lead" && (!entity || !["task", "project", "deal", "invoice", "expense"].includes(entity))) {
    problems.push(`${at}: "the project lead" only works when the trigger's record can have a project: a task, project, deal, invoice or expense.`);
  }
  if (person.type === "assignees" && entity !== "task") problems.push(`${at}: "the task's assignees" only works when the trigger is about a task.`);
  if (person.type === "owner" && (!entity || !["deal", "lead", "contact"].includes(entity))) {
    problems.push(`${at}: "the record's owner" only works for deals, leads and contacts.`);
  }
  if (person.type === "creator" && !entity) problems.push(`${at}: "whoever created the record" needs a record.`);
}

/** "a task", "an invoice". */
function aRecord(entity: EntityKey): string {
  const word = ENTITIES[entity].label.toLowerCase();
  return `${/^[aeiou]/.test(word) ? "an" : "a"} ${word}`;
}

// Matching -------------------------------------------------------------------------

export type EventLike = { type: string; entityId: string; payload: { changes?: Record<string, [unknown, unknown]> } };

const sameText = (a: unknown, b: string): boolean => String(a ?? "").trim().toLowerCase() === b.trim().toLowerCase();

/** Whether an event sets a trigger off. Date and schedule triggers are driven by the clock, never by events. */
export function matches(trigger: Trigger, event: EventLike): boolean {
  const type = event.type as EventType;
  switch (trigger.kind) {
    case "record_created":
      return type === `${trigger.entity}.created`;
    case "record_updated":
      return type === `${trigger.entity}.updated`;
    case "field_changed":
    case "status_changed": {
      if (type !== `${trigger.entity}.updated`) return false;
      const field = trigger.kind === "status_changed" ? ENTITIES[trigger.entity].statusField : trigger.field;
      const change = event.payload.changes?.[field];
      if (!change) return false;
      return trigger.to === "" || sameText(change[1], trigger.to);
    }
    case "form_submitted":
      return type === "form.submitted";
    case "payment_received":
      return type === "payment.received";
    case "list_completed":
      return type === "list.completed";
    case "webhook_received":
      return type === "webhook.received" && event.entityId === trigger.sourceId;
    default:
      return false;
  }
}

// Words ----------------------------------------------------------------------------

/** "task.due_date" as "Task: Due date". Custom fields and payload paths are shown as typed. */
export function fieldLabel(path: string): string {
  const info = fieldInfo(path);
  const [ns, ...rest] = path.split(".");
  if (!info) return ns === "payload" ? `the incoming "${rest.join(".")}"` : path;
  const owner = ns === "payment" ? "Payment" : ENTITIES[ns as EntityKey].label;
  return `${owner}: ${info.label}`;
}

const offsetWords = (days: number): string => (days === 0 ? "on" : days < 0 ? `${-days} day${days === -1 ? "" : "s"} before` : `${days} day${days === 1 ? "" : "s"} after`);

export function describeTrigger(trigger: Trigger, names: { source?: (id: string) => string } = {}): string {
  switch (trigger.kind) {
    case "record_created":
      return `When ${aRecord(trigger.entity)} is created`;
    case "record_updated":
      return `When ${aRecord(trigger.entity)} is changed`;
    case "field_changed": {
      const label = ENTITIES[trigger.entity].fields[trigger.field]?.label ?? trigger.field;
      return `When ${aRecord(trigger.entity)}'s ${label.toLowerCase()} changes${trigger.to ? ` to "${trigger.to}"` : ""}`;
    }
    case "status_changed": {
      const label = ENTITIES[trigger.entity].fields[ENTITIES[trigger.entity].statusField]?.label ?? "status";
      return `When ${aRecord(trigger.entity)}'s ${label.toLowerCase()} changes${trigger.to ? ` to "${trigger.to}"` : ""}`;
    }
    case "date_reached": {
      const label = ENTITIES[trigger.entity].fields[trigger.field]?.label ?? trigger.field;
      return `${offsetWords(trigger.offsetDays).replace(/^./, (c) => c.toUpperCase())} ${aRecord(trigger.entity)}'s ${label.toLowerCase()}, at ${trigger.at}`;
    }
    case "form_submitted":
      return "When the enquiry form is submitted";
    case "payment_received":
      return "When a payment is received";
    case "list_completed":
      return "When every task in a list is done";
    case "webhook_received":
      return `When the incoming webhook "${names.source?.(trigger.sourceId) ?? "(removed)"}" receives data`;
    case "schedule":
      return `${describeSchedule(trigger).replace(/^./, (c) => c.toUpperCase())}`;
  }
}

export function describeConditions(conditions: Conditions): string {
  if (conditions.rules.length === 0) return "";
  return conditions.rules.map((rule) => describeRule(rule, fieldLabel)).join(conditions.match === "any" ? " or " : " and ");
}

/** Which module a definition belongs to when the builder does not say: the module of its record. */
export function moduleOf(trigger: Trigger): ModuleName {
  const entity = triggerEntity(trigger);
  return entity ? ENTITIES[entity].module : "general";
}
