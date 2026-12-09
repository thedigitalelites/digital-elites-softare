import { describe, expect, it } from "vitest";
import { eventsForAudit, fieldInfo, namespacesOf } from "./catalog";
import { describeConditions, describeTrigger, fieldLabel, matches, moduleOf, problemsIn, triggerEntity, triggerNamespaces, zDefinition, type Definition } from "./definition";
import { LIBRARY, LIBRARY_TASK_LISTS } from "./library";

const ID = "3f0e5a52-6c0b-4c53-9f0e-2b8a9d6f1c11";
const ID2 = "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d";

const overdue: Definition = {
  name: "Task overdue: notify the lead",
  description: "",
  module: "projects",
  trigger: { kind: "date_reached", entity: "task", field: "due_date", offsetDays: 1, at: "09:00" },
  conditions: { match: "all", rules: [{ field: "task.done", op: "equals", value: "no" }] },
  steps: [{ kind: "notify", to: [{ type: "project_lead" }], message: "{{task.ref}} is overdue." }],
};

const parse = (input: unknown) => zDefinition.safeParse(input);

describe("what an automation must look like", () => {
  it("accepts task overdue, notify the lead", () => {
    const parsed = parse(overdue);
    expect(parsed.success).toBe(true);
    expect(parsed.success && problemsIn(parsed.data)).toEqual([]);
  });

  it("needs a name and at least one step", () => {
    expect(parse({ ...overdue, name: " " }).success).toBe(false);
    expect(parse({ ...overdue, steps: [] }).success).toBe(false);
  });

  it("refuses unknown triggers, steps, comparisons and extra-long lists", () => {
    expect(parse({ ...overdue, trigger: { kind: "full_moon" } }).success).toBe(false);
    expect(parse({ ...overdue, steps: [{ kind: "run_script", code: "rm -rf /" }] }).success).toBe(false);
    expect(parse({ ...overdue, conditions: { match: "all", rules: [{ field: "task.title", op: "regex", value: ".*" }] } }).success).toBe(false);
    expect(parse({ ...overdue, steps: Array.from({ length: 21 }, () => overdue.steps[0]) }).success).toBe(false);
  });

  it("refuses ids that are not ids and addresses that are not addresses", () => {
    expect(parse({ ...overdue, steps: [{ kind: "notify", to: [{ type: "user", id: "1 or 1=1" }], message: "x" }] }).success).toBe(false);
    expect(parse({ ...overdue, steps: [{ kind: "send_email", to: { type: "address", address: "not-an-email" }, subject: "s", body: "b" }] }).success).toBe(false);
    expect(parse({ ...overdue, trigger: { kind: "date_reached", entity: "task", field: "due_date", offsetDays: 1, at: "25:00" } }).success).toBe(false);
  });

  it("fills in what a step leaves out", () => {
    const parsed = parse({ ...overdue, steps: [{ kind: "create_task", project: "record", title: "Follow up" }] });
    expect(parsed.success && parsed.data.steps[0]).toMatchObject({ priority: "normal", dueInDays: null, assign: [], description: "" });
  });
});

describe("checks that depend on the trigger", () => {
  const withSteps = (trigger: Definition["trigger"], steps: unknown[], conditions = { match: "all", rules: [] as { field: string; op: string; value?: string }[] }) => {
    const parsed = parse({ ...overdue, trigger, conditions, steps });
    if (!parsed.success) throw new Error(parsed.error.issues[0].message);
    return problemsIn(parsed.data);
  };

  it("needs a real date for a date trigger", () => {
    expect(withSteps({ kind: "date_reached", entity: "task", field: "title", offsetDays: 0, at: "09:00" }, overdue.steps)).toContain("Choose which date to wait for.");
  });

  it("checks a schedule's cron expression", () => {
    const schedule = { kind: "schedule" as const, every: "cron" as const, time: "09:00", weekday: 1, day: 1, cron: "every monday" };
    expect(withSteps(schedule, [{ kind: "notify", to: [{ type: "user", id: ID }], message: "Weekly check" }])[0]).toMatch(/schedule is not valid/);
    expect(withSteps({ ...schedule, cron: "0 9 * * 1" }, [{ kind: "notify", to: [{ type: "user", id: ID }], message: "Weekly check" }])).toEqual([]);
  });

  it("refuses a merge field the trigger cannot fill in", () => {
    const lead = { kind: "record_created" as const, entity: "lead" as const };
    const user = [{ type: "user", id: ID }];
    expect(withSteps(lead, [{ kind: "notify", to: user, message: "New lead {{lead.name}} on {{today}} at {{workspace.name}}" }])).toEqual([]);
    expect(withSteps(lead, [{ kind: "notify", to: user, message: "New lead {{lead.nickname}}" }])[0]).toMatch(/Step 1: \{\{lead\.nickname\}\} is not a field/);
    expect(withSteps(lead, [{ kind: "notify", to: user, message: "ok" }, { kind: "create_task", project: ID, title: "Call {{task.title}}" }])[0]).toMatch(/Step 2: \{\{task\.title\}\}/);
    // An email that uses a template is checked on the template's page, not here.
    expect(withSteps(lead, [{ kind: "send_email", to: { type: "record" }, templateId: ID, subject: "{{nope.x}}", body: "" }])).toEqual([]);
    // What an incoming webhook sends cannot be known ahead of time.
    expect(withSteps({ kind: "webhook_received", sourceId: ID }, [{ kind: "create_lead", name: "{{payload.name}}", email: "{{payload.contact.email}}" }])).toEqual([]);
    expect(withSteps({ kind: "schedule", every: "day", time: "09:00", weekday: 1, day: 1, cron: "" }, [{ kind: "notify", to: user, message: "{{task.title}}" }])[0]).toMatch(/task\.title/);
  });

  it("will not point at people the record does not have", () => {
    const lead = { kind: "record_created" as const, entity: "lead" as const };
    expect(withSteps(lead, [{ kind: "notify", to: [{ type: "project_lead" }], message: "x" }])[0]).toMatch(/project lead/);
    expect(withSteps(lead, [{ kind: "notify", to: [{ type: "assignees" }], message: "x" }])[0]).toMatch(/assignees/);
    expect(withSteps(lead, [{ kind: "notify", to: [{ type: "owner" }], message: "x" }])).toEqual([]);
    expect(withSteps({ kind: "schedule", every: "day", time: "09:00", weekday: 1, day: 1, cron: "" }, [{ kind: "notify", to: [{ type: "creator" }], message: "x" }])[0]).toMatch(/needs a record/);
  });

  it("will not use conditions on records the trigger does not carry", () => {
    const problems = withSteps({ kind: "record_created", entity: "lead" }, overdue.steps.map(() => ({ kind: "notify", to: [{ type: "owner" }], message: "x" })), { match: "all", rules: [{ field: "task.priority", op: "equals", value: "high" }] });
    expect(problems[0]).toMatch(/not available with this trigger/);
  });

  it("needs a value to compare with, except for empty checks", () => {
    const trigger = { kind: "record_created" as const, entity: "task" as const };
    expect(withSteps(trigger, overdue.steps, { match: "all", rules: [{ field: "task.priority", op: "equals", value: "" }] })[0]).toMatch(/compared with/);
    expect(withSteps(trigger, overdue.steps, { match: "all", rules: [{ field: "task.due_date", op: "is_empty" }] })).toEqual([]);
  });

  it("only updates fields an automation may set, on the trigger's own record", () => {
    const trigger = { kind: "record_updated" as const, entity: "task" as const };
    expect(withSteps(trigger, [{ kind: "update_field", field: "task.priority", value: "urgent" }])).toEqual([]);
    expect(withSteps(trigger, [{ kind: "update_field", field: "task.ref", value: "X-1" }])[0]).toMatch(/cannot be set/);
    expect(withSteps(trigger, [{ kind: "update_field", field: "project.name", value: "x" }])[0]).toMatch(/own fields/);
    expect(withSteps({ kind: "record_updated", entity: "invoice" }, [{ kind: "update_field", field: "invoice.total", value: "0" }])[0]).toMatch(/cannot be set/);
  });

  it("needs somewhere to put tasks and someone to invoice", () => {
    const hook = { kind: "webhook_received" as const, sourceId: ID };
    expect(withSteps(hook, [{ kind: "create_task", project: "record", title: "x" }])[0]).toMatch(/no project/);
    expect(withSteps(hook, [{ kind: "create_task", project: ID2, title: "x" }])).toEqual([]);
    expect(withSteps(hook, [{ kind: "create_invoice", description: "x", amount: "100" }])[0]).toMatch(/needs a client/);
    expect(withSteps(hook, [{ kind: "create_lead", name: "{{payload.name}}", email: "{{payload.email}}" }])).toEqual([]);
  });

  it("needs an email address to send to", () => {
    const task = { kind: "record_created" as const, entity: "task" as const };
    expect(withSteps(task, [{ kind: "send_email", to: { type: "record" }, subject: "s", body: "b" }])[0]).toMatch(/no email address/);
    expect(withSteps({ kind: "record_created", entity: "lead" }, [{ kind: "send_email", to: { type: "record" }, subject: "s", body: "b" }])).toEqual([]);
    expect(withSteps({ kind: "record_created", entity: "lead" }, [{ kind: "send_email", to: { type: "record" }, subject: "", body: "" }])[0]).toMatch(/subject and a message/);
  });

  it("checks waits", () => {
    const task = { kind: "record_created" as const, entity: "task" as const };
    expect(withSteps(task, [{ kind: "wait", mode: "until_date", field: "task.due_date", offsetDays: -1 }])).toEqual([]);
    expect(withSteps(task, [{ kind: "wait", mode: "until_date", field: "task.title" }])[0]).toMatch(/which date/);
    expect(withSteps(task, [{ kind: "wait", mode: "until_condition" }])[0]).toMatch(/what to wait for/);
  });
});

describe("which events set off which triggers", () => {
  const event = (type: string, changes?: Record<string, [unknown, unknown]>, entityId = ID) => ({ type, entityId, payload: { changes } });

  it("matches created and changed records of the right kind only", () => {
    expect(matches({ kind: "record_created", entity: "lead" }, event("lead.created"))).toBe(true);
    expect(matches({ kind: "record_created", entity: "lead" }, event("deal.created"))).toBe(false);
    expect(matches({ kind: "record_updated", entity: "task" }, event("task.updated"))).toBe(true);
    expect(matches({ kind: "record_updated", entity: "task" }, event("task.created"))).toBe(false);
  });

  it("matches a field change, to any value or to a named one", () => {
    const trigger = { kind: "field_changed" as const, entity: "task" as const, field: "priority", to: "" };
    expect(matches(trigger, event("task.updated", { priority: ["normal", "urgent"] }))).toBe(true);
    expect(matches(trigger, event("task.updated", { due_date: [null, "2026-12-10"] }))).toBe(false);
    expect(matches({ ...trigger, to: "Urgent" }, event("task.updated", { priority: ["normal", "urgent"] }))).toBe(true);
    expect(matches({ ...trigger, to: "high" }, event("task.updated", { priority: ["normal", "urgent"] }))).toBe(false);
  });

  it("watches the right status field for each kind of record", () => {
    expect(matches({ kind: "status_changed", entity: "task", to: "In review" }, event("task.updated", { status: ["In progress", "In review"] }))).toBe(true);
    expect(matches({ kind: "status_changed", entity: "deal", to: "" }, event("deal.updated", { stage: ["Lead", "Proposal"] }))).toBe(true);
    expect(matches({ kind: "status_changed", entity: "deal", to: "" }, event("deal.updated", { status: ["open", "won"] }))).toBe(false);
  });

  it("matches forms, payments and the right incoming webhook", () => {
    expect(matches({ kind: "form_submitted" }, event("form.submitted"))).toBe(true);
    expect(matches({ kind: "payment_received" }, event("payment.received"))).toBe(true);
    expect(matches({ kind: "list_completed" }, event("list.completed"))).toBe(true);
    expect(matches({ kind: "list_completed" }, event("task.updated"))).toBe(false);
    expect(matches({ kind: "webhook_received", sourceId: ID }, event("webhook.received", undefined, ID))).toBe(true);
    expect(matches({ kind: "webhook_received", sourceId: ID }, event("webhook.received", undefined, ID2))).toBe(false);
  });

  it("never fires clock triggers from an event", () => {
    expect(matches(overdue.trigger, event("task.updated", { due_date: [null, "2026-12-01"] }))).toBe(false);
    expect(matches({ kind: "schedule", every: "day", time: "09:00", weekday: 1, day: 1, cron: "" }, event("task.created"))).toBe(false);
  });
});

describe("what a trigger hands to the steps", () => {
  it("names the record and the namespaces", () => {
    expect(triggerEntity(overdue.trigger)).toBe("task");
    expect(triggerNamespaces(overdue.trigger)).toEqual(["task", "project", "client"]);
    expect(triggerEntity({ kind: "payment_received" })).toBe("invoice");
    expect(triggerEntity({ kind: "list_completed" })).toBe("task");
    expect(triggerNamespaces({ kind: "payment_received" })).toEqual(["payment", "invoice", "client", "project"]);
    expect(triggerNamespaces({ kind: "webhook_received", sourceId: ID })).toEqual(["payload"]);
    expect(triggerNamespaces({ kind: "form_submitted" })).toEqual(["lead", "payload"]);
    expect(namespacesOf("deal")).toEqual(["deal", "client", "contact", "project"]);
  });

  it("puts automations in the module of their record", () => {
    expect(moduleOf(overdue.trigger)).toBe("projects");
    expect(moduleOf({ kind: "record_created", entity: "lead" })).toBe("sales");
    expect(moduleOf({ kind: "payment_received" })).toBe("finance");
    expect(moduleOf({ kind: "webhook_received", sourceId: ID })).toBe("general");
  });
});

describe("automations in words", () => {
  it("describes triggers", () => {
    expect(describeTrigger(overdue.trigger)).toBe("1 day after a task's due date, at 09:00");
    expect(describeTrigger({ kind: "date_reached", entity: "invoice", field: "due_date", offsetDays: -3, at: "08:00" })).toBe("3 days before an invoice's due date, at 08:00");
    expect(describeTrigger({ kind: "date_reached", entity: "task", field: "start_date", offsetDays: 0, at: "08:00" })).toBe("On a task's start date, at 08:00");
    expect(describeTrigger({ kind: "status_changed", entity: "task", to: "In review" })).toBe('When a task\'s status changes to "In review"');
    expect(describeTrigger({ kind: "webhook_received", sourceId: ID }, { source: () => "Website form" })).toBe('When the incoming webhook "Website form" receives data');
    expect(describeTrigger({ kind: "schedule", every: "week", time: "09:00", weekday: 1, day: 1, cron: "" })).toBe("Every Monday at 09:00");
  });

  it("describes conditions and fields", () => {
    expect(describeConditions(overdue.conditions)).toBe('Task: Done is "no"');
    expect(describeConditions({ match: "any", rules: [{ field: "deal.value", op: "greater_than", value: "1000" }, { field: "deal.owner", op: "is_empty" }] })).toBe('Deal: Value is greater than / after "1000" or Deal: Owner is empty');
    expect(fieldLabel("payload.email")).toBe('the incoming "email"');
    expect(fieldLabel("payment.amount")).toBe("Payment: Amount");
  });
});

describe("events from the audit log", () => {
  it("turns the changes automations care about into events", () => {
    expect(eventsForAudit("task.create", ID)).toEqual(["task.created"]);
    expect(eventsForAudit("deal.won", ID)).toEqual(["deal.updated", "deal.won"]);
    expect(eventsForAudit("lead.enquiry", ID)).toEqual(["lead.created", "form.submitted"]);
    expect(eventsForAudit("payment.record", ID)).toEqual(["payment.received"]);
  });

  it("never makes events of pay, people, sign-ins, roles or settings", () => {
    for (const action of ["compensation.add", "compensation.delete", "employee.update", "leave.request", "session.login", "role.permissions", "workspace.update", "user.invite", "api_token.create", "backup.request"]) {
      expect(eventsForAudit(action, ID), action).toEqual([]);
    }
  });

  it("makes no event when the entry is not about one record", () => {
    expect(eventsForAudit("lead.create", "import")).toEqual([]);
    expect(eventsForAudit("task.create", "")).toEqual([]);
  });

  it("marks money fields with the area that guards them", () => {
    expect(fieldInfo("deal.value")).toMatchObject({ kind: "money", money: "deals" });
    expect(fieldInfo("invoice.total")).toMatchObject({ kind: "money", money: "invoices" });
    expect(fieldInfo("project.contract_value")).toMatchObject({ kind: "money", money: "clients" });
    expect(fieldInfo("payment.amount")).toMatchObject({ kind: "money", money: "invoices" });
    expect(fieldInfo("task.title")?.kind).toBe("text");
    expect(fieldInfo("task.cf_abc")).toBeNull();
    expect(fieldInfo("nonsense")).toBeNull();
  });
});

describe("the ready-made automations", () => {
  const ids = { roles: { sales_lead: ID }, taskLists: { client_onboarding: ID2 } };

  it("are all valid, with nothing for the checker to complain about", () => {
    for (const entry of LIBRARY) {
      const built = entry.build(ids);
      expect(built, entry.key).not.toBeNull();
      const parsed = parse({ name: entry.name, description: entry.description, module: entry.module, ...built });
      expect(parsed.success, `${entry.key}: ${parsed.success ? "" : parsed.error.issues[0].message}`).toBe(true);
      expect(parsed.success && problemsIn(parsed.data), entry.key).toEqual([]);
    }
  });

  it("have unique keys and include the overdue reminder", () => {
    const keys = LIBRARY.map((entry) => entry.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toContain("task_overdue");
    expect(LIBRARY_TASK_LISTS[0].data.items?.length).toBeGreaterThan(2);
  });

  it("are left out when what they point at does not exist", () => {
    expect(LIBRARY.find((entry) => entry.key === "new_lead")?.build({ roles: {}, taskLists: {} })).toBeNull();
    expect(LIBRARY.find((entry) => entry.key === "client_onboarding")?.build({ roles: {}, taskLists: {} })).toBeNull();
  });
});
