import { Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Stat, StatRow } from "@/components/sales-ui";
import { PageHeader } from "@/components/ui";
import type { EmploymentType } from "@/db/schema";
import { can } from "@/lib/access";
import { requireCan } from "@/lib/auth";
import { formatMinutes } from "@/lib/format";
import { EMPLOYMENT_LABEL, halfDaysText } from "@/lib/people";
import { getPeopleReport, listWhoIsOff } from "@/lib/people-data";
import { getToday } from "@/lib/workspace";

export const metadata: Metadata = { title: "People reports" };

export default async function PeopleReportsPage() {
  const user = await requireCan("employees");
  // The report also holds everyone's leave and attendance.
  if (!can(user, "leave")) notFound();
  const { today } = await getToday();
  const [report, away] = await Promise.all([getPeopleReport(user, today), listWhoIsOff(user, today, 0)]);

  return (
    <div className="max-w-6xl">
      <p className="mb-2">
        <Link href="/people" className="link">
          People
        </Link>
      </p>
      <PageHeader title="People reports" description="Headcount, leave balances and attendance for the whole team.">
        {can(user, "employees", "export") ? (
          <a href="/people/export/employees" className="btn btn-ghost" download>
            <Download size={15} aria-hidden />
            Employees CSV
          </a>
        ) : null}
        {can(user, "leave", "export") ? (
          <a href="/people/export/leave" className="btn btn-ghost" download>
            <Download size={15} aria-hidden />
            Leave CSV
          </a>
        ) : null}
      </PageHeader>

      <StatRow>
        <Stat value={report.headcount} label={report.headcount === 1 ? "person on the team" : "people on the team"} />
        <Stat value={away.length} label="away today" />
        <Stat value={report.byDepartment.filter((d) => d.name !== "No department").length} label="departments" />
      </StatRow>

      <div className="mb-10 grid gap-x-10 gap-y-8 lg:grid-cols-2">
        <section aria-labelledby="rep-dept">
          <h2 id="rep-dept" className="section-title mb-2">
            By department
          </h2>
          <table className="table">
            <tbody>
              {report.byDepartment.map((d) => (
                <tr key={d.name}>
                  <td className="font-semibold text-ink">{d.name}</td>
                  <td className="tabular text-right">{d.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section aria-labelledby="rep-type">
          <h2 id="rep-type" className="section-title mb-2">
            By employment
          </h2>
          <table className="table">
            <tbody>
              {report.byType.map((t) => (
                <tr key={t.name}>
                  <td className="font-semibold text-ink">{EMPLOYMENT_LABEL[t.name as EmploymentType]}</td>
                  <td className="tabular text-right">{t.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <section className="mb-10" aria-labelledby="rep-leave">
        <h2 id="rep-leave" className="section-title">
          Leave in {report.year}
        </h2>
        <p className="hint mb-2">Taken or booked against each allowance, with what is left. Requests still waiting are not counted.</p>
        <div className="overflow-x-auto">
          <table className="table min-w-[44rem]">
            <thead>
              <tr>
                <th>Who</th>
                {report.types.map((t) => (
                  <th key={t.id} className="text-right">
                    {t.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.leave.map((p) => (
                <tr key={p.id}>
                  <td>
                    <Link href={`/people/${p.id}`} className="font-semibold text-ink hover:underline">
                      {p.name}
                    </Link>
                  </td>
                  {p.types.map((t) => (
                    <td key={t.typeId} className="tabular text-right">
                      {halfDaysText(t.approved)}
                      {t.remaining === null ? null : (
                        <span className={`block text-[0.9rem] ${t.remaining < 0 ? "font-semibold text-danger" : "text-muted"}`}>{halfDaysText(t.remaining)} left</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="rep-attendance">
        <h2 id="rep-attendance" className="section-title">
          Attendance this month
        </h2>
        <p className="hint mb-2">
          From web check-ins. Open the{" "}
          <Link href="/attendance?show=everyone" className="link">
            attendance page
          </Link>{" "}
          for other months and to correct entries.
        </p>
        <table className="table max-w-2xl">
          <thead>
            <tr>
              <th>Who</th>
              <th className="text-right">Days present</th>
              <th className="text-right">Time worked</th>
            </tr>
          </thead>
          <tbody>
            {report.attendance.map((a) => (
              <tr key={a.userId}>
                <td className="font-semibold text-ink">{a.userName}</td>
                <td className="tabular text-right">{a.days}</td>
                <td className="tabular text-right">{formatMinutes(a.minutes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
