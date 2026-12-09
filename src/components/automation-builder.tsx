"use client";

import { ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { saveAutomationAction } from "@/actions/automations";
import { ENTITIES, ENTITY_KEYS, MODULE_LABEL, PAYMENT_FIELDS, dateFieldsOf, fieldInfo, type EntityKey, type ModuleName } from "@/lib/automation/catalog";
import { OPERATORS, OPERATOR_KEYS, type Conditions, type Rule } from "@/lib/automation/conditions";
import {
  MAX_STEPS,
  PERSON_TARGET_LABEL,
  STEP_KINDS,
  TRIGGER_KINDS,
  describeConditions,
  describeTrigger,
  moduleOf,
  triggerEntity,
  triggerNamespaces,
  type PersonTarget,
  type Step,
  type StepKind,
  type Trigger,
  type TriggerKind,
} from "@/lib/automation/definition";
import type { BuilderOptions } from "@/lib/automation-data";
import { FormMessage, useServerAction } from "./forms";

type FieldOption = { value: string; label: string };
type FieldGroup = { label: string; fields: FieldOption[] };

export type BuilderInitial = {
  id: string | null;
  name: string;
  description: string;
  module: ModuleName;
  trigger: Trigger;
  conditions: Conditions;
  steps: Step[];
};

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Fields a rule or a merge field can read for a trigger, grouped by the record they belong to. */
function fieldGroups(trigger: Trigger, options: BuilderOptions): FieldGroup[] {
  return triggerNamespaces(trigger)
    .filter((ns) => ns !== "payload")
    .map((ns) => {
      if (ns === "payment") {
        return { label: "Payment", fields: Object.entries(PAYMENT_FIELDS).map(([key, info]) => ({ value: `payment.${key}`, label: info.label })) };
      }
      const entity = ns as EntityKey;
      return {
        label: ENTITIES[entity].label,
        fields: [
          ...Object.entries(ENTITIES[entity].fields).map(([key, info]) => ({ value: `${ns}.${key}`, label: info.label })),
          ...options.customFields.filter((f) => f.entity === ns && f.type !== "money").map((f) => ({ value: `${ns}.cf_${f.id}`, label: f.label })),
        ],
      };
    });
}

function blankTrigger(kind: TriggerKind, options: BuilderOptions): Trigger {
  switch (kind) {
    case "record_created":
    case "record_updated":
      return { kind, entity: "task" };
    case "field_changed":
      return { kind, entity: "task", field: "priority", to: "" };
    case "status_changed":
      return { kind, entity: "task", to: "" };
    case "date_reached":
      return { kind, entity: "task", field: "due_date", offsetDays: 1, at: "09:00" };
    case "webhook_received":
      return { kind, sourceId: options.sources[0]?.id ?? "" };
    case "schedule":
      return { kind, every: "week", time: "09:00", weekday: 1, day: 1, cron: "0 9 * * 1" };
    default:
      return { kind } as Trigger;
  }
}

function blankStep(kind: StepKind, trigger: Trigger, options: BuilderOptions): Step {
  const entity = triggerEntity(trigger);
  const fromPayload = trigger.kind === "webhook_received";
  switch (kind) {
    case "notify":
      return { kind, to: [], message: "" };
    case "send_email":
      return { kind, to: entity && ["lead", "contact", "client", "deal", "invoice"].includes(entity) ? { type: "record" } : { type: "address", address: "" }, templateId: null, subject: "", body: "" };
    case "create_task":
      return { kind, project: entity && ["task", "project", "deal", "invoice", "expense"].includes(entity) ? "record" : (options.projects[0]?.id ?? ""), title: "", description: "", dueInDays: null, priority: "normal", assign: [] };
    case "create_tasks":
      return { kind, project: entity && ["task", "project", "deal", "invoice", "expense"].includes(entity) ? "record" : (options.projects[0]?.id ?? ""), templateId: options.taskTemplates[0]?.id ?? "" };
    case "create_lead":
      return fromPayload
        ? { kind, name: "{{payload.name}}", email: "{{payload.email}}", phone: "{{payload.phone}}", company: "{{payload.company}}", message: "{{payload.message}}", source: "Website form" }
        : { kind, name: "", email: "", phone: "", company: "", message: "", source: "" };
    case "create_deal":
      return { kind, title: "", value: "", owner: null };
    case "create_invoice":
      return { kind, description: "", amount: "" };
    case "update_field":
      return { kind, field: entity ? `${entity}.${Object.entries(ENTITIES[entity].fields).find(([, info]) => info.settable)?.[0] ?? ""}` : "", value: "" };
    case "assign":
      return { kind, to: [] };
    case "wait":
      return { kind, mode: "duration", amount: 1, unit: "days", field: "", offsetDays: 0, conditions: { match: "all", rules: [] }, timeoutDays: 30 };
    case "call_webhook":
      return { kind, endpointId: options.endpoints[0]?.id ?? "" };
    case "start_automation":
      return { kind, automationId: options.automations[0]?.id ?? "" };
  }
}

// Small controls -------------------------------------------------------------------

function Labelled({ label, hint, className, children }: { label: string; hint?: string; className?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className={className}>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      {children(id)}
      {hint ? <p className="hint mt-1">{hint}</p> : null}
    </div>
  );
}

/** A text box with a menu that drops a merge field such as {{client.name}} at the end of what is typed. */
function MergeText({
  label,
  value,
  onChange,
  groups,
  payload,
  rows,
  hint,
  maxLength = 300,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  groups: FieldGroup[];
  payload: boolean;
  rows?: number;
  hint?: string;
  maxLength?: number;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <label className="label mb-0" htmlFor={id}>
          {label}
        </label>
        <select
          aria-label={`Insert a field into ${label}`}
          className="select h-7 w-auto max-w-[14rem] py-0 text-[0.86rem]"
          value=""
          onChange={(e) => {
            if (e.target.value) onChange(`${value}{{${e.target.value}}}`);
          }}
        >
          <option value="">Insert a field…</option>
          {groups.map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.fields.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </optgroup>
          ))}
          <optgroup label="Other">
            <option value="today">Today&apos;s date</option>
            <option value="workspace.name">Company name</option>
            {payload ? <option value="payload.name">Incoming data (change &quot;name&quot; to the key sent)</option> : null}
          </optgroup>
        </select>
      </div>
      {rows ? (
        <textarea id={id} className="textarea mt-1.5" rows={rows} maxLength={maxLength} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input id={id} className="input mt-1.5" maxLength={maxLength} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
      {hint ? <p className="hint mt-1">{hint}</p> : null}
    </div>
  );
}

function personLabel(target: PersonTarget, options: BuilderOptions): string {
  if (target.type === "user") return options.people.find((p) => p.id === target.id)?.name ?? "Someone who has left";
  if (target.type === "role") return `Everyone with the role ${options.roles.find((r) => r.id === target.id)?.name ?? "(removed)"}`;
  return PERSON_TARGET_LABEL[target.type];
}

const sameTarget = (a: PersonTarget, b: PersonTarget) => a.type === b.type && ("id" in a ? a.id : "") === ("id" in b ? b.id : "");

/** Chooses people by who they are to the record ("the project lead"), by role, or by name. */
function PeoplePicker({
  label,
  value,
  onChange,
  entity,
  options,
  max = 10,
  rolesAllowed = true,
}: {
  label: string;
  value: PersonTarget[];
  onChange: (value: PersonTarget[]) => void;
  entity: EntityKey | null;
  options: BuilderOptions;
  max?: number;
  rolesAllowed?: boolean;
}) {
  const id = useId();
  const fromRecord: PersonTarget[] = [
    ...(entity === "task" || entity === "project" || entity === "deal" || entity === "invoice" || entity === "expense" ? [{ type: "project_lead" } as const] : []),
    ...(entity === "task" ? [{ type: "assignees" } as const] : []),
    ...(entity === "deal" || entity === "lead" || entity === "contact" ? [{ type: "owner" } as const] : []),
    ...(entity ? [{ type: "creator" } as const] : []),
  ];
  const add = (raw: string) => {
    if (!raw) return;
    const [type, targetId] = raw.split(":");
    const target = (targetId ? { type, id: targetId } : { type }) as PersonTarget;
    if (!value.some((v) => sameTarget(v, target))) onChange([...value, target].slice(0, max));
  };
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      {value.length > 0 ? (
        <ul className="mb-2 flex flex-wrap gap-1.5" aria-label={`${label}: chosen`}>
          {value.map((target, i) => (
            <li key={`${target.type}-${"id" in target ? target.id : i}`} className="chip h-7 pr-1">
              {personLabel(target, options)}
              <button
                type="button"
                className="rounded-full p-0.5 text-muted hover:bg-line hover:text-ink"
                aria-label={`Remove ${personLabel(target, options)}`}
                onClick={() => onChange(value.filter((_, at) => at !== i))}
              >
                <X size={13} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {value.length < max ? (
        <select id={id} className="select" value="" onChange={(e) => add(e.target.value)}>
          <option value="">{value.length === 0 ? "Choose who…" : "Add someone else…"}</option>
          {fromRecord.length > 0 ? (
            <optgroup label="From the record">
              {fromRecord.map((t) => (
                <option key={t.type} value={t.type}>
                  {personLabel(t, options)}
                </option>
              ))}
            </optgroup>
          ) : null}
          {rolesAllowed ? (
            <optgroup label="By role">
              {options.roles.map((r) => (
                <option key={r.id} value={`role:${r.id}`}>
                  Everyone with the role {r.name}
                </option>
              ))}
            </optgroup>
          ) : null}
          <optgroup label="By name">
            {options.people.map((p) => (
              <option key={p.id} value={`user:${p.id}`}>
                {p.name}
              </option>
            ))}
          </optgroup>
        </select>
      ) : null}
    </div>
  );
}

function FieldSelect({ id, value, onChange, groups, payload, ariaLabel }: { id?: string; value: string; onChange: (value: string) => void; groups: FieldGroup[]; payload: boolean; ariaLabel?: string }) {
  const isPayload = value.startsWith("payload.");
  const known = groups.some((g) => g.fields.some((f) => f.value === value));
  return (
    <span className="flex min-w-0 flex-1 flex-wrap gap-2">
      <select id={id} aria-label={ariaLabel} className="select min-w-[11rem] flex-1" value={isPayload ? "payload." : known ? value : ""} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose a field…</option>
        {groups.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.fields.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </optgroup>
        ))}
        {payload ? <option value="payload.">Incoming data…</option> : null}
      </select>
      {isPayload ? (
        <input
          aria-label="Name of the incoming field"
          className="input w-40"
          placeholder="e.g. email"
          maxLength={80}
          value={value.slice("payload.".length)}
          onChange={(e) => onChange(`payload.${e.target.value.replace(/[^\w.-]/g, "")}`)}
        />
      ) : null}
    </span>
  );
}

/** The value side of a comparison: a menu when the field has fixed choices, otherwise a text box with suggestions. */
function ValueInput({ field, value, onChange, options, ariaLabel }: { field: string; value: string; onChange: (value: string) => void; options: BuilderOptions; ariaLabel: string }) {
  const listId = useId();
  const info = fieldInfo(field);
  if (info?.options) {
    return (
      <select aria-label={ariaLabel} className="select w-44" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose…</option>
        {info.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }
  const suggestions = field === "task.status" ? options.statusNames : field === "deal.stage" ? options.stageNames : info?.kind === "date" ? ["{{today}}", "{{today+7}}", "{{today-7}}"] : [];
  return (
    <>
      <input
        aria-label={ariaLabel}
        className="input w-44"
        maxLength={300}
        value={value}
        list={suggestions.length > 0 ? listId : undefined}
        placeholder={info?.kind === "date" ? "2027-01-31 or {{today}}" : info?.kind === "money" ? "e.g. 1000" : ""}
        onChange={(e) => onChange(e.target.value)}
      />
      {suggestions.length > 0 ? (
        <datalist id={listId}>
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      ) : null}
    </>
  );
}

function RulesEditor({ value, onChange, groups, payload, options, emptyText }: { value: Conditions; onChange: (value: Conditions) => void; groups: FieldGroup[]; payload: boolean; options: BuilderOptions; emptyText: string }) {
  const setRule = (index: number, patch: Partial<Rule>) => onChange({ ...value, rules: value.rules.map((rule, i) => (i === index ? { ...rule, ...patch } : rule)) });
  return (
    <div className="space-y-3">
      {value.rules.length === 0 ? <p className="text-muted">{emptyText}</p> : null}
      {value.rules.length > 1 ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-ink">Run when</span>
          <select aria-label="How the conditions combine" className="select w-auto" value={value.match} onChange={(e) => onChange({ ...value, match: e.target.value === "any" ? "any" : "all" })}>
            <option value="all">all of these are true</option>
            <option value="any">any of these is true</option>
          </select>
        </div>
      ) : null}
      <ul className="space-y-2">
        {value.rules.map((rule, index) => (
          <li key={index} className="flex flex-wrap items-center gap-2" data-rule>
            <FieldSelect value={rule.field} onChange={(field) => setRule(index, { field, value: "" })} groups={groups} payload={payload} ariaLabel={`Condition ${index + 1}: field`} />
            <select aria-label={`Condition ${index + 1}: comparison`} className="select w-48" value={rule.op} onChange={(e) => setRule(index, { op: e.target.value })}>
              {OPERATOR_KEYS.map((op) => (
                <option key={op} value={op}>
                  {OPERATORS[op].label}
                </option>
              ))}
            </select>
            {OPERATORS[rule.op as keyof typeof OPERATORS]?.needsValue ? (
              <ValueInput field={rule.field} value={rule.value ?? ""} onChange={(v) => setRule(index, { value: v })} options={options} ariaLabel={`Condition ${index + 1}: value`} />
            ) : null}
            <button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove condition ${index + 1}`} onClick={() => onChange({ ...value, rules: value.rules.filter((_, i) => i !== index) })}>
              <Trash2 size={15} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {value.rules.length < 12 ? (
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => onChange({ ...value, rules: [...value.rules, { field: groups[0]?.fields[0]?.value ?? (payload ? "payload." : ""), op: "equals", value: "" }] })}>
          <Plus size={15} aria-hidden /> Add a condition
        </button>
      ) : null}
    </div>
  );
}

// Trigger ---------------------------------------------------------------------------

function EntitySelect({ id, value, onChange, only }: { id: string; value: EntityKey; onChange: (value: EntityKey) => void; only?: (entity: EntityKey) => boolean }) {
  return (
    <select id={id} className="select" value={value} onChange={(e) => onChange(e.target.value as EntityKey)}>
      {ENTITY_KEYS.filter((e) => !only || only(e)).map((e) => (
        <option key={e} value={e}>
          {ENTITIES[e].label}
        </option>
      ))}
    </select>
  );
}

function TriggerEditor({ trigger, onChange, options }: { trigger: Trigger; onChange: (trigger: Trigger) => void; options: BuilderOptions }) {
  const kindId = useId();
  return (
    <div className="space-y-4">
      <div>
        <label className="label" htmlFor={kindId}>
          This automation starts when
        </label>
        <select id={kindId} className="select" value={trigger.kind} onChange={(e) => onChange(blankTrigger(e.target.value as TriggerKind, options))}>
          {(Object.keys(TRIGGER_KINDS) as TriggerKind[]).map((kind) => (
            <option key={kind} value={kind}>
              {TRIGGER_KINDS[kind]}
            </option>
          ))}
        </select>
      </div>

      {trigger.kind === "record_created" || trigger.kind === "record_updated" ? (
        <Labelled label="Kind of record" className="max-w-xs">
          {(id) => <EntitySelect id={id} value={trigger.entity} onChange={(entity) => onChange({ ...trigger, entity })} />}
        </Labelled>
      ) : null}

      {trigger.kind === "field_changed" ? (
        <div className="grid gap-4 sm:grid-cols-3">
          <Labelled label="Kind of record">
            {(id) => <EntitySelect id={id} value={trigger.entity} onChange={(entity) => onChange({ ...trigger, entity, field: Object.keys(ENTITIES[entity].fields)[0], to: "" })} />}
          </Labelled>
          <Labelled label="Field">
            {(id) => (
              <select id={id} className="select" value={trigger.field} onChange={(e) => onChange({ ...trigger, field: e.target.value, to: "" })}>
                {Object.entries(ENTITIES[trigger.entity].fields)
                  .filter(([key]) => key !== "url" && key !== "ref")
                  .map(([key, info]) => (
                    <option key={key} value={key}>
                      {info.label}
                    </option>
                  ))}
                {options.customFields
                  .filter((f) => f.entity === trigger.entity)
                  .map((f) => (
                    <option key={f.id} value={`cf_${f.id}`}>
                      {f.label}
                    </option>
                  ))}
              </select>
            )}
          </Labelled>
          <div>
            <span className="label">Changes to (leave empty for any change)</span>
            <ValueInput field={`${trigger.entity}.${trigger.field}`} value={trigger.to} onChange={(to) => onChange({ ...trigger, to })} options={options} ariaLabel="Changes to" />
          </div>
        </div>
      ) : null}

      {trigger.kind === "status_changed" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label="Kind of record">
            {(id) => <EntitySelect id={id} value={trigger.entity} only={(e) => ENTITIES[e].statusField !== ""} onChange={(entity) => onChange({ ...trigger, entity, to: "" })} />}
          </Labelled>
          <div>
            <span className="label">
              {ENTITIES[trigger.entity].fields[ENTITIES[trigger.entity].statusField]?.label ?? "Status"} changes to (leave empty for any change)
            </span>
            <ValueInput field={`${trigger.entity}.${ENTITIES[trigger.entity].statusField}`} value={trigger.to} onChange={(to) => onChange({ ...trigger, to })} options={options} ariaLabel="Status changes to" />
          </div>
        </div>
      ) : null}

      {trigger.kind === "date_reached" ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Labelled label="Kind of record">
            {(id) => (
              <EntitySelect id={id} value={trigger.entity} only={(e) => dateFieldsOf(e).length > 0} onChange={(entity) => onChange({ ...trigger, entity, field: dateFieldsOf(entity)[0] ?? "" })} />
            )}
          </Labelled>
          <Labelled label="Date">
            {(id) => (
              <select id={id} className="select" value={trigger.field} onChange={(e) => onChange({ ...trigger, field: e.target.value })}>
                {dateFieldsOf(trigger.entity).map((key) => (
                  <option key={key} value={key}>
                    {ENTITIES[trigger.entity].fields[key].label}
                  </option>
                ))}
              </select>
            )}
          </Labelled>
          <div>
            <span className="label">When</span>
            <span className="flex gap-2">
              <input
                aria-label="Number of days"
                type="number"
                min={0}
                max={365}
                className="input w-20"
                value={Math.abs(trigger.offsetDays)}
                disabled={trigger.offsetDays === 0}
                onChange={(e) => onChange({ ...trigger, offsetDays: Math.min(365, Math.max(0, Number(e.target.value) || 0)) * (trigger.offsetDays < 0 ? -1 : 1) })}
              />
              <select
                aria-label="Before, on or after the date"
                className="select"
                value={trigger.offsetDays === 0 ? "on" : trigger.offsetDays < 0 ? "before" : "after"}
                onChange={(e) => onChange({ ...trigger, offsetDays: e.target.value === "on" ? 0 : (Math.abs(trigger.offsetDays) || 1) * (e.target.value === "before" ? -1 : 1) })}
              >
                <option value="before">days before</option>
                <option value="on">on the day</option>
                <option value="after">days after</option>
              </select>
            </span>
          </div>
          <Labelled label="At what time">{(id) => <input id={id} type="time" className="input" value={trigger.at} onChange={(e) => onChange({ ...trigger, at: e.target.value })} />}</Labelled>
        </div>
      ) : null}

      {trigger.kind === "form_submitted" ? <p className="text-muted">Runs for each enquiry sent through the public enquiry form. The new lead is the record, and what was typed is available as incoming data.</p> : null}
      {trigger.kind === "payment_received" ? <p className="text-muted">Runs each time a payment is recorded on an invoice. The invoice is the record.</p> : null}
      {trigger.kind === "list_completed" ? (
        <p className="text-muted">Runs when the last open task of a list is closed. That task is the record, so its list and project can be named in the steps. Subtasks and archived tasks do not count.</p>
      ) : null}

      {trigger.kind === "webhook_received" ? (
        options.sources.length > 0 ? (
          <Labelled label="Incoming webhook" className="max-w-sm" hint="Whatever the sender posts is available to the steps as incoming data.">
            {(id) => (
              <select id={id} className="select" value={trigger.sourceId} onChange={(e) => onChange({ ...trigger, sourceId: e.target.value })}>
                {options.sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
          </Labelled>
        ) : (
          <p className="alert alert-error">There are no incoming webhooks yet. Add one under API and webhooks, then come back.</p>
        )
      ) : null}

      {trigger.kind === "schedule" ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Labelled label="How often">
            {(id) => (
              <select id={id} className="select" value={trigger.every} onChange={(e) => onChange({ ...trigger, every: e.target.value as "day" | "week" | "month" | "cron" })}>
                <option value="day">Every day</option>
                <option value="week">Every week</option>
                <option value="month">Every month</option>
                <option value="cron">Custom (cron)</option>
              </select>
            )}
          </Labelled>
          {trigger.every === "week" ? (
            <Labelled label="On">
              {(id) => (
                <select id={id} className="select" value={trigger.weekday} onChange={(e) => onChange({ ...trigger, weekday: Number(e.target.value) })}>
                  {WEEKDAYS.map((day, i) => (
                    <option key={day} value={i}>
                      {day}
                    </option>
                  ))}
                </select>
              )}
            </Labelled>
          ) : null}
          {trigger.every === "month" ? (
            <Labelled label="Day of the month" hint="1 to 28, so it exists in every month.">
              {(id) => <input id={id} type="number" min={1} max={28} className="input" value={trigger.day} onChange={(e) => onChange({ ...trigger, day: Math.min(28, Math.max(1, Number(e.target.value) || 1)) })} />}
            </Labelled>
          ) : null}
          {trigger.every === "cron" ? (
            <Labelled label="Cron expression" className="sm:col-span-2" hint="Five fields: minute, hour, day of month, month, day of week. In the workspace's time zone.">
              {(id) => <input id={id} className="input tabular" maxLength={60} value={trigger.cron} placeholder="0 9 * * 1-5" onChange={(e) => onChange({ ...trigger, cron: e.target.value })} />}
            </Labelled>
          ) : (
            <Labelled label="At what time">{(id) => <input id={id} type="time" className="input" value={trigger.time} onChange={(e) => onChange({ ...trigger, time: e.target.value })} />}</Labelled>
          )}
        </div>
      ) : null}
    </div>
  );
}

// Steps ----------------------------------------------------------------------------

function ProjectSelect({ value, onChange, entity, options }: { value: string; onChange: (value: string) => void; entity: EntityKey | null; options: BuilderOptions }) {
  const recordHasProject = entity !== null && ["task", "project", "deal", "invoice", "expense"].includes(entity);
  return (
    <Labelled label="Project">
      {(id) => (
        <select id={id} className="select" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="" disabled>
            Choose a project…
          </option>
          {recordHasProject ? <option value="record">The record&apos;s own project</option> : null}
          {options.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      )}
    </Labelled>
  );
}

function StepEditor({ step, onChange, trigger, options }: { step: Step; onChange: (step: Step) => void; trigger: Trigger; options: BuilderOptions }) {
  const entity = triggerEntity(trigger);
  const groups = fieldGroups(trigger, options);
  const payload = triggerNamespaces(trigger).includes("payload");
  const merge = { groups, payload };

  switch (step.kind) {
    case "notify":
      return (
        <div className="grid gap-4 lg:grid-cols-2">
          <PeoplePicker label="Who to notify" value={step.to} onChange={(to) => onChange({ ...step, to })} entity={entity} options={options} />
          <div className="space-y-3">
            {options.messageTemplates.length > 0 ? (
              <select
                aria-label="Start from a message template"
                className="select"
                value=""
                onChange={(e) => {
                  const template = options.messageTemplates.find((t) => t.id === e.target.value);
                  if (template) onChange({ ...step, message: template.body.slice(0, 280) });
                }}
              >
                <option value="">Start from a message template…</option>
                {options.messageTemplates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            ) : null}
            <MergeText label="Notification" value={step.message} onChange={(message) => onChange({ ...step, message })} {...merge} maxLength={280} hint="Shown in the inbox, and sent by email or push if the person asked for that." />
          </div>
        </div>
      );
    case "send_email": {
      const emailable = entity !== null && ["lead", "contact", "client", "deal", "invoice"].includes(entity);
      return (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Labelled label="Send to">
              {(id) => (
                <select
                  id={id}
                  className="select"
                  value={step.to.type}
                  onChange={(e) => {
                    const type = e.target.value;
                    onChange({ ...step, to: type === "record" ? { type } : type === "user" ? { type, id: options.people[0]?.id ?? "" } : { type: "address", address: "" } });
                  }}
                >
                  {emailable ? <option value="record">The email address on the record</option> : null}
                  <option value="user">A team member</option>
                  <option value="address">An address I type</option>
                </select>
              )}
            </Labelled>
            {step.to.type === "user" ? (
              <Labelled label="Team member">
                {(id) => (
                  <select id={id} className="select" value={step.to.type === "user" ? step.to.id : ""} onChange={(e) => onChange({ ...step, to: { type: "user", id: e.target.value } })}>
                    {options.people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                )}
              </Labelled>
            ) : null}
            {step.to.type === "address" ? (
              <Labelled label="Email address">
                {(id) => (
                  <input id={id} type="email" className="input" maxLength={200} value={step.to.type === "address" ? step.to.address : ""} onChange={(e) => onChange({ ...step, to: { type: "address", address: e.target.value } })} />
                )}
              </Labelled>
            ) : null}
          </div>
          <Labelled label="What to send" className="max-w-sm">
            {(id) => (
              <select id={id} className="select" value={step.templateId ?? ""} onChange={(e) => onChange({ ...step, templateId: e.target.value || null })}>
                <option value="">Write it here</option>
                {options.emailTemplates.map((t) => (
                  <option key={t.id} value={t.id}>
                    Template: {t.name}
                  </option>
                ))}
              </select>
            )}
          </Labelled>
          {step.templateId ? null : (
            <>
              <MergeText label="Subject" value={step.subject} onChange={(subject) => onChange({ ...step, subject })} {...merge} maxLength={200} />
              <MergeText label="Message" value={step.body} onChange={(body) => onChange({ ...step, body })} {...merge} rows={6} maxLength={10000} hint="Leave an empty line between paragraphs. It is sent in the company's email layout." />
            </>
          )}
        </div>
      );
    }
    case "create_task":
      return (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <ProjectSelect value={step.project} onChange={(project) => onChange({ ...step, project })} entity={entity} options={options} />
            <MergeText label="Task name" value={step.title} onChange={(title) => onChange({ ...step, title })} {...merge} />
          </div>
          <MergeText label="Description (optional)" value={step.description} onChange={(description) => onChange({ ...step, description })} {...merge} rows={3} maxLength={5000} />
          <div className="grid gap-4 sm:grid-cols-3">
            <Labelled label="Due" hint="Days from the day it runs. Leave empty for no due date.">
              {(id) => (
                <input
                  id={id}
                  type="number"
                  min={0}
                  max={730}
                  className="input"
                  value={step.dueInDays ?? ""}
                  placeholder="No due date"
                  onChange={(e) => onChange({ ...step, dueInDays: e.target.value === "" ? null : Math.min(730, Math.max(0, Number(e.target.value) || 0)) })}
                />
              )}
            </Labelled>
            <Labelled label="Priority">
              {(id) => (
                <select id={id} className="select" value={step.priority} onChange={(e) => onChange({ ...step, priority: e.target.value as "urgent" | "high" | "normal" | "low" })}>
                  <option value="urgent">Urgent</option>
                  <option value="high">High</option>
                  <option value="normal">Normal</option>
                  <option value="low">Low</option>
                </select>
              )}
            </Labelled>
          </div>
          <PeoplePicker label="Assign to (optional)" value={step.assign} onChange={(assign) => onChange({ ...step, assign })} entity={entity} options={options} max={5} rolesAllowed={false} />
        </div>
      );
    case "create_tasks":
      return options.taskTemplates.length === 0 ? (
        <p className="alert alert-error">There are no task list templates yet. Add one under Templates, then come back.</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label="Task list template">
            {(id) => (
              <select id={id} className="select" value={step.templateId} onChange={(e) => onChange({ ...step, templateId: e.target.value })}>
                {options.taskTemplates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
          </Labelled>
          <ProjectSelect value={step.project} onChange={(project) => onChange({ ...step, project })} entity={entity} options={options} />
        </div>
      );
    case "create_lead":
      return (
        <div className="space-y-4">
          <p className="text-muted">Say where each part of the lead comes from. With an incoming webhook, use the names the sender uses, for example {"{{payload.email}}"}.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <MergeText label="Name" value={step.name} onChange={(name) => onChange({ ...step, name })} {...merge} maxLength={200} />
            <MergeText label="Email" value={step.email} onChange={(email) => onChange({ ...step, email })} {...merge} maxLength={200} />
            <MergeText label="Phone" value={step.phone} onChange={(phone) => onChange({ ...step, phone })} {...merge} maxLength={200} />
            <MergeText label="Company" value={step.company} onChange={(company) => onChange({ ...step, company })} {...merge} maxLength={200} />
          </div>
          <MergeText label="Message" value={step.message} onChange={(message) => onChange({ ...step, message })} {...merge} rows={2} maxLength={5000} />
          <Labelled label="Source" className="max-w-sm" hint="Shown on the lead, so the team knows where it came from.">
            {(id) => <input id={id} className="input" maxLength={120} value={step.source} onChange={(e) => onChange({ ...step, source: e.target.value })} />}
          </Labelled>
        </div>
      );
    case "create_deal":
      return (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <MergeText label="Deal name" value={step.title} onChange={(title) => onChange({ ...step, title })} {...merge} maxLength={200} />
            <MergeText label="Value (optional)" value={step.value} onChange={(value) => onChange({ ...step, value })} {...merge} maxLength={40} placeholder="e.g. 2500" />
          </div>
          <PeoplePicker label="Owner (optional)" value={step.owner ? [step.owner] : []} onChange={(owner) => onChange({ ...step, owner: owner[0] ?? null })} entity={entity} options={options} max={1} rolesAllowed={false} />
          <p className="hint">The deal opens in the first stage of the pipeline, for the record&apos;s company when it has one.</p>
        </div>
      );
    case "create_invoice":
      return (
        <div className="space-y-2">
          <div className="grid gap-4 sm:grid-cols-2">
            <MergeText label="Line description" value={step.description} onChange={(description) => onChange({ ...step, description })} {...merge} />
            <MergeText label="Amount" value={step.amount} onChange={(amount) => onChange({ ...step, amount })} {...merge} maxLength={40} placeholder="e.g. 1500 or {{deal.value}}" />
          </div>
          <p className="hint">A draft for the record&apos;s client. Nothing is issued or sent: someone checks it and issues it.</p>
        </div>
      );
    case "update_field": {
      const own = entity
        ? [
            ...Object.entries(ENTITIES[entity].fields)
              .filter(([, info]) => info.settable)
              .map(([key, info]) => ({ value: `${entity}.${key}`, label: info.label })),
            ...options.customFields.filter((f) => f.entity === entity && f.type !== "money" && f.type !== "file").map((f) => ({ value: `${entity}.cf_${f.id}`, label: f.label })),
          ]
        : [];
      return entity ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label={`Field on the ${ENTITIES[entity].label.toLowerCase()}`}>
            {(id) => (
              <select id={id} className="select" value={step.field} onChange={(e) => onChange({ ...step, field: e.target.value, value: "" })}>
                <option value="" disabled>
                  Choose a field…
                </option>
                {own.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            )}
          </Labelled>
          {fieldInfo(step.field)?.options || step.field === "task.status" || step.field === "deal.stage" ? (
            <div>
              <span className="label">Set it to</span>
              <ValueInput field={step.field} value={step.value} onChange={(value) => onChange({ ...step, value })} options={options} ariaLabel="Set it to" />
            </div>
          ) : (
            <MergeText label="Set it to" value={step.value} onChange={(value) => onChange({ ...step, value })} {...merge} maxLength={2000} hint={fieldInfo(step.field)?.kind === "date" ? "A date as YYYY-MM-DD, or {{today+3}} for three days from the run." : undefined} />
          )}
        </div>
      ) : (
        <p className="alert alert-error">This trigger has no record, so there is no field to update.</p>
      );
    }
    case "assign":
      return (
        <div className="max-w-md">
          <PeoplePicker label="Assign to" value={step.to} onChange={(to) => onChange({ ...step, to })} entity={entity} options={options} max={5} rolesAllowed={false} />
          <p className="hint mt-1">A task takes everyone chosen. A deal, lead or contact goes to the first person who can own sales records.</p>
        </div>
      );
    case "wait":
      return (
        <div className="space-y-4">
          <Labelled label="Wait" className="max-w-xs">
            {(id) => (
              <select id={id} className="select" value={step.mode} onChange={(e) => onChange({ ...step, mode: e.target.value as "duration" | "until_date" | "until_condition" })}>
                <option value="duration">for a length of time</option>
                {entity ? <option value="until_date">until a date on the record</option> : null}
                <option value="until_condition">until something is true</option>
              </select>
            )}
          </Labelled>
          {step.mode === "duration" ? (
            <div className="flex gap-2">
              <input aria-label="How long" type="number" min={1} max={10000} className="input w-24" value={step.amount} onChange={(e) => onChange({ ...step, amount: Math.min(10000, Math.max(1, Number(e.target.value) || 1)) })} />
              <select aria-label="Unit of time" className="select w-32" value={step.unit} onChange={(e) => onChange({ ...step, unit: e.target.value as "minutes" | "hours" | "days" })}>
                <option value="minutes">minutes</option>
                <option value="hours">hours</option>
                <option value="days">days</option>
              </select>
            </div>
          ) : null}
          {step.mode === "until_date" ? (
            <div className="grid gap-4 sm:grid-cols-2">
              <Labelled label="Date">
                {(id) => (
                  <select id={id} className="select" value={step.field} onChange={(e) => onChange({ ...step, field: e.target.value })}>
                    <option value="">Choose a date…</option>
                    {groups.map((group) =>
                      group.fields
                        .filter((f) => fieldInfo(f.value)?.kind === "date")
                        .map((f) => (
                          <option key={f.value} value={f.value}>
                            {group.label}: {f.label}
                          </option>
                        )),
                    )}
                  </select>
                )}
              </Labelled>
              <Labelled label="Days either side" hint="Negative is before the date, positive after. It resumes at 9:00.">
                {(id) => <input id={id} type="number" min={-365} max={365} className="input" value={step.offsetDays} onChange={(e) => onChange({ ...step, offsetDays: Math.min(365, Math.max(-365, Number(e.target.value) || 0)) })} />}
              </Labelled>
            </div>
          ) : null}
          {step.mode === "until_condition" ? (
            <>
              <RulesEditor value={step.conditions} onChange={(conditions) => onChange({ ...step, conditions })} groups={groups} payload={payload} options={options} emptyText="Add what must become true before the automation carries on." />
              <Labelled label="Give up after (days)" className="max-w-[12rem]" hint="The run fails if the condition is still not met.">
                {(id) => <input id={id} type="number" min={1} max={365} className="input" value={step.timeoutDays} onChange={(e) => onChange({ ...step, timeoutDays: Math.min(365, Math.max(1, Number(e.target.value) || 1)) })} />}
              </Labelled>
            </>
          ) : null}
        </div>
      );
    case "call_webhook":
      return options.endpoints.length === 0 ? (
        <p className="alert alert-error">There are no webhook endpoints yet. Add one under API and webhooks, then come back.</p>
      ) : (
        <Labelled label="Send to" className="max-w-sm" hint="Sends the record as signed JSON. A failed call is tried again by itself.">
          {(id) => (
            <select id={id} className="select" value={step.endpointId} onChange={(e) => onChange({ ...step, endpointId: e.target.value })}>
              {options.endpoints.map((endpoint) => (
                <option key={endpoint.id} value={endpoint.id}>
                  {endpoint.name}
                </option>
              ))}
            </select>
          )}
        </Labelled>
      );
    case "start_automation":
      return options.automations.length === 0 ? (
        <p className="alert alert-error">There is no other automation to start yet.</p>
      ) : (
        <Labelled label="Automation to start" className="max-w-sm" hint="It runs for the same record. It must be switched on.">
          {(id) => (
            <select id={id} className="select" value={step.automationId} onChange={(e) => onChange({ ...step, automationId: e.target.value })}>
              {options.automations.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          )}
        </Labelled>
      );
  }
}

// The builder -----------------------------------------------------------------------

export function AutomationBuilder({ initial, options, sourceNames }: { initial: BuilderInitial; options: BuilderOptions; sourceNames: Record<string, string> }) {
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [module_, setModule] = useState<ModuleName>(initial.module);
  const [moduleTouched, setModuleTouched] = useState(initial.id !== null);
  const [trigger, setTriggerState] = useState<Trigger>(initial.trigger);
  const [conditions, setConditions] = useState<Conditions>(initial.conditions);
  const [steps, setSteps] = useState<Step[]>(initial.steps);
  const [adding, setAdding] = useState<StepKind>("notify");
  const { pending, result, run } = useServerAction();
  const ids = { name: useId(), description: useId(), module: useId(), add: useId() };

  const groups = fieldGroups(trigger, options);
  const payload = triggerNamespaces(trigger).includes("payload");

  const setTrigger = (next: Trigger) => {
    // A different kind of record makes the old conditions meaningless, so they are cleared rather than left to fail.
    const changedRecord = triggerEntity(next) !== triggerEntity(trigger) || next.kind !== trigger.kind;
    setTriggerState(next);
    if (changedRecord) setConditions({ match: "all", rules: [] });
    if (!moduleTouched) setModule(moduleOf(next));
  };
  const setStep = (index: number, step: Step) => setSteps(steps.map((s, i) => (i === index ? step : s)));
  const move = (index: number, by: number) => {
    const next = [...steps];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item);
    setSteps(next);
  };

  const summary = `${describeTrigger(trigger, { source: (id) => sourceNames[id] ?? "(removed)" })}${conditions.rules.length > 0 ? `, if ${describeConditions(conditions)}` : ""}.`;

  return (
    <div className="space-y-8" data-builder>
      <section aria-labelledby="ab-about">
        <h2 id="ab-about" className="section-title mb-3">
          Name
        </h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label className="label" htmlFor={ids.name}>
              Automation name
            </label>
            <input id={ids.name} className="input" maxLength={120} value={name} placeholder="Task overdue: notify the lead" onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor={ids.module}>
              Belongs to
            </label>
            <select
              id={ids.module}
              className="select"
              value={module_}
              onChange={(e) => {
                setModule(e.target.value as ModuleName);
                setModuleTouched(true);
              }}
            >
              {(Object.keys(MODULE_LABEL) as ModuleName[]).map((m) => (
                <option key={m} value={m}>
                  {MODULE_LABEL[m]}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-3">
            <label className="label" htmlFor={ids.description}>
              What it is for (optional)
            </label>
            <input id={ids.description} className="input" maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
        </div>
      </section>

      <section aria-labelledby="ab-when" className="rounded-xl border border-line p-5">
        <h2 id="ab-when" className="section-title mb-3">
          When
        </h2>
        <TriggerEditor trigger={trigger} onChange={setTrigger} options={options} />
      </section>

      <section aria-labelledby="ab-if" className="rounded-xl border border-line p-5">
        <h2 id="ab-if" className="section-title mb-3">
          Only if
        </h2>
        {groups.length === 0 && !payload ? (
          <p className="text-muted">This trigger has no record to check, so the steps always run.</p>
        ) : (
          <RulesEditor value={conditions} onChange={setConditions} groups={groups} payload={payload} options={options} emptyText="No conditions: the steps run every time the trigger happens." />
        )}
      </section>

      <section aria-labelledby="ab-then" className="rounded-xl border border-line p-5">
        <h2 id="ab-then" className="section-title mb-1">
          Then do this
        </h2>
        <p className="hint mb-4">Steps run in order. If one fails, the run stops there and can be retried from that step.</p>
        <ol className="space-y-4">
          {steps.map((step, index) => (
            <li key={index} className="rounded-lg border border-line bg-canvas/40 p-4" data-step={step.kind}>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className="tabular grid h-6 w-6 place-items-center rounded-full bg-ink text-[0.8rem] font-bold text-surface" aria-hidden>
                  {index + 1}
                </span>
                <h3 className="flex-1 font-bold text-ink">
                  <span className="sr-only">Step {index + 1}: </span>
                  {STEP_KINDS[step.kind]}
                </h3>
                <button type="button" className="btn btn-ghost btn-sm" disabled={index === 0} aria-label={`Move step ${index + 1} up`} onClick={() => move(index, -1)}>
                  <ArrowUp size={15} aria-hidden />
                </button>
                <button type="button" className="btn btn-ghost btn-sm" disabled={index === steps.length - 1} aria-label={`Move step ${index + 1} down`} onClick={() => move(index, 1)}>
                  <ArrowDown size={15} aria-hidden />
                </button>
                <button type="button" className="btn btn-ghost btn-sm text-danger" aria-label={`Remove step ${index + 1}`} onClick={() => setSteps(steps.filter((_, i) => i !== index))}>
                  <Trash2 size={15} aria-hidden />
                </button>
              </div>
              <StepEditor step={step} onChange={(next) => setStep(index, next)} trigger={trigger} options={options} />
            </li>
          ))}
        </ol>
        {steps.length < MAX_STEPS ? (
          <div className={`flex flex-wrap items-end gap-2 ${steps.length > 0 ? "mt-4" : ""}`}>
            <div>
              <label className="label" htmlFor={ids.add}>
                {steps.length === 0 ? "First step" : "Next step"}
              </label>
              <select id={ids.add} className="select w-64" value={adding} onChange={(e) => setAdding(e.target.value as StepKind)}>
                {(Object.keys(STEP_KINDS) as StepKind[]).map((kind) => (
                  <option key={kind} value={kind}>
                    {STEP_KINDS[kind]}
                  </option>
                ))}
              </select>
            </div>
            <button type="button" className="btn btn-secondary" onClick={() => setSteps([...steps, blankStep(adding, trigger, options)])}>
              <Plus size={16} aria-hidden /> Add step
            </button>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="ab-summary" className="rounded-xl bg-canvas p-5">
        <h2 id="ab-summary" className="section-title mb-1">
          In words
        </h2>
        <p className="text-body" data-summary>
          {summary} {steps.length === 0 ? "Nothing happens yet: add a step." : `Then: ${steps.map((s) => STEP_KINDS[s.kind].toLowerCase()).join(", then ")}.`}
        </p>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn btn-primary"
          disabled={pending}
          onClick={() => run(() => saveAutomationAction(initial.id, { name, description, module: module_, trigger, conditions, steps }))}
        >
          {pending ? "Saving…" : initial.id ? "Save changes" : "Create automation"}
        </button>
        {initial.id ? null : <span className="text-muted">It is created switched off, so you can check it before it runs.</span>}
      </div>
      <FormMessage state={result} />
    </div>
  );
}
