"use client";

import { Check, Trash2 } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { setSalesAccessAction } from "@/actions/admin";
import {
  addActivityAction,
  addCustomFieldAction,
  addStageAction,
  convertLeadAction,
  createContactAction,
  createDealAction,
  createLeadAction,
  createProspectAction,
  deleteActivityAction,
  disqualifyLeadAction,
  loseDealAction,
  moveDealAction,
  setActivityDoneAction,
  setLeadFormEnabledAction,
  updateContactAction,
  updateCustomFieldAction,
  updateDealAction,
  updateLeadAction,
  updateStageAction,
  winDealAction,
} from "@/actions/sales";
import type { CustomValues } from "@/db/schema";
import type { FormState } from "@/lib/form-state";
import { moneyInputValue } from "@/lib/money";
import {
  ACTIVITY_LABEL,
  ACTIVITY_TYPES,
  CUSTOM_FIELD_ENTITIES,
  CUSTOM_FIELD_ENTITY_LABEL,
  CUSTOM_FIELD_TYPE_LABEL,
  LEAD_SOURCES,
  customFieldName,
  type CustomFieldDef,
} from "@/lib/sales";
import { ActionForm, useServerAction } from "./forms";

type Option = { id: string; name: string };
type Company = Option & { lifecycle: "prospect" | "client" };
type Stage = Option & { probability: number };

export function Field({
  label,
  htmlFor,
  hint,
  className,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className}>
      <label className="label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {hint ? <p className="hint mt-1">{hint}</p> : null}
    </div>
  );
}

const NEW_COMPANY = "__new";

/** Pick a company on file, or type the name of a new one, which is saved as a prospect. */
function CompanyPicker({ id, companies, defaultId }: { id: string; companies: Company[]; defaultId?: string | null }) {
  const [value, setValue] = useState(defaultId ?? "");
  return (
    <>
      <select
        id={id}
        className="select"
        name={value === NEW_COMPANY ? undefined : "clientId"}
        value={value}
        onChange={(e) => setValue(e.target.value)}
      >
        <option value="">No company</option>
        {companies.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
            {c.lifecycle === "prospect" ? " (prospect)" : ""}
          </option>
        ))}
        <option value={NEW_COMPANY}>Add a new company…</option>
      </select>
      {value === NEW_COMPANY ? (
        <input
          name="newCompany"
          className="input mt-2"
          placeholder="Company name"
          aria-label="New company name"
          maxLength={120}
          autoFocus
        />
      ) : null}
    </>
  );
}

function OwnerSelect({ id, people, defaultId, allowNone = true }: { id: string; people: Option[]; defaultId?: string | null; allowNone?: boolean }) {
  return (
    <select id={id} name="ownerId" className="select" defaultValue={defaultId ?? ""}>
      {allowNone ? <option value="">Nobody yet</option> : null}
      {people.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );
}

function SourceInput({ id, defaultValue }: { id: string; defaultValue?: string }) {
  return (
    <>
      <input id={id} name="source" className="input" maxLength={80} defaultValue={defaultValue} list={`${id}-list`} placeholder="Referral" />
      <datalist id={`${id}-list`}>
        {LEAD_SOURCES.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
    </>
  );
}

/** Inputs for the custom fields an admin has added to this kind of record. */
export function CustomFieldInputs({ defs, values }: { defs: CustomFieldDef[]; values?: CustomValues }) {
  const prefix = useId();
  if (defs.length === 0) return null;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {defs.map((def) => {
        const id = `${prefix}-${def.id}`;
        const name = customFieldName(def.id);
        const value = values?.[def.id];
        const text = typeof value === "string" ? value : "";
        if (def.type === "checkbox") {
          return (
            <label key={def.id} className="flex items-center gap-2 self-end pb-2 font-semibold text-ink">
              <input type="checkbox" name={name} defaultChecked={value === true} className="checkbox" />
              {def.label}
            </label>
          );
        }
        return (
          <Field key={def.id} label={def.label} htmlFor={id}>
            {def.type === "select" ? (
              <select id={id} name={name} className="select" defaultValue={def.options.includes(text) ? text : ""}>
                <option value="">Not set</option>
                {def.options.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={id}
                name={name}
                className="input"
                type={def.type === "date" ? "date" : "text"}
                inputMode={def.type === "number" ? "decimal" : undefined}
                maxLength={500}
                defaultValue={text}
              />
            )}
          </Field>
        );
      })}
    </div>
  );
}

// Deals --------------------------------------------------------------------------

export type DealFormData = {
  id: string;
  title: string;
  amount: number;
  stageId: string;
  status: "open" | "won" | "lost";
  expectedCloseDate: string | null;
  clientId: string | null;
  contactId: string | null;
  ownerId: string | null;
  source: string;
  notes: string;
  customValues: CustomValues;
};

export function DealCreateForm({
  stages,
  companies,
  people,
  me,
  defs,
  currency,
  defaultClientId,
  defaultContactId,
}: {
  stages: Stage[];
  companies: Company[];
  people: Option[];
  me: string;
  defs: CustomFieldDef[];
  currency: string;
  defaultClientId?: string;
  defaultContactId?: string;
}) {
  const id = useId();
  return (
    <ActionForm action={createDealAction} submitLabel="Create deal" pendingLabel="Creating…" className="space-y-4">
      {defaultContactId ? <input type="hidden" name="contactId" value={defaultContactId} /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Deal name" htmlFor={`${id}-title`} className="sm:col-span-2">
          <input id={`${id}-title`} name="title" required maxLength={160} className="input" placeholder="Website redesign for Harbor Physio" />
        </Field>
        <Field label="Company" htmlFor={`${id}-company`}>
          <CompanyPicker id={`${id}-company`} companies={companies} defaultId={defaultClientId} />
        </Field>
        <Field label={`Value (${currency})`} htmlFor={`${id}-amount`}>
          <input id={`${id}-amount`} name="amount" className="input tabular" inputMode="decimal" placeholder="12,500" />
        </Field>
        <Field label="Stage" htmlFor={`${id}-stage`}>
          <select id={`${id}-stage`} name="stageId" className="select" defaultValue={stages[0]?.id}>
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.probability}%)
              </option>
            ))}
          </select>
        </Field>
        <Field label="Expected close" htmlFor={`${id}-close`}>
          <input id={`${id}-close`} name="expectedCloseDate" type="date" className="input" />
        </Field>
        <Field label="Owner" htmlFor={`${id}-owner`}>
          <OwnerSelect id={`${id}-owner`} people={people} defaultId={me} allowNone={false} />
        </Field>
        <Field label="Source" htmlFor={`${id}-source`}>
          <SourceInput id={`${id}-source`} />
        </Field>
      </div>
      <CustomFieldInputs defs={defs} />
    </ActionForm>
  );
}

export function DealForm({
  deal,
  stages,
  companies,
  contacts,
  people,
  defs,
  currency,
}: {
  deal: DealFormData;
  stages: Stage[];
  companies: Company[];
  contacts: (Option & { clientId: string | null })[];
  people: Option[];
  defs: CustomFieldDef[];
  currency: string;
}) {
  const id = useId();
  return (
    <ActionForm action={updateDealAction} submitLabel="Save deal" className="space-y-4">
      <input type="hidden" name="id" value={deal.id} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Deal name" htmlFor={`${id}-title`} className="sm:col-span-2">
          <input id={`${id}-title`} name="title" required maxLength={160} className="input" defaultValue={deal.title} />
        </Field>
        <Field label={`Value (${currency})`} htmlFor={`${id}-amount`}>
          <input id={`${id}-amount`} name="amount" className="input tabular" inputMode="decimal" defaultValue={moneyInputValue(deal.amount)} />
        </Field>
        <Field label="Expected close" htmlFor={`${id}-close`}>
          <input id={`${id}-close`} name="expectedCloseDate" type="date" className="input" defaultValue={deal.expectedCloseDate ?? ""} />
        </Field>
        <Field
          label="Stage"
          htmlFor={`${id}-stage`}
          hint={deal.status === "open" ? undefined : "A closed deal keeps the stage it closed in."}
        >
          <select id={`${id}-stage`} name="stageId" className="select" defaultValue={deal.stageId} key={deal.stageId} disabled={deal.status !== "open"}>
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.probability}%)
              </option>
            ))}
          </select>
          {deal.status !== "open" ? <input type="hidden" name="stageId" value={deal.stageId} /> : null}
        </Field>
        <Field label="Owner" htmlFor={`${id}-owner`}>
          <OwnerSelect id={`${id}-owner`} people={people} defaultId={deal.ownerId} />
        </Field>
        <Field label="Company" htmlFor={`${id}-company`}>
          <CompanyPicker id={`${id}-company`} companies={companies} defaultId={deal.clientId} />
        </Field>
        <Field label="Main contact" htmlFor={`${id}-contact`}>
          <select id={`${id}-contact`} name="contactId" className="select" defaultValue={deal.contactId ?? ""}>
            <option value="">No contact</option>
            {contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Source" htmlFor={`${id}-source`} className="sm:col-span-2">
          <SourceInput id={`${id}-source`} defaultValue={deal.source} />
        </Field>
      </div>
      <CustomFieldInputs defs={defs} values={deal.customValues} />
      <Field label="Notes" htmlFor={`${id}-notes`}>
        <textarea id={`${id}-notes`} name="notes" className="textarea" rows={4} maxLength={5000} defaultValue={deal.notes} />
      </Field>
    </ActionForm>
  );
}

/** One button per stage. Pressing one moves the deal there. */
export function StageSteps({ dealId, stages, current }: { dealId: string; stages: Stage[]; current: string }) {
  const { pending, result, run } = useServerAction();
  return (
    <div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Stage">
        {stages.map((stage) => {
          const active = stage.id === current;
          return (
            <button
              key={stage.id}
              type="button"
              disabled={pending || active}
              aria-pressed={active}
              onClick={() => run(() => moveDealAction(dealId, stage.id, null))}
              className={`h-9 rounded-lg border px-3 font-semibold transition-colors ${
                active
                  ? "border-brand-line bg-brand-soft text-ink"
                  : "border-line-strong bg-surface text-body hover:border-ink disabled:opacity-60"
              }`}
            >
              {stage.name}
              <span className="tabular ml-1.5 text-muted">{stage.probability}%</span>
            </button>
          );
        })}
      </div>
      {result.error ? (
        <p role="alert" className="alert alert-error mt-2">
          {result.error}
        </p>
      ) : null}
    </div>
  );
}

/** suggestKey("Website redesign") gives "WR"; one word gives its first three letters. */
function suggestKey(name: string): string {
  const words = name
    .toUpperCase()
    .replace(/[^A-Z\s]/g, "")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "";
  if (words.length === 1) return words[0].slice(0, 3);
  return words
    .slice(0, 4)
    .map((w) => w[0])
    .join("");
}

export function WinDealForm({ dealId, title, companyName }: { dealId: string; title: string; companyName: string | null }) {
  const id = useId();
  const [open, setOpen] = useState(true);
  const [key, setKey] = useState(suggestKey(title));
  if (!companyName) {
    return <p className="text-body">Add a company to this deal first, so there is a client to hand the work over to.</p>;
  }
  return (
    <ActionForm action={winDealAction} submitLabel="Mark as won" pendingLabel="Saving…" className="space-y-4">
      <input type="hidden" name="id" value={dealId} />
      <p className="text-body">
        {companyName} becomes a client. The deal value is copied to the project as its contract value.
      </p>
      <label className="flex items-center gap-2 font-semibold text-ink">
        <input type="checkbox" name="createProject" className="checkbox" checked={open} onChange={(e) => setOpen(e.target.checked)} />
        Open a project for this work
      </label>
      {open ? (
        <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
          <Field label="Project name" htmlFor={`${id}-name`}>
            <input
              id={`${id}-name`}
              name="projectName"
              className="input"
              maxLength={120}
              defaultValue={title}
              onChange={(e) => setKey(suggestKey(e.target.value))}
            />
          </Field>
          <Field label="Key" htmlFor={`${id}-key`}>
            <input
              id={`${id}-key`}
              name="projectKey"
              className="input uppercase"
              maxLength={6}
              value={key}
              onChange={(e) => setKey(e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))}
            />
          </Field>
          <Field label="Time budget in hours" htmlFor={`${id}-budget`} hint="Optional. Tracked time is shown against it.">
            <input id={`${id}-budget`} name="budgetHours" className="input tabular" inputMode="decimal" placeholder="120" />
          </Field>
          <Field label="Due" htmlFor={`${id}-due`}>
            <input id={`${id}-due`} name="dueDate" type="date" className="input" />
          </Field>
        </div>
      ) : null}
    </ActionForm>
  );
}

export function LoseDealForm({ dealId }: { dealId: string }) {
  const id = useId();
  return (
    <ActionForm action={loseDealAction} submitLabel="Mark as lost" submitClassName="btn btn-danger" className="space-y-3">
      <input type="hidden" name="id" value={dealId} />
      <Field label="Why was it lost?" htmlFor={`${id}-reason`} hint="Shown in the sales report, so patterns are easy to spot.">
        <input id={`${id}-reason`} name="reason" className="input" maxLength={300} list={`${id}-reasons`} placeholder="Price" />
        <datalist id={`${id}-reasons`}>
          {["Price", "Chose a competitor", "No budget", "Timing", "Went quiet", "Not a fit"].map((r) => (
            <option key={r} value={r} />
          ))}
        </datalist>
      </Field>
    </ActionForm>
  );
}

// Leads --------------------------------------------------------------------------

export type LeadFormData = {
  id: string;
  name: string;
  email: string;
  phone: string;
  companyName: string;
  source: string;
  message: string;
  ownerId: string | null;
  customValues: CustomValues;
};

export function LeadForm({ lead, people, defs }: { lead?: LeadFormData; people: Option[]; defs: CustomFieldDef[] }) {
  const id = useId();
  return (
    <ActionForm
      action={lead ? updateLeadAction : createLeadAction}
      submitLabel={lead ? "Save lead" : "Add lead"}
      resetOnSuccess={!lead}
      className="space-y-4"
    >
      {lead ? <input type="hidden" name="id" value={lead.id} /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor={`${id}-name`}>
          <input id={`${id}-name`} name="name" required maxLength={120} className="input" defaultValue={lead?.name} />
        </Field>
        <Field label="Company" htmlFor={`${id}-company`}>
          <input id={`${id}-company`} name="companyName" maxLength={120} className="input" defaultValue={lead?.companyName} />
        </Field>
        <Field label="Email" htmlFor={`${id}-email`}>
          <input id={`${id}-email`} name="email" type="email" maxLength={200} className="input" defaultValue={lead?.email} />
        </Field>
        <Field label="Phone" htmlFor={`${id}-phone`}>
          <input id={`${id}-phone`} name="phone" maxLength={40} className="input" defaultValue={lead?.phone} />
        </Field>
        <Field label="Source" htmlFor={`${id}-source`}>
          <SourceInput id={`${id}-source`} defaultValue={lead?.source} />
        </Field>
        <Field label="Owner" htmlFor={`${id}-owner`}>
          <OwnerSelect id={`${id}-owner`} people={people} defaultId={lead?.ownerId} />
        </Field>
      </div>
      <CustomFieldInputs defs={defs} values={lead?.customValues} />
      <Field label="What they asked for" htmlFor={`${id}-message`}>
        <textarea id={`${id}-message`} name="message" className="textarea" rows={3} maxLength={5000} defaultValue={lead?.message} />
      </Field>
    </ActionForm>
  );
}

export function ConvertLeadForm({
  lead,
  stages,
  companies,
  currency,
}: {
  lead: { id: string; name: string; companyName: string };
  stages: Stage[];
  companies: Company[];
  currency: string;
}) {
  const id = useId();
  const match = companies.find((c) => c.name.toLowerCase() === lead.companyName.trim().toLowerCase());
  const [company, setCompany] = useState(match ? match.id : lead.companyName.trim() ? NEW_COMPANY : "");
  const subject = lead.companyName.trim() || lead.name;
  return (
    <ActionForm action={convertLeadAction} submitLabel="Convert to deal" pendingLabel="Converting…" className="space-y-4">
      <input type="hidden" name="id" value={lead.id} />
      <p className="text-body">
        Creates a deal with {lead.name} as its contact. The lead stays on file, marked converted.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Deal name" htmlFor={`${id}-title`} className="sm:col-span-2">
          <input id={`${id}-title`} name="title" required maxLength={160} className="input" defaultValue={`${subject} enquiry`} />
        </Field>
        <Field label="Company" htmlFor={`${id}-company`}>
          <select
            id={`${id}-company`}
            className="select"
            name={company === NEW_COMPANY ? undefined : "clientId"}
            value={company}
            onChange={(e) => setCompany(e.target.value)}
          >
            <option value="">No company</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.lifecycle === "prospect" ? " (prospect)" : ""}
              </option>
            ))}
            <option value={NEW_COMPANY}>Add a new company…</option>
          </select>
          {company === NEW_COMPANY ? (
            <input
              name="newCompany"
              className="input mt-2"
              aria-label="New company name"
              maxLength={120}
              defaultValue={lead.companyName}
              placeholder="Company name"
            />
          ) : null}
        </Field>
        <Field label={`Value (${currency})`} htmlFor={`${id}-amount`} hint="A rough figure is fine. It can be changed later.">
          <input id={`${id}-amount`} name="amount" className="input tabular" inputMode="decimal" placeholder="5,000" />
        </Field>
        <Field label="Stage" htmlFor={`${id}-stage`}>
          <select id={`${id}-stage`} name="stageId" className="select" defaultValue={stages[0]?.id}>
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </ActionForm>
  );
}

export function DisqualifyLeadForm({ leadId }: { leadId: string }) {
  const id = useId();
  return (
    <ActionForm action={disqualifyLeadAction} submitLabel="Disqualify lead" submitClassName="btn btn-danger" className="space-y-3">
      <input type="hidden" name="id" value={leadId} />
      <Field label="Why is this not a fit?" htmlFor={`${id}-reason`}>
        <input id={`${id}-reason`} name="reason" className="input" maxLength={300} list={`${id}-reasons`} placeholder="Budget too small" />
        <datalist id={`${id}-reasons`}>
          {["Spam", "Budget too small", "Service we do not offer", "No reply", "Duplicate"].map((r) => (
            <option key={r} value={r} />
          ))}
        </datalist>
      </Field>
    </ActionForm>
  );
}

// Contacts and companies -------------------------------------------------------------

export type ContactFormData = {
  id: string;
  name: string;
  email: string;
  phone: string;
  jobTitle: string;
  notes: string;
  clientId: string | null;
  ownerId: string | null;
  customValues: CustomValues;
};

export function ContactForm({
  contact,
  companies,
  people,
  me,
  defs,
  defaultClientId,
}: {
  contact?: ContactFormData;
  companies: Company[];
  people: Option[];
  me: string;
  defs: CustomFieldDef[];
  defaultClientId?: string;
}) {
  const id = useId();
  return (
    <ActionForm
      action={contact ? updateContactAction : createContactAction}
      submitLabel={contact ? "Save contact" : "Add contact"}
      resetOnSuccess={!contact}
      className="space-y-4"
    >
      {contact ? <input type="hidden" name="id" value={contact.id} /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor={`${id}-name`}>
          <input id={`${id}-name`} name="name" required maxLength={120} className="input" defaultValue={contact?.name} />
        </Field>
        <Field label="Job title" htmlFor={`${id}-title`}>
          <input id={`${id}-title`} name="jobTitle" maxLength={120} className="input" defaultValue={contact?.jobTitle} />
        </Field>
        <Field label="Email" htmlFor={`${id}-email`}>
          <input id={`${id}-email`} name="email" type="email" maxLength={200} className="input" defaultValue={contact?.email} />
        </Field>
        <Field label="Phone" htmlFor={`${id}-phone`}>
          <input id={`${id}-phone`} name="phone" maxLength={40} className="input" defaultValue={contact?.phone} />
        </Field>
        <Field label="Company" htmlFor={`${id}-company`}>
          <CompanyPicker id={`${id}-company`} companies={companies} defaultId={contact ? contact.clientId : defaultClientId} />
        </Field>
        <Field label="Owner" htmlFor={`${id}-owner`}>
          <OwnerSelect id={`${id}-owner`} people={people} defaultId={contact ? contact.ownerId : me} />
        </Field>
      </div>
      <CustomFieldInputs defs={defs} values={contact?.customValues} />
      <Field label="Notes" htmlFor={`${id}-notes`}>
        <textarea id={`${id}-notes`} name="notes" className="textarea" rows={3} maxLength={5000} defaultValue={contact?.notes} />
      </Field>
    </ActionForm>
  );
}

export function ProspectForm() {
  const id = useId();
  return (
    <ActionForm action={createProspectAction} submitLabel="Add prospect" pendingLabel="Adding…" className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Company name" htmlFor={`${id}-name`} className="sm:col-span-2">
          <input id={`${id}-name`} name="name" required maxLength={120} className="input" />
        </Field>
        <Field label="Website" htmlFor={`${id}-website`}>
          <input id={`${id}-website`} name="website" maxLength={200} className="input" />
        </Field>
        <Field label="Phone" htmlFor={`${id}-phone`}>
          <input id={`${id}-phone`} name="phone" maxLength={40} className="input" />
        </Field>
      </div>
    </ActionForm>
  );
}

// Activities ------------------------------------------------------------------------

export function ActivityForm({
  targetType,
  targetId,
  people,
  me,
}: {
  targetType: "deal" | "lead" | "contact" | "client";
  targetId: string;
  people: Option[];
  me: string;
}) {
  const id = useId();
  const [type, setType] = useState<string>("note");
  const [due, setDue] = useState("");
  const planned = due !== "";
  return (
    <ActionForm
      action={async (state: FormState, data: FormData) => {
        const next = await addActivityAction(state, data);
        if (next.ok) setDue("");
        return next;
      }}
      submitLabel={planned ? "Add follow-up" : "Log it"}
      resetOnSuccess
      className="space-y-3"
    >
      <input type="hidden" name="targetType" value={targetType} />
      <input type="hidden" name="targetId" value={targetId} />
      <div className="grid gap-3 sm:grid-cols-[8.5rem_1fr]">
        <Field label="Type" htmlFor={`${id}-type`}>
          <select id={`${id}-type`} name="type" className="select" value={type} onChange={(e) => setType(e.target.value)}>
            {ACTIVITY_TYPES.map((t) => (
              <option key={t} value={t}>
                {ACTIVITY_LABEL[t]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Summary" htmlFor={`${id}-subject`}>
          <input
            id={`${id}-subject`}
            name="subject"
            required
            maxLength={200}
            className="input"
            placeholder={type === "todo" ? "Send the proposal" : "Talked through scope and budget"}
          />
        </Field>
      </div>
      <Field label="Details" htmlFor={`${id}-body`}>
        <textarea id={`${id}-body`} name="body" className="textarea" rows={2} maxLength={5000} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Follow up on"
          htmlFor={`${id}-due`}
          hint={planned ? "Stays open on the follow-ups list until it is ticked." : "Leave empty to log something that already happened."}
        >
          <input id={`${id}-due`} name="dueDate" type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
        {planned ? (
          <Field label="Who follows up" htmlFor={`${id}-owner`}>
            <OwnerSelect id={`${id}-owner`} people={people} defaultId={me} allowNone={false} />
          </Field>
        ) : null}
      </div>
    </ActionForm>
  );
}

/** The tick box on a follow-up. */
export function FollowUpToggle({ id, done, label }: { id: string; done: boolean; label: string }) {
  const { pending, run } = useServerAction();
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={done ? `Reopen: ${label}` : `Mark done: ${label}`}
      disabled={pending}
      onClick={() => run(() => setActivityDoneAction(id, !done))}
      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
        done ? "border-brand-line bg-brand text-brand-fg" : "border-line-strong bg-surface hover:border-ink"
      } ${pending ? "opacity-50" : ""}`}
    >
      {done ? <Check size={13} strokeWidth={3} aria-hidden /> : null}
    </button>
  );
}

export function DeleteActivityButton({ id, label }: { id: string; label: string }) {
  const [armed, setArmed] = useState(false);
  const { pending, result, run } = useServerAction();
  return (
    <span className="inline-flex items-center gap-2">
      {result.error ? (
        <span role="alert" className="text-[0.86rem] text-danger">
          {result.error}
        </span>
      ) : null}
      <button
        type="button"
        disabled={pending}
        aria-label={armed ? `Confirm delete: ${label}` : `Delete: ${label}`}
        onClick={() => (armed ? run(() => deleteActivityAction(id)) : setArmed(true))}
        onBlur={() => setArmed(false)}
        className={`inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[0.86rem] font-semibold ${
          armed ? "bg-danger-soft text-danger" : "text-faint hover:text-danger"
        }`}
      >
        <Trash2 size={14} aria-hidden />
        {armed ? "Delete?" : null}
      </button>
    </span>
  );
}

// Import ----------------------------------------------------------------------------

export function ImportForm({
  action,
  columns,
  noun,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  columns: string;
  noun: string;
}) {
  const id = useId();
  return (
    <ActionForm action={action} submitLabel={`Import ${noun}`} pendingLabel="Importing…" resetOnSuccess className="space-y-3">
      <Field
        label="CSV file"
        htmlFor={`${id}-file`}
        hint={`The first row holds the column names. Recognised columns: ${columns}. Only Name is required. Up to 2,000 rows and 500 KB.`}
      >
        <input id={`${id}-file`} name="file" type="file" accept=".csv,text/csv" required className="input h-auto py-1.5" />
      </Field>
    </ActionForm>
  );
}

// Settings ---------------------------------------------------------------------------

export function StageForm({ stage }: { stage?: { id: string; name: string; probability: number; color: string } }) {
  const id = useId();
  return (
    <ActionForm
      action={stage ? updateStageAction : addStageAction}
      submitLabel={stage ? "Save" : "Add stage"}
      submitClassName={stage ? "btn btn-secondary btn-sm" : "btn btn-primary"}
      resetOnSuccess={!stage}
      className="flex flex-wrap items-end gap-3"
    >
      {stage ? <input type="hidden" name="id" value={stage.id} /> : null}
      <Field label="Stage name" htmlFor={`${id}-name`} className="min-w-[12rem] flex-1">
        <input id={`${id}-name`} name="name" required maxLength={60} className="input" defaultValue={stage?.name} />
      </Field>
      <Field label="Chance of winning, %" htmlFor={`${id}-prob`} className="w-40">
        <input
          id={`${id}-prob`}
          name="probability"
          required
          className="input tabular"
          inputMode="numeric"
          maxLength={3}
          defaultValue={stage?.probability ?? 50}
        />
      </Field>
      <Field label="Colour" htmlFor={`${id}-color`} className="w-20">
        <input id={`${id}-color`} name="color" type="color" className="input px-1" defaultValue={stage?.color ?? "#8A8780"} />
      </Field>
    </ActionForm>
  );
}

export function CustomFieldForm({ field }: { field?: { id: string; label: string; type: string; options: string[] } }) {
  const id = useId();
  const [type, setType] = useState(field?.type ?? "text");
  return (
    <ActionForm
      action={field ? updateCustomFieldAction : addCustomFieldAction}
      submitLabel={field ? "Save" : "Add field"}
      submitClassName={field ? "btn btn-secondary btn-sm" : "btn btn-primary"}
      resetOnSuccess={!field}
      className="space-y-3"
    >
      {field ? <input type="hidden" name="id" value={field.id} /> : null}
      <div className="flex flex-wrap items-end gap-3">
        {field ? null : (
          <Field label="Add it to" htmlFor={`${id}-entity`} className="w-36">
            <select id={`${id}-entity`} name="entity" className="select">
              {CUSTOM_FIELD_ENTITIES.map((e) => (
                <option key={e} value={e}>
                  {CUSTOM_FIELD_ENTITY_LABEL[e]}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Field name" htmlFor={`${id}-label`} className="min-w-[12rem] flex-1">
          <input id={`${id}-label`} name="label" required maxLength={60} className="input" defaultValue={field?.label} placeholder="Service" />
        </Field>
        {field ? null : (
          <Field label="Kind" htmlFor={`${id}-type`} className="w-40">
            <select id={`${id}-type`} name="type" className="select" value={type} onChange={(e) => setType(e.target.value)}>
              {Object.entries(CUSTOM_FIELD_TYPE_LABEL).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
      {type === "select" ? (
        <Field label="Choices, separated by commas" htmlFor={`${id}-options`}>
          <input
            id={`${id}-options`}
            name="options"
            className="input"
            maxLength={4000}
            defaultValue={field?.options.join(", ")}
            placeholder="Website, SEO, Branding"
          />
        </Field>
      ) : null}
    </ActionForm>
  );
}

/** An on/off switch that runs a server action. */
export function Switch({ on, label, action }: { on: boolean; label: string; action: (next: boolean) => Promise<FormState> }) {
  const { pending, result, run } = useServerAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        disabled={pending}
        onClick={() => run(() => action(!on))}
        className={`relative h-6 w-11 rounded-full border transition-colors ${
          on ? "border-brand-line bg-brand" : "border-line-strong bg-canvas"
        } ${pending ? "opacity-60" : ""}`}
      >
        <span
          aria-hidden
          className={`absolute top-[2px] h-[18px] w-[18px] rounded-full bg-surface shadow-[0_1px_2px_rgba(17,17,17,0.35)] transition-[left] ${
            on ? "left-[22px]" : "left-[2px]"
          }`}
        />
      </button>
      {result.error ? (
        <span role="alert" className="text-[0.9rem] text-danger">
          {result.error}
        </span>
      ) : null}
    </span>
  );
}

export function LeadFormSwitch({ enabled }: { enabled: boolean }) {
  return <Switch on={enabled} label="Public enquiry form" action={setLeadFormEnabledAction} />;
}

export function SalesAccessSwitch({ userId, name, allowed }: { userId: string; name: string; allowed: boolean }) {
  return <Switch on={allowed} label={`Sales access for ${name}`} action={setSalesAccessAction.bind(null, userId)} />;
}
