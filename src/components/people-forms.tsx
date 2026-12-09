"use client";

import { Check } from "lucide-react";
import { useId, useState } from "react";
import { setPeopleAccessAction } from "@/actions/admin";
import {
  addCompensationAction,
  addHolidayAction,
  checkInAction,
  checkOutAction,
  correctAttendanceAction,
  decideLeaveAction,
  requestLeaveAction,
  saveChecklistTemplateAction,
  saveLeaveTypeAction,
  setWeekendAction,
  startChecklistAction,
  toggleChecklistItemAction,
  updateContactDetailsAction,
  updateEmploymentAction,
} from "@/actions/people";
import type { ChecklistKind, EmploymentType } from "@/db/schema";
import {
  CHECKLIST_KINDS,
  CHECKLIST_KIND_LABEL,
  EMPLOYMENT_LABEL,
  EMPLOYMENT_TYPES,
  PAY_PERIODS,
  PAY_PERIOD_LABEL,
  WEEKDAYS,
  allowanceText,
} from "@/lib/people";
import { ActionForm, useServerAction } from "./forms";
import { Field, Switch } from "./sales-forms";

type Option = { id: string; name: string };

// Records --------------------------------------------------------------------------

export function EmploymentForm({
  person,
  staff,
}: {
  person: {
    id: string;
    jobTitle: string;
    department: string;
    employmentType: EmploymentType;
    startDate: string | null;
    endDate: string | null;
    managerId: string | null;
    hrNotes: string;
  };
  staff: Option[];
}) {
  const id = useId();
  return (
    <ActionForm action={updateEmploymentAction} submitLabel="Save employment details" className="space-y-4">
      <input type="hidden" name="userId" value={person.id} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Job title" htmlFor={`${id}-title`}>
          <input id={`${id}-title`} name="jobTitle" className="input" maxLength={120} defaultValue={person.jobTitle} />
        </Field>
        <Field label="Department" htmlFor={`${id}-dept`}>
          <input id={`${id}-dept`} name="department" className="input" maxLength={80} defaultValue={person.department} />
        </Field>
        <Field label="Employment" htmlFor={`${id}-type`}>
          <select id={`${id}-type`} name="employmentType" className="select" defaultValue={person.employmentType}>
            {EMPLOYMENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {EMPLOYMENT_LABEL[t]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Manager" htmlFor={`${id}-manager`} hint="Approves this person's leave.">
          <select id={`${id}-manager`} name="managerId" className="select" defaultValue={person.managerId ?? ""}>
            <option value="">No manager</option>
            {staff
              .filter((s) => s.id !== person.id)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
          </select>
        </Field>
        <Field label="Start date" htmlFor={`${id}-start`}>
          <input id={`${id}-start`} name="startDate" type="date" className="input" defaultValue={person.startDate ?? ""} />
        </Field>
        <Field label="End date" htmlFor={`${id}-end`} hint="Only when the person is leaving.">
          <input id={`${id}-end`} name="endDate" type="date" className="input" defaultValue={person.endDate ?? ""} />
        </Field>
      </div>
      <Field label="HR notes" htmlFor={`${id}-notes`} hint="Seen only by people with People access, never by the employee.">
        <textarea id={`${id}-notes`} name="hrNotes" className="textarea" rows={3} maxLength={5000} defaultValue={person.hrNotes} />
      </Field>
    </ActionForm>
  );
}

export function ContactDetailsForm({
  userId,
  details,
}: {
  userId: string;
  details: { phone: string; personalEmail: string; address: string; emergencyName: string; emergencyPhone: string };
}) {
  const id = useId();
  return (
    <ActionForm action={updateContactDetailsAction} submitLabel="Save contact details" className="space-y-4">
      <input type="hidden" name="userId" value={userId} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Phone" htmlFor={`${id}-phone`} hint="Shown to the team in the directory.">
          <input id={`${id}-phone`} name="phone" className="input" maxLength={40} defaultValue={details.phone} />
        </Field>
        <Field label="Personal email" htmlFor={`${id}-email`}>
          <input id={`${id}-email`} name="personalEmail" type="email" className="input" maxLength={200} defaultValue={details.personalEmail} />
        </Field>
        <Field label="Home address" htmlFor={`${id}-address`} className="sm:col-span-2">
          <textarea id={`${id}-address`} name="address" className="textarea" rows={2} maxLength={500} defaultValue={details.address} />
        </Field>
        <Field label="Emergency contact" htmlFor={`${id}-ename`}>
          <input id={`${id}-ename`} name="emergencyName" className="input" maxLength={120} defaultValue={details.emergencyName} placeholder="Name and relationship" />
        </Field>
        <Field label="Emergency phone" htmlFor={`${id}-ephone`}>
          <input id={`${id}-ephone`} name="emergencyPhone" className="input" maxLength={40} defaultValue={details.emergencyPhone} />
        </Field>
      </div>
    </ActionForm>
  );
}

// Leave ----------------------------------------------------------------------------

export function LeaveRequestForm({ types, today }: { types: { id: string; name: string }[]; today: string }) {
  const id = useId();
  const [halfDay, setHalfDay] = useState(false);
  const [start, setStart] = useState(today);
  return (
    <ActionForm action={requestLeaveAction} submitLabel="Send request" resetOnSuccess className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Kind of leave" htmlFor={`${id}-type`}>
          <select id={`${id}-type`} name="typeId" className="select">
            {types.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={halfDay ? "Day" : "First day"} htmlFor={`${id}-start`}>
          <input id={`${id}-start`} name="startDate" type="date" className="input" required value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
        {halfDay ? null : (
          <Field label="Last day" htmlFor={`${id}-end`} hint="Weekends and public holidays inside the dates are not counted.">
            <input id={`${id}-end`} name="endDate" type="date" className="input" min={start} defaultValue={start} key={start} />
          </Field>
        )}
      </div>
      <label className="flex items-center gap-2 font-semibold text-ink">
        <input type="checkbox" name="halfDay" className="checkbox" checked={halfDay} onChange={(e) => setHalfDay(e.target.checked)} />
        Half a day only
      </label>
      <Field label="Note for your manager" htmlFor={`${id}-reason`} hint="Optional.">
        <input id={`${id}-reason`} name="reason" className="input" maxLength={500} />
      </Field>
    </ActionForm>
  );
}

/** Approve with one press, or reject with a reason. */
export function LeaveDecision({ id, who }: { id: string; who: string }) {
  const [rejecting, setRejecting] = useState(false);
  if (rejecting) {
    return (
      <ActionForm action={decideLeaveAction} submitLabel="Reject" submitClassName="btn btn-danger btn-sm" className="flex flex-wrap items-end justify-end gap-2">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="decision" value="rejected" />
        <input name="note" className="input h-8 w-56" maxLength={300} placeholder="Reason" aria-label={`Reason for rejecting ${who}'s leave`} autoFocus />
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRejecting(false)}>
          Cancel
        </button>
      </ActionForm>
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      <ActionForm action={decideLeaveAction} submitLabel="Approve" submitClassName="btn btn-primary btn-sm" className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="decision" value="approved" />
      </ActionForm>
      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRejecting(true)}>
        Reject
      </button>
    </div>
  );
}

export function LeaveTypeForm({ type }: { type?: { id: string; name: string; allowance: number; paid: boolean } }) {
  const id = useId();
  return (
    <ActionForm
      action={saveLeaveTypeAction}
      submitLabel={type ? "Save" : "Add leave type"}
      submitClassName={type ? "btn btn-secondary btn-sm" : "btn btn-primary"}
      resetOnSuccess={!type}
      className="flex flex-wrap items-end gap-3"
    >
      {type ? <input type="hidden" name="id" value={type.id} /> : null}
      <Field label="Name" htmlFor={`${id}-name`} className="min-w-[12rem] flex-1">
        <input id={`${id}-name`} name="name" className="input" maxLength={60} required defaultValue={type?.name} />
      </Field>
      <Field label="Days a year" htmlFor={`${id}-allowance`} className="w-32">
        <input
          id={`${id}-allowance`}
          name="allowance"
          className="input tabular"
          inputMode="decimal"
          defaultValue={type && type.allowance > 0 ? allowanceText(type.allowance) : ""}
          placeholder="No limit"
        />
      </Field>
      <label className="flex h-10 items-center gap-2 font-semibold text-ink">
        <input type="checkbox" name="paid" className="checkbox" defaultChecked={type ? type.paid : true} />
        Paid
      </label>
    </ActionForm>
  );
}

export function HolidayForm() {
  const id = useId();
  return (
    <ActionForm action={addHolidayAction} submitLabel="Add holiday" resetOnSuccess className="flex flex-wrap items-end gap-3">
      <Field label="Date" htmlFor={`${id}-day`} className="w-44">
        <input id={`${id}-day`} name="day" type="date" className="input" required />
      </Field>
      <Field label="Name" htmlFor={`${id}-name`} className="min-w-[12rem] flex-1">
        <input id={`${id}-name`} name="name" className="input" maxLength={80} required placeholder="New Year's Day" />
      </Field>
    </ActionForm>
  );
}

export function WeekendForm({ days }: { days: number[] }) {
  return (
    <ActionForm action={setWeekendAction} submitLabel="Save working week" className="space-y-3">
      <fieldset>
        <legend className="label">Days that are not working days</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {WEEKDAYS.map((name, day) => (
            <label key={name} className="flex items-center gap-2 text-ink">
              <input type="checkbox" name="weekend" value={day} className="checkbox" defaultChecked={days.includes(day)} />
              {name}
            </label>
          ))}
        </div>
      </fieldset>
    </ActionForm>
  );
}

// Attendance -----------------------------------------------------------------------

export function CheckInButton({ checkedIn }: { checkedIn: boolean }) {
  const { pending, result, run } = useServerAction();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" disabled={pending} className={checkedIn ? "btn btn-secondary" : "btn btn-primary"} onClick={() => run(checkedIn ? checkOutAction : checkInAction)}>
        {checkedIn ? "Check out" : "Check in"}
      </button>
      {result.error ? (
        <span role="alert" className="text-danger">
          {result.error}
        </span>
      ) : null}
    </div>
  );
}

export function AttendanceCorrectForm({ id, day }: { id: string; day: string }) {
  return (
    <ActionForm action={correctAttendanceAction} submitLabel="Set" submitClassName="btn btn-secondary btn-sm" className="flex flex-wrap items-center justify-end gap-2">
      <input type="hidden" name="id" value={id} />
      <input name="hours" className="input tabular h-8 w-20" inputMode="decimal" placeholder="Hours" aria-label={`Hours worked on ${day}`} />
    </ActionForm>
  );
}

// Checklists -----------------------------------------------------------------------

export function ChecklistTemplateForm({ template }: { template?: { id: string; name: string; kind: ChecklistKind; items: string[] } }) {
  const id = useId();
  return (
    <ActionForm action={saveChecklistTemplateAction} submitLabel={template ? "Save checklist" : "Add checklist"} resetOnSuccess={!template} className="space-y-3">
      {template ? <input type="hidden" name="id" value={template.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <Field label="Name" htmlFor={`${id}-name`}>
          <input id={`${id}-name`} name="name" className="input" maxLength={80} required defaultValue={template?.name} placeholder="New starter" />
        </Field>
        <Field label="Used for" htmlFor={`${id}-kind`}>
          <select id={`${id}-kind`} name="kind" className="select" defaultValue={template?.kind ?? "onboarding"}>
            {CHECKLIST_KINDS.map((k) => (
              <option key={k} value={k}>
                {CHECKLIST_KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Steps, one per line" htmlFor={`${id}-items`}>
        <textarea id={`${id}-items`} name="items" className="textarea" rows={5} maxLength={8000} required defaultValue={template?.items.join("\n")} />
      </Field>
    </ActionForm>
  );
}

export function StartChecklistForm({ userId, templates }: { userId: string; templates: { id: string; name: string; kind: ChecklistKind }[] }) {
  const id = useId();
  if (templates.length === 0) return <p className="text-muted">Add a checklist in People settings first.</p>;
  return (
    <ActionForm action={startChecklistAction} submitLabel="Start checklist" className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="userId" value={userId} />
      <Field label="Checklist" htmlFor={`${id}-template`} className="min-w-[14rem]">
        <select id={`${id}-template`} name="templateId" className="select">
          {templates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({CHECKLIST_KIND_LABEL[t.kind].toLowerCase()})
            </option>
          ))}
        </select>
      </Field>
    </ActionForm>
  );
}

export function ChecklistItemToggle({ id, done, label, disabled }: { id: string; done: boolean; label: string; disabled?: boolean }) {
  const { pending, run } = useServerAction();
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={label}
      disabled={pending || disabled}
      onClick={() => run(() => toggleChecklistItemAction(id, !done))}
      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
        done ? "border-brand-line bg-brand text-brand-fg" : "border-line-strong bg-surface hover:border-ink"
      } ${pending ? "opacity-50" : ""}`}
    >
      {done ? <Check size={13} strokeWidth={3} aria-hidden /> : null}
    </button>
  );
}

// Pay and access ---------------------------------------------------------------------

export function CompensationForm({ userId, today, currency }: { userId: string; today: string; currency: string }) {
  const id = useId();
  return (
    <ActionForm action={addCompensationAction} submitLabel="Add pay record" resetOnSuccess className="space-y-3">
      <input type="hidden" name="userId" value={userId} />
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label={`Pay (${currency})`} htmlFor={`${id}-amount`}>
          <input id={`${id}-amount`} name="amount" className="input tabular" inputMode="decimal" required />
        </Field>
        <Field label="Paid" htmlFor={`${id}-period`}>
          <select id={`${id}-period`} name="period" className="select">
            {PAY_PERIODS.map((p) => (
              <option key={p} value={p}>
                {PAY_PERIOD_LABEL[p]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="From" htmlFor={`${id}-date`}>
          <input id={`${id}-date`} name="effectiveDate" type="date" className="input" defaultValue={today} required />
        </Field>
        <Field label="Note" htmlFor={`${id}-note`}>
          <input id={`${id}-note`} name="note" className="input" maxLength={300} placeholder="Annual review" />
        </Field>
      </div>
    </ActionForm>
  );
}

export function PeopleAccessSwitch({ userId, name, allowed }: { userId: string; name: string; allowed: boolean }) {
  return <Switch on={allowed} label={`People access for ${name}`} action={setPeopleAccessAction.bind(null, userId)} />;
}
