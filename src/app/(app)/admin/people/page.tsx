import type { Metadata } from "next";
import { deleteHolidayAction, setChecklistTemplateArchivedAction, setLeaveTypeArchivedAction } from "@/actions/people";
import { ActionButton, ConfirmButton } from "@/components/forms";
import { ChecklistTemplateForm, HolidayForm, LeaveTypeForm, WeekendForm } from "@/components/people-forms";
import { Editable, PageHeader, ViewOnlyNote } from "@/components/ui";
import { requireCan } from "@/lib/auth";
import { addDays, formatDate } from "@/lib/format";
import { CHECKLIST_KIND_LABEL } from "@/lib/people";
import { listChecklistTemplates, listHolidays, listLeaveTypes } from "@/lib/people-data";
import { getToday, getWorkspace } from "@/lib/workspace";
import { can } from "@/lib/access";

export const metadata: Metadata = { title: "People settings" };

export default async function PeopleSettingsPage() {
  const user = await requireCan("settings");
  const { today } = await getToday();
  const [types, days, templates, ws] = await Promise.all([
    listLeaveTypes({ includeArchived: true }),
    listHolidays(addDays(today, -30), addDays(today, 730)),
    listChecklistTemplates({ includeArchived: true }),
    getWorkspace(),
  ]);

  return (
    <div className="max-w-4xl">
      {can(user, "settings", "edit") ? null : <ViewOnlyNote what="these settings" />}
      <Editable when={can(user, "settings", "edit")}>
      <PageHeader title="People settings" description="The kinds of leave you offer, the days nobody works, and the checklists for people joining and leaving." />

      <section className="mb-12" aria-labelledby="ps-leave">
        <h2 id="ps-leave" className="section-title">
          Kinds of leave
        </h2>
        <p className="hint mb-3">The yearly allowance is in working days, and half days are allowed. Leave it empty for leave with no fixed limit.</p>
        <ul className="mb-5 divide-y divide-line border-y border-line">
          {types.map((type) => (
            <li key={type.id} className="flex flex-wrap items-end gap-3 py-3">
              {type.archivedAt ? (
                <p className="min-w-0 flex-1 text-muted">
                  {type.name} <span className="chip ml-1">Archived</span>
                </p>
              ) : (
                <div className="min-w-0 flex-1">
                  <LeaveTypeForm type={{ id: type.id, name: type.name, allowance: type.allowance, paid: type.paid }} />
                </div>
              )}
              <div className="pb-0.5">
                {type.archivedAt ? (
                  <ActionButton action={setLeaveTypeArchivedAction.bind(null, type.id, false)}>Restore</ActionButton>
                ) : (
                  <ConfirmButton action={setLeaveTypeArchivedAction.bind(null, type.id, true)} label="Archive" confirmLabel="Confirm archive" className="btn btn-ghost btn-sm text-danger" />
                )}
              </div>
            </li>
          ))}
        </ul>
        <div className="rounded-xl border border-line-strong p-4">
          <h3 className="mb-3 font-bold text-ink">Add a kind of leave</h3>
          <LeaveTypeForm />
        </div>
      </section>

      <section className="mb-12" aria-labelledby="ps-week">
        <h2 id="ps-week" className="section-title">
          Working week and public holidays
        </h2>
        <p className="hint mb-3">Leave is not counted on these days, so a week off costs five days of allowance, not seven.</p>
        <div className="mb-5 rounded-xl border border-line-strong p-4">
          <WeekendForm days={ws?.weekendDays ?? [0, 6]} />
        </div>
        {days.length > 0 ? (
          <ul className="mb-4 max-w-xl divide-y divide-line border-y border-line">
            {days.map((d) => (
              <li key={d.id} className="flex items-center gap-4 py-2">
                <span className="tabular w-32 font-semibold text-ink">{formatDate(d.day, today)}</span>
                <span className="flex-1 text-body">{d.name}</span>
                <ConfirmButton action={deleteHolidayAction.bind(null, d.id)} label="Remove" confirmLabel="Confirm" className="btn btn-ghost btn-sm text-danger" />
              </li>
            ))}
          </ul>
        ) : (
          <p className="mb-4 text-muted">No public holidays added yet.</p>
        )}
        <HolidayForm />
      </section>

      <section aria-labelledby="ps-checklists">
        <h2 id="ps-checklists" className="section-title">
          Checklists
        </h2>
        <p className="hint mb-3">
          Steps to follow when someone joins or leaves. Start one for a person from their record; changing a checklist here does not
          alter ones already started.
        </p>
        {templates.map((t) => (
          <details key={t.id} className="mb-3 rounded-xl border border-line-strong">
            <summary className="cursor-pointer px-4 py-3 font-bold text-ink">
              {t.name}
              <span className="ml-2 font-normal text-muted">
                {CHECKLIST_KIND_LABEL[t.kind]}, {t.items.length} {t.items.length === 1 ? "step" : "steps"}
                {t.archivedAt ? ", archived" : ""}
              </span>
            </summary>
            <div className="border-t border-line px-4 py-4">
              <ChecklistTemplateForm template={{ id: t.id, name: t.name, kind: t.kind, items: t.items }} />
              <div className="mt-4">
                {t.archivedAt ? (
                  <ActionButton action={setChecklistTemplateArchivedAction.bind(null, t.id, false)}>Restore</ActionButton>
                ) : (
                  <ConfirmButton action={setChecklistTemplateArchivedAction.bind(null, t.id, true)} label="Archive" confirmLabel="Confirm archive" className="btn btn-ghost btn-sm text-danger" />
                )}
              </div>
            </div>
          </details>
        ))}
        <div className="mt-4 rounded-xl border border-line-strong p-4">
          <h3 className="mb-3 font-bold text-ink">Add a checklist</h3>
          <ChecklistTemplateForm />
        </div>
      </section>
      </Editable>
    </div>
  );
}
