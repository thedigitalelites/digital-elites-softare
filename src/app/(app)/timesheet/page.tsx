import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { deleteTimeEntryAction } from "@/actions/time";
import { ConfirmButton } from "@/components/forms";
import { LogTimeForm } from "@/components/task-controls";
import { TimesheetStatus } from "@/components/timesheet-forms";
import { Editable, EmptyState, PageHeader } from "@/components/ui";
import { can } from "@/lib/access";
import { requireCan } from "@/lib/auth";
import { getTimesheet, listProjects, listStaff } from "@/lib/data";
import { addDays, formatDate, formatMinutes, formatWeekday, isIsoDate, startOfWeek, weekDates } from "@/lib/format";
import { isUuid, one, taskHref, type SearchParams } from "@/lib/urls";
import { approvesTimesheets, getSheetView, listSheetsToApprove } from "@/lib/timesheet-data";
import { isSheetStatus, sheetLocked } from "@/lib/timesheets";
import { getToday } from "@/lib/workspace";

export const metadata: Metadata = { title: "Timesheet" };

type Row = { key: string; label: string; sub: string; href: string; perDay: number[]; total: number };

export default async function TimesheetPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireCan("projects");
  const sp = await searchParams;
  const { today, weekStartsOn } = await getToday();
  const requestedWeek = one(sp.week);
  const weekStart = startOfWeek(isIsoDate(requestedWeek) ? requestedWeek : today, weekStartsOn);
  // Seeing and correcting other people's time goes with deleting in Projects.
  const admin = can(user, "projects", "delete");
  const logs = can(user, "projects", "edit");
  const requestedUser = one(sp.user);
  const personId = admin && isUuid(requestedUser) ? requestedUser : user.id;
  const own = personId === user.id;

  const [entries, staff, projects, sheetRow, waiting] = await Promise.all([
    getTimesheet(personId, weekStart),
    admin ? listStaff() : Promise.resolve([]),
    own ? listProjects(user) : Promise.resolve([]),
    getSheetView(personId, weekStart),
    listSheetsToApprove(user),
  ]);
  const sheet = sheetRow && isSheetStatus(sheetRow.status) ? { id: sheetRow.id, status: sheetRow.status, note: sheetRow.note, decidedByName: sheetRow.decidedByName } : null;
  const locked = sheetLocked(sheet?.status);

  const days = weekDates(weekStart);
  const rows = new Map<string, Row>();
  const dayTotals = days.map(() => 0);
  for (const e of entries) {
    const key = e.taskId ?? `project:${e.projectId}`;
    const row =
      rows.get(key) ??
      ({
        key,
        label: e.taskTitle ?? "Project time, no task",
        sub: e.taskNumber ? `${e.projectKey}-${e.taskNumber}, ${e.projectName}` : e.projectName,
        href: e.taskId ? taskHref(e.projectId, e.taskId) : `/projects/${e.projectId}`,
        perDay: days.map(() => 0),
        total: 0,
      } satisfies Row);
    const index = days.indexOf(e.workDate);
    if (index >= 0) {
      row.perDay[index] += e.minutes;
      dayTotals[index] += e.minutes;
    }
    row.total += e.minutes;
    rows.set(key, row);
  }
  const weekTotal = dayTotals.reduce((a, b) => a + b, 0);
  const billable = entries.filter((e) => e.billable).reduce((sum, e) => sum + e.minutes, 0);
  const person = staff.find((s) => s.id === personId);
  const link = (week: string) => `/timesheet?week=${week}${own ? "" : `&user=${personId}`}`;

  return (
    <>
      <PageHeader
        title="Timesheet"
        description={`${own ? "Your" : `${person?.name ?? "This person"}'s`} time for the week of ${formatDate(weekStart, today)} to ${formatDate(addDays(weekStart, 6), today)}.`}
      >
        <Link href={link(addDays(weekStart, -7))} className="btn btn-secondary px-2" aria-label="Previous week">
          <ChevronLeft size={16} aria-hidden />
        </Link>
        <Link href={link(addDays(weekStart, 7))} className="btn btn-secondary px-2" aria-label="Next week">
          <ChevronRight size={16} aria-hidden />
        </Link>
        <Link href={own ? "/timesheet" : `/timesheet?user=${personId}`} className="btn btn-ghost">
          This week
        </Link>
      </PageHeader>

      {admin ? (
        <Form action="/timesheet" className="mb-5 flex flex-wrap items-end gap-2">
          <input type="hidden" name="week" value={weekStart} />
          <label>
            <span className="label">Team member</span>
            <select name="user" defaultValue={personId} className="select h-8 w-56">
              {staff.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.id === user.id ? `${s.name} (you)` : s.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn btn-secondary btn-sm">
            Show timesheet
          </button>
        </Form>
      ) : null}

      {waiting.length > 0 ? (
        <section className="mb-6 max-w-3xl" aria-label={`Timesheets waiting for approval, ${waiting.length}`} data-sheets-to-approve>
          <h2 className="section-title border-b border-line-strong pb-2">
            Waiting for your approval <span className="tabular font-semibold text-muted">{waiting.length}</span>
          </h2>
          <ul>
            {waiting.map((w) => (
              <li key={w.id} className="flex items-center gap-3 border-b border-line py-2">
                <Link href={`/timesheet?week=${w.weekStart}&user=${w.userId}`} className="min-w-0 flex-1 truncate font-semibold text-ink hover:underline">
                  {w.name}
                </Link>
                <span className="text-muted">Week of {formatDate(w.weekStart, today)}</span>
                <span className="tabular w-20 text-right font-bold text-ink">{formatMinutes(w.minutes)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <TimesheetStatus
        weekStart={weekStart}
        sheet={sheet}
        own={own}
        canSubmit={logs && weekStart <= today}
        canDecide={approvesTimesheets(user)}
        personName={person?.name ?? "This person"}
      />

      {rows.size === 0 ? (
        <EmptyState title="No time this week">
          {own ? "Start a timer from any task, or add time by hand below." : "Nothing was tracked in this week."}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="table min-w-[52rem]">
            <thead>
              <tr>
                <th>Task</th>
                {days.map((d) => (
                  <th key={d} className={`w-20 text-right ${d === today ? "text-ink" : ""}`}>
                    {formatWeekday(d)} <span className="tabular">{Number(d.slice(8))}</span>
                  </th>
                ))}
                <th className="w-24 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {[...rows.values()].map((row) => (
                <tr key={row.key}>
                  <td>
                    <Link href={row.href} className="font-semibold text-ink hover:underline">
                      {row.label}
                    </Link>
                    <span className="block text-[0.88rem] text-muted">{row.sub}</span>
                  </td>
                  {row.perDay.map((m, i) => (
                    <td key={days[i]} className="tabular text-right">
                      {m > 0 ? formatMinutes(m) : <span className="text-faint">0</span>}
                    </td>
                  ))}
                  <td className="tabular text-right font-bold text-ink">{formatMinutes(row.total)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className="font-bold text-ink">
                  Total
                  <span className="ml-2 font-normal text-muted">{formatMinutes(billable)} billable</span>
                </td>
                {dayTotals.map((m, i) => (
                  <td key={days[i]} className="tabular text-right font-bold text-ink">
                    {formatMinutes(m)}
                  </td>
                ))}
                <td className="tabular text-right text-[1.1rem] font-extrabold text-ink">{formatMinutes(weekTotal)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {own && logs && !locked ? (
        <section className="mt-8 max-w-3xl rounded-xl border border-line-strong p-4" aria-labelledby="log-title">
          <h2 id="log-title" className="section-title mb-3">
            Add time by hand
          </h2>
          {projects.length === 0 ? (
            <p className="text-muted">Create a project first; time is always logged against a project.</p>
          ) : (
            <LogTimeForm projects={projects.map((p) => ({ id: p.id, name: p.name }))} today={today} />
          )}
        </section>
      ) : null}

      {entries.length > 0 ? (
        <Editable when={logs}>
          <section className="mt-8 max-w-3xl" aria-labelledby="entries-title">
            <h2 id="entries-title" className="section-title mb-2">
              Entries
            </h2>
            <ul className="border-t border-line">
              {entries.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-2">
                  <span className="tabular w-24 text-muted">
                    {formatWeekday(e.workDate)} {formatDate(e.workDate, today)}
                  </span>
                  <span className="tabular w-16 font-bold text-ink">{formatMinutes(e.minutes)}</span>
                  <span className="min-w-0 flex-1 truncate text-body">
                    {e.taskTitle ?? e.projectName}
                    {e.note ? <span className="text-muted">: {e.note}</span> : null}
                  </span>
                  {e.billable ? null : <span className="chip">Not billable</span>}
                  {locked ? null : (
                  <ConfirmButton
                    action={deleteTimeEntryAction.bind(null, e.id)}
                    label="Delete"
                    confirmLabel="Confirm delete"
                    className="btn btn-ghost btn-sm text-danger"
                  />
                  )}
                </li>
              ))}
            </ul>
          </section>
        </Editable>
      ) : null}
    </>
  );
}
