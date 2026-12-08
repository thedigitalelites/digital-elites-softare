import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteChecklistAction, deleteCompensationAction } from "@/actions/people";
import { ConfirmButton } from "@/components/forms";
import {
  ChecklistItemToggle,
  CompensationForm,
  ContactDetailsForm,
  EmploymentForm,
  StartChecklistForm,
} from "@/components/people-forms";
import { Stat, StatRow } from "@/components/sales-ui";
import { Avatar, Editable } from "@/components/ui";
import { can } from "@/lib/access";
import { requireStaff } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { CHECKLIST_KIND_LABEL, EMPLOYMENT_LABEL, PAY_PERIOD_LABEL, halfDaysText, tenureText } from "@/lib/people";
import {
  getEmployee,
  getLeaveBalances,
  listChecklistTemplates,
  listChecklists,
  listCompensation,
  listStaffOptions,
} from "@/lib/people-data";
import { isUuid } from "@/lib/urls";
import { getToday, getWorkspace } from "@/lib/workspace";
import { Attachments } from "@/components/attachments";
import { CustomFieldsCard } from "@/components/custom-fields-card";
import { EmailHistory } from "@/components/email-history";

export const metadata: Metadata = { title: "Employee record" };

export default async function EmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireStaff();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [found, { today }, ws] = await Promise.all([getEmployee(user, id), getToday(), getWorkspace()]);
  if (!found) notFound();
  const { person, relationship } = found;
  const year = Number(today.slice(0, 4));
  const editsRecords = can(user, "employees", "edit");
  const editsPay = can(user, "pay", "edit");

  // Leave balances are for the person, their manager and roles that see everyone's leave. Checklists are
  // for the person and HR. Pay is for the person and roles that see pay, which need not include HR.
  const [balances, lists, pay, templates, staff] = await Promise.all([
    relationship.self || relationship.manager || relationship.leave ? getLeaveBalances(id, year) : null,
    relationship.self || relationship.hr ? listChecklists(user, id) : null,
    relationship.self || relationship.pay ? listCompensation(user, id) : null,
    editsRecords ? listChecklistTemplates() : [],
    relationship.hr ? listStaffOptions(user) : [],
  ]);
  const currency = ws?.currency ?? "USD";
  const tenure = found.private ? tenureText(found.private.startDate, today) : null;
  const subtitle = [person.jobTitle, person.department].filter(Boolean).join(", ");

  return (
    <div className="max-w-5xl">
      <p className="mb-2">
        <Link href="/people" className="link">
          People
        </Link>
      </p>
      <header className="mb-6 flex flex-wrap items-center gap-4">
        <Avatar id={person.id} name={person.name} size={48} />
        <div>
          <h1 className="page-title flex flex-wrap items-center gap-3">
            {person.name}
            {person.isActive ? null : <span className="chip">Left</span>}
          </h1>
          <p className="text-body">
            {subtitle || "No job title yet"}
            {relationship.self ? ". This is your record." : ""}
          </p>
        </div>
      </header>

      <StatRow>
        <Stat value={EMPLOYMENT_LABEL[person.employmentType]} label="employment" />
        <Stat
          value={
            person.managerId && person.managerName ? (
              <Link href={`/people/${person.managerId}`} className="hover:underline">
                {person.managerName}
              </Link>
            ) : (
              "Nobody"
            )
          }
          label="reports to"
        />
        {found.private ? (
          <Stat
            value={found.private.startDate ? formatDate(found.private.startDate, today) : "Not set"}
            label={tenure ? `started ${tenure.charAt(0).toLowerCase()}${tenure.slice(1)} ago` : "start date"}
          />
        ) : null}
      </StatRow>

      <section className="mb-10" aria-labelledby="emp-contact">
        <h2 id="emp-contact" className="section-title mb-3">
          Contact
        </h2>
        <dl className="mb-4 grid max-w-xl grid-cols-[8rem_1fr] gap-y-1.5">
          <dt className="text-muted">Work email</dt>
          <dd className="text-ink">{person.email}</dd>
          <dt className="text-muted">Phone</dt>
          <dd className="tabular text-ink">{person.phone || <span className="text-faint">Not set</span>}</dd>
        </dl>
        {found.private ? (
          <details className="rounded-xl border border-line-strong" open={relationship.self}>
            <summary className="cursor-pointer px-4 py-3 font-bold text-ink">
              {relationship.self ? "Update my contact details" : "Private contact details"}
            </summary>
            <div className="max-w-2xl border-t border-line px-4 py-4">
              <p className="hint mb-3">Apart from the phone number, these are seen only by you and by HR.</p>
              <ContactDetailsForm
                userId={person.id}
                details={{
                  phone: person.phone,
                  personalEmail: found.private.personalEmail,
                  address: found.private.address,
                  emergencyName: found.private.emergencyName,
                  emergencyPhone: found.private.emergencyPhone,
                }}
              />
            </div>
          </details>
        ) : null}
      </section>

      {relationship.hr && found.private ? (
        <section className="mb-10" aria-labelledby="emp-employment">
          <h2 id="emp-employment" className="section-title mb-3">
            Employment
          </h2>
          <Editable when={editsRecords}>
          <EmploymentForm
            person={{
              id: person.id,
              jobTitle: person.jobTitle,
              department: person.department,
              employmentType: person.employmentType,
              startDate: found.private.startDate,
              endDate: found.private.endDate,
              managerId: person.managerId,
              hrNotes: found.hrNotes ?? "",
            }}
            staff={staff}
          />
          </Editable>
        </section>
      ) : null}

      {relationship.hr ? (
        <section className="mb-10 max-w-3xl" aria-labelledby="emp-files">
          <h2 id="emp-files" className="section-title">
            Files
          </h2>
          <p className="hint mb-2">Contracts, signed forms and similar documents. Only people whose role manages employee records can open these.</p>
          <Attachments user={user} entity="employee" entityId={person.id} />
          <EmailHistory userIds={[person.id]} title={`Email the suite sent to ${person.name}`} />
        </section>
      ) : null}

      {relationship.hr ? (
        <div className="mb-10 max-w-3xl empty:hidden">
          <CustomFieldsCard user={user} entity="employee" recordId={person.id} title="More about this person" />
        </div>
      ) : null}

      {balances ? (
        <section className="mb-10" aria-labelledby="emp-leave">
          <h2 id="emp-leave" className="section-title">
            Leave in {year}
          </h2>
          <p className="hint mb-2">
            {relationship.self ? (
              <>
                Request time off on the{" "}
                <Link href="/leave" className="link">
                  Time off
                </Link>{" "}
                page.
              </>
            ) : (
              "Counted in working days. Leave belongs to the year it starts in."
            )}
          </p>
          <table className="table max-w-2xl">
            <thead>
              <tr>
                <th>Kind</th>
                <th className="text-right">Allowance</th>
                <th className="text-right">Taken or booked</th>
                <th className="text-right">Waiting</th>
                <th className="text-right">Left</th>
              </tr>
            </thead>
            <tbody>
              {balances.map((b) => (
                <tr key={b.id}>
                  <td className="font-semibold text-ink">{b.name}</td>
                  <td className="tabular text-right">{b.allowance > 0 ? halfDaysText(b.allowance) : <span className="text-faint">No limit</span>}</td>
                  <td className="tabular text-right">{halfDaysText(b.approved)}</td>
                  <td className="tabular text-right">{b.pending > 0 ? halfDaysText(b.pending) : <span className="text-faint">None</span>}</td>
                  <td className={`tabular text-right font-semibold ${b.remaining !== null && b.remaining < 0 ? "text-danger" : "text-ink"}`}>
                    {b.remaining === null ? <span className="font-normal text-faint">No limit</span> : halfDaysText(b.remaining)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {lists ? (
        <section className="mb-10" aria-labelledby="emp-checklists">
          <h2 id="emp-checklists" className="section-title mb-3">
            Checklists
          </h2>
          {lists.length === 0 ? <p className="mb-4 text-muted">No checklists have been started.</p> : null}
          {lists.map((list) => {
            const done = list.items.filter((i) => i.doneAt).length;
            return (
              <div key={list.id} className="mb-5 max-w-2xl rounded-xl border border-line-strong p-4">
                <div className="mb-2 flex flex-wrap items-center gap-3">
                  <h3 className="font-bold text-ink">{list.name}</h3>
                  <span className="chip">{CHECKLIST_KIND_LABEL[list.kind]}</span>
                  <span className="tabular text-muted">
                    {done} of {list.items.length} done
                  </span>
                  {editsRecords ? (
                    <span className="ml-auto">
                      <ConfirmButton action={deleteChecklistAction.bind(null, list.id)} label="Delete" confirmLabel="Confirm delete" className="btn btn-ghost btn-sm text-danger" />
                    </span>
                  ) : null}
                </div>
                <ul className="space-y-2">
                  {list.items.map((item) => (
                    <li key={item.id} className="flex items-start gap-2.5">
                      <span className="mt-0.5">
                        <ChecklistItemToggle id={item.id} done={item.doneAt !== null} label={item.label} />
                      </span>
                      <span className={item.doneAt ? "text-muted line-through" : "text-ink"}>{item.label}</span>
                      {item.doneAt && item.doneByName ? <span className="text-[0.9rem] text-muted">{item.doneByName}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          {editsRecords ? <StartChecklistForm userId={person.id} templates={templates} /> : null}
        </section>
      ) : null}

      {pay ? (
        <section className="mb-10" aria-labelledby="emp-pay">
          <h2 id="emp-pay" className="section-title">
            Pay
          </h2>
          <p className="hint mb-2">Seen only by {relationship.self ? "you" : person.name} and by roles that include pay. Each record applies from its date until the next one.</p>
          {pay.length === 0 ? (
            <p className="mb-4 text-muted">No pay records yet.</p>
          ) : (
            <table className="table mb-4 max-w-2xl">
              <thead>
                <tr>
                  <th>From</th>
                  <th className="text-right">Pay</th>
                  <th>Note</th>
                  {editsPay ? <th /> : null}
                </tr>
              </thead>
              <tbody>
                {pay.map((p, i) => (
                  <tr key={p.id}>
                    <td className="tabular">
                      {formatDate(p.effectiveDate, today)}
                      {i === 0 && p.effectiveDate <= today ? <span className="chip ml-2 bg-brand-soft text-ink">Current</span> : null}
                    </td>
                    <td className="tabular text-right font-semibold text-ink">
                      {formatMoney(p.amount, currency)} <span className="font-normal text-muted">{PAY_PERIOD_LABEL[p.period]}</span>
                    </td>
                    <td>{p.note || <span className="text-faint">None</span>}</td>
                    {editsPay ? (
                      <td className="text-right">
                        <ConfirmButton action={deleteCompensationAction.bind(null, p.id)} label="Delete" confirmLabel="Confirm" className="btn btn-ghost btn-sm text-danger" />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {editsPay ? (
            <details className="max-w-3xl rounded-xl border border-line-strong">
              <summary className="cursor-pointer px-4 py-3 font-bold text-ink">Add a pay record</summary>
              <div className="border-t border-line px-4 py-4">
                <CompensationForm userId={person.id} today={today} currency={currency} />
              </div>
            </details>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
