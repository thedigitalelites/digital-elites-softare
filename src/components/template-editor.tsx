"use client";

import { Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { createTemplateAction, saveTemplateAction } from "@/actions/templates";
import { FORM_FIELD_TYPES, MAX_ITEMS, MESSAGE_LENGTH, TEMPLATE_KINDS, TEMPLATE_KIND_KEYS, type TemplateKind } from "@/lib/templates";
import { ActionForm, FormMessage, useServerAction } from "./forms";

type Item = { title: string; description: string; dueInDays: number | null; list: string };
type FormField = { label: string; type: keyof typeof FORM_FIELD_TYPES; required: boolean };

export type TemplateInitial = {
  id: string;
  kind: TemplateKind;
  name: string;
  description: string;
  subject: string;
  body: string;
  lists: string[];
  items: Item[];
  fields: FormField[];
};

export function NewTemplateForm() {
  const id = useId();
  return (
    <ActionForm action={createTemplateAction} submitLabel="Create template" pendingLabel="Creating…" className="flex flex-wrap items-end gap-3">
      <div className="w-44">
        <label className="label" htmlFor={`${id}-kind`}>
          Kind
        </label>
        <select id={`${id}-kind`} name="kind" className="select" defaultValue="email">
          {TEMPLATE_KIND_KEYS.map((kind) => (
            <option key={kind} value={kind}>
              {TEMPLATE_KINDS[kind].label}
            </option>
          ))}
        </select>
      </div>
      <div className="min-w-[14rem] flex-1">
        <label className="label" htmlFor={`${id}-name`}>
          Template name
        </label>
        <input id={`${id}-name`} name="name" className="input" maxLength={120} placeholder="Welcome email" />
      </div>
    </ActionForm>
  );
}

/** Edits one template. What is shown depends on its kind: text with merge fields, rows of tasks, or form fields. */
export function TemplateEditor({ initial, mergeFields }: { initial: TemplateInitial; mergeFields: { group: string; fields: { value: string; label: string }[] }[] }) {
  const ids = { name: useId(), description: useId(), subject: useId(), body: useId(), lists: useId() };
  const { kind } = initial;
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [subject, setSubject] = useState(initial.subject);
  const [body, setBody] = useState(initial.body);
  const [lists, setLists] = useState(initial.lists.join(", "));
  const [items, setItems] = useState<Item[]>(initial.items);
  const [fields, setFields] = useState<FormField[]>(initial.fields);
  const { pending, result, run } = useServerAction();

  const isText = kind === "email" || kind === "message" || kind === "document";
  const isItems = kind === "project" || kind === "task_list" || kind === "checklist";
  const listNames = lists
    .split(",")
    .map((l) => l.trim())
    .filter(Boolean);
  const setItem = (index: number, patch: Partial<Item>) => setItems(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  const setField = (index: number, patch: Partial<FormField>) => setFields(fields.map((field, i) => (i === index ? { ...field, ...patch } : field)));
  const rowWord = kind === "checklist" ? "step" : "task";

  return (
    <div className="space-y-6" data-template-editor={kind}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor={ids.name}>
            Template name
          </label>
          <input id={ids.name} className="input" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor={ids.description}>
            When to use it (optional)
          </label>
          <input id={ids.description} className="input" maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
      </div>

      {kind === "email" ? (
        <div>
          <label className="label" htmlFor={ids.subject}>
            Subject
          </label>
          <input id={ids.subject} className="input" maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} />
        </div>
      ) : null}

      {isText ? (
        <div>
          <div className="flex flex-wrap items-end justify-between gap-2">
            <label className="label mb-0" htmlFor={ids.body}>
              {kind === "email" ? "Message" : kind === "message" ? "Message" : "Text"}
            </label>
            <select
              aria-label="Insert a merge field"
              className="select h-7 w-auto max-w-[14rem] py-0 text-[0.86rem]"
              value=""
              onChange={(e) => {
                if (e.target.value) setBody(`${body}{{${e.target.value}}}`);
              }}
            >
              <option value="">Insert a merge field…</option>
              {mergeFields.map((group) => (
                <optgroup key={group.group} label={group.group}>
                  {group.fields.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          <textarea id={ids.body} className="textarea mt-1.5" rows={kind === "message" ? 3 : 12} maxLength={kind === "message" ? MESSAGE_LENGTH : 20000} value={body} onChange={(e) => setBody(e.target.value)} />
          <p className="hint mt-1">
            {kind === "message"
              ? `Up to ${MESSAGE_LENGTH} characters. ${body.length} used.`
              : "Leave an empty line between paragraphs. A merge field such as {{client.name}} is replaced with the real value when the template is used."}
          </p>
        </div>
      ) : null}

      {kind === "project" ? (
        <div>
          <label className="label" htmlFor={ids.lists}>
            Lists, separated by commas
          </label>
          <input id={ids.lists} className="input" maxLength={1000} value={lists} placeholder="Research, Content, Technical, Reporting" onChange={(e) => setLists(e.target.value)} />
          <p className="hint mt-1">Every project also starts with a list called General.</p>
        </div>
      ) : null}

      {isItems ? (
        <fieldset>
          <legend className="label">{kind === "checklist" ? "Steps" : "Tasks"}</legend>
          {items.length === 0 ? <p className="mb-3 text-muted">No {rowWord}s yet.</p> : null}
          <ol className="space-y-2">
            {items.map((item, index) => (
              <li key={index} className="flex flex-wrap items-start gap-2 rounded-lg border border-line p-3" data-template-row>
                <span className="tabular w-6 pt-2 text-right text-muted" aria-hidden>
                  {index + 1}
                </span>
                <div className="min-w-[14rem] flex-1 space-y-2">
                  <input aria-label={`Name of ${rowWord} ${index + 1}`} className="input" maxLength={300} value={item.title} placeholder={kind === "checklist" ? "Check the page on a phone" : "Kick-off call with {{client.name}}"} onChange={(e) => setItem(index, { title: e.target.value })} />
                  {kind === "checklist" ? null : (
                    <input aria-label={`Description of task ${index + 1}`} className="input" maxLength={2000} value={item.description} placeholder="Description (optional)" onChange={(e) => setItem(index, { description: e.target.value })} />
                  )}
                </div>
                {kind === "checklist" ? null : (
                  <label className="w-28">
                    <span className="block text-[0.86rem] text-muted">Due in days</span>
                    <input
                      type="number"
                      min={0}
                      max={730}
                      className="input"
                      value={item.dueInDays ?? ""}
                      placeholder="None"
                      onChange={(e) => setItem(index, { dueInDays: e.target.value === "" ? null : Math.min(730, Math.max(0, Number(e.target.value) || 0)) })}
                    />
                  </label>
                )}
                {kind === "project" && listNames.length > 0 ? (
                  <label className="w-40">
                    <span className="block text-[0.86rem] text-muted">List</span>
                    <select className="select" value={listNames.includes(item.list) ? item.list : ""} onChange={(e) => setItem(index, { list: e.target.value })}>
                      <option value="">General</option>
                      {listNames.map((l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <button type="button" className="btn btn-ghost btn-sm mt-1" aria-label={`Remove ${rowWord} ${index + 1}`} onClick={() => setItems(items.filter((_, i) => i !== index))}>
                  <Trash2 size={15} aria-hidden />
                </button>
              </li>
            ))}
          </ol>
          {items.length < MAX_ITEMS ? (
            <button type="button" className="btn btn-secondary btn-sm mt-3" onClick={() => setItems([...items, { title: "", description: "", dueInDays: null, list: "" }])}>
              <Plus size={15} aria-hidden /> Add a {rowWord}
            </button>
          ) : null}
        </fieldset>
      ) : null}

      {kind === "form" ? (
        <fieldset>
          <legend className="label">Fields</legend>
          {fields.length === 0 ? <p className="mb-3 text-muted">No fields yet.</p> : null}
          <ol className="space-y-2">
            {fields.map((field, index) => (
              <li key={index} className="flex flex-wrap items-center gap-2 rounded-lg border border-line p-3" data-template-row>
                <input aria-label={`Label of field ${index + 1}`} className="input min-w-[12rem] flex-1" maxLength={120} value={field.label} placeholder="What do you need changed?" onChange={(e) => setField(index, { label: e.target.value })} />
                <select aria-label={`Kind of field ${index + 1}`} className="select w-40" value={field.type} onChange={(e) => setField(index, { type: e.target.value as FormField["type"] })}>
                  {Object.entries(FORM_FIELD_TYPES).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
                <label className="inline-flex items-center gap-1.5">
                  <input type="checkbox" className="checkbox" checked={field.required} onChange={(e) => setField(index, { required: e.target.checked })} /> Required
                </label>
                <button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove field ${index + 1}`} onClick={() => setFields(fields.filter((_, i) => i !== index))}>
                  <Trash2 size={15} aria-hidden />
                </button>
              </li>
            ))}
          </ol>
          {fields.length < 50 ? (
            <button type="button" className="btn btn-secondary btn-sm mt-3" onClick={() => setFields([...fields, { label: "", type: "text", required: false }])}>
              <Plus size={15} aria-hidden /> Add a field
            </button>
          ) : null}
        </fieldset>
      ) : null}

      <div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={pending}
          onClick={() => run(() => saveTemplateAction(initial.id, { name, description, subject, body, lists: listNames, items, fields }))}
        >
          {pending ? "Saving…" : "Save template"}
        </button>
      </div>
      <FormMessage state={result} />
    </div>
  );
}
