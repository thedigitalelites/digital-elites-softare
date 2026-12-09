import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteAttendanceAction } from "@/actions/people";
import { ConfirmButton } from "@/components/forms";
import { AttendanceCorrectForm, CheckInButton } from "@/components/people-forms";
import { Stat, StatRow, Tabs } from "@/components/sales-ui";
import { EmptyState, PageHeader } from "@/components/ui";
import { can } from "@/lib/access";
import { requireStaff } from "@/lib/auth";
import { monthsEndingAt } from "@/lib/finance";
import { formatDate, formatMinutes } from "@/lib/format";
import { workedMinutes } from "@/lib/people";
import { getAttendanceSummary, getEmployee, getOpenAttendance, listAttendance } from "@/lib/people-data";
import { isUuid, one, type SearchParams } from "@/lib/urls";
import { getToday, getWorkspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Attendance" };

const monthName = new Intl.DateTimeFormat("en", { month: "long", year: "numeric", timeZone: "UTC" });
const monthLabel = (key: string) => monthName.format(new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 1)));

export default async function AttendancePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireStaff();
  // Seeing everyone's attendance and correcting it are separate permissions.
  const hr = can(user, "leave");
  const corrects = can(user, "leave", "edit");
  const sp = await searchParams;
  const [{ today }, ws] = await Promise.all([getToday(), getWorkspace()]);
  const months = monthsEndingAt(today, 6).reverse();
  const month = months.includes(one(sp.month) ?? "") ? one(sp.month)! : months[0];
  const everyone = hr && one(sp.show) === "everyone";
  // Someone else's log is for People access only.
  const whoParam = one(sp.who);
  const who = hr && isUuid(whoParam) ? whoParam : user.id;
  const subject = who === user.id ? null : await getEmployee(user, who);
  if (who !== user.id && !subject) notFound();

  const [open, entries, summary] = await Promise.all([
    getOpenAttendance(user.id),
    everyone ? [] : listAttendance(user, who, month),
    everyone ? getAttendanceSummary(user, month) : [],
  ]);
  const clock = new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit", timeZone: ws?.timezone ?? "UTC" });
  const total = entries.reduce((sum, e) => sum + (e.checkOut ? workedMinutes(e.checkIn, e.checkOut, e.checkOut) : 0), 0);
  const days = new Set(entries.map((e) => e.workDate)).size;
  const base = everyone ? "/attendance?show=everyone" : who === user.id ? "/attendance" : `/attendance?who=${who}`;
  const withMonth = (m: string) => `${base}${base.includes("?") ? "&" : "?"}month=${m}`;

  return (
    <>
      <PageHeader
        title="Attendance"
        description={subject ? `Check-ins for ${subject.person.name}.` : "Check in when you start and out when you finish. Your own record is below."}
      >
        {subject ? null : <CheckInButton checkedIn={open !== null} />}
      </PageHeader>

      {subject ? null : open ? (
        <p className="mb-5 rounded-xl bg-brand-soft p-3 font-semibold text-ink">
          Checked in since {clock.format(open.checkIn)}
          {open.workDate === today ? "" : ` on ${formatDate(open.workDate, today)}`}.
        </p>
      ) : (
        <p className="mb-5 text-muted">You are not checked in.</p>
      )}

      {hr ? (
        <Tabs
          items={[
            { href: "/attendance", label: "Mine", active: !everyone && who === user.id },
            { href: "/attendance?show=everyone", label: "Everyone", active: everyone },
            ...(subject ? [{ href: base, label: subject.person.name, active: true }] : []),
          ]}
        />
      ) : null}

      <nav className="mb-4 flex flex-wrap gap-1" aria-label="Month">
        {months.map((m) => (
          <Link key={m} href={withMonth(m)} aria-current={m === month ? "true" : undefined} className={`btn btn-sm ${m === month ? "btn-secondary" : "btn-ghost"}`}>
            {monthLabel(m)}
          </Link>
        ))}
      </nav>

      {everyone ? (
        <div className="overflow-x-auto">
          <table className="table min-w-[36rem] max-w-3xl">
            <thead>
              <tr>
                <th>Who</th>
                <th className="text-right">Days present</th>
                <th className="text-right">Time worked</th>
                <th>Open check-ins</th>
              </tr>
            </thead>
            <tbody>
              {summary.map((s) => (
                <tr key={s.userId}>
                  <td>
                    <Link href={`/attendance?who=${s.userId}&month=${month}`} className="font-semibold text-ink hover:underline">
                      {s.userName}
                    </Link>
                  </td>
                  <td className="tabular text-right">{s.days}</td>
                  <td className="tabular text-right">{formatMinutes(s.minutes)}</td>
                  <td>{s.open > 0 ? <span className="chip bg-warn-soft text-warn">{s.open} not checked out</span> : <span className="text-faint">None</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <StatRow>
            <Stat value={days} label={`${days === 1 ? "day" : "days"} present in ${monthLabel(month)}`} />
            <Stat value={formatMinutes(total)} label="time worked" />
          </StatRow>
          {entries.length === 0 ? (
            <EmptyState title="No check-ins this month">{subject ? undefined : "Use the Check in button when you start work."}</EmptyState>
          ) : (
            <div className="overflow-x-auto">
              <table className="table min-w-[40rem] max-w-4xl">
                <thead>
                  <tr>
                    <th>Day</th>
                    <th>In</th>
                    <th>Out</th>
                    <th className="text-right">Time</th>
                    {corrects ? <th className="text-right">Correct the hours</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {entries.map((e) => (
                    <tr key={e.id}>
                      <td className="tabular font-semibold text-ink">{formatDate(e.workDate, today)}</td>
                      <td className="tabular">{clock.format(e.checkIn)}</td>
                      <td className="tabular">
                        {e.checkOut ? clock.format(e.checkOut) : <span className="chip bg-warn-soft text-warn">Not checked out</span>}
                        {e.edited ? <span className="ml-2 text-muted">corrected</span> : null}
                      </td>
                      <td className="tabular text-right">{e.checkOut ? formatMinutes(workedMinutes(e.checkIn, e.checkOut, e.checkOut)) : ""}</td>
                      {corrects ? (
                        <td>
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <AttendanceCorrectForm id={e.id} day={e.workDate} />
                            <ConfirmButton action={deleteAttendanceAction.bind(null, e.id)} label="Delete" confirmLabel="Confirm" className="btn btn-ghost btn-sm text-danger" />
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}
