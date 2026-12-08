import type { Metadata } from "next";
import Link from "next/link";
import { cancelLeaveAction } from "@/actions/people";
import { ConfirmButton } from "@/components/forms";
import { LeaveDecision, LeaveRequestForm } from "@/components/people-forms";
import { Tabs } from "@/components/sales-ui";
import { EmptyState, PageHeader } from "@/components/ui";
import type { LeaveStatus } from "@/db/schema";
import { can } from "@/lib/access";
import { requireStaff } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { LEAVE_STATUS_LABEL, halfDaysText, pickYear } from "@/lib/people";
import { countLeaveToDecide, getLeaveBalances, listLeave, listLeaveTypes, listWhoIsOff } from "@/lib/people-data";
import { one, type SearchParams } from "@/lib/urls";
import { getToday } from "@/lib/workspace";

export const metadata: Metadata = { title: "Time off" };

const STATUS_STYLE: Record<LeaveStatus, string> = {
  pending: "bg-warn-soft text-warn",
  approved: "bg-brand-soft text-ink",
  rejected: "bg-danger-soft text-danger",
  cancelled: "bg-canvas text-muted",
};

export default async function LeavePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireStaff();
  const hr = can(user, "leave");
  const approvesAny = can(user, "leave", "approve");
  const editsAny = can(user, "leave", "edit");
  const query = await searchParams;
  const param = one(query.show);
  const { today } = await getToday();
  const thisYear = Number(today.slice(0, 4));
  // Balances and the "Everyone" list are per calendar year: last year, this year or next year.
  const year = pickYear(one(query.year), thisYear);
  const toDecide = await countLeaveToDecide(user);
  // "All" is for People access. "To approve" appears for anyone with something to decide.
  const scope = param === "all" && hr ? "all" : param === "decide" ? "decide" : param === "away" ? "away" : "mine";
  const [rows, away, balances, types] = await Promise.all([
    scope === "away" ? [] : listLeave(user, scope, year),
    scope === "away" ? listWhoIsOff(user, today) : [],
    scope === "mine" ? getLeaveBalances(user.id, year) : [],
    scope === "mine" ? listLeaveTypes() : [],
  ]);
  const range = (start: string, end: string) => (start === end ? formatDate(start, today) : `${formatDate(start, today)} to ${formatDate(end, today)}`);

  return (
    <>
      <PageHeader title="Time off" description="Ask for leave, see what you have left, and check who is away." />
      <Tabs
        items={[
          { href: "/leave", label: "Mine", active: scope === "mine" },
          ...(toDecide > 0 || approvesAny || scope === "decide" ? [{ href: "/leave?show=decide", label: "To approve", active: scope === "decide", count: toDecide }] : []),
          { href: "/leave?show=away", label: "Who is away", active: scope === "away" },
          ...(hr ? [{ href: "/leave?show=all", label: "Everyone", active: scope === "all" }] : []),
        ]}
      />

      {scope === "mine" ? (
        <>
          <section className="mb-6" aria-labelledby="leave-balances">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <h2 id="leave-balances" className="section-title">
                What you have left in {year}
              </h2>
              <YearLinks base="/leave" year={year} thisYear={thisYear} />
            </div>
            <p className="hint mb-3">Leave counts against the year it starts in.</p>
            <dl className="flex flex-wrap gap-3">
              {balances.map((b) => (
                <div key={b.id} className="min-w-[11rem] rounded-xl border border-line-strong px-4 py-3">
                  <dt className="font-semibold text-ink">{b.name}</dt>
                  <dd className={`tabular text-[1.5rem] font-extrabold leading-tight ${b.remaining !== null && b.remaining < 0 ? "text-danger" : "text-ink"}`}>
                    {b.remaining === null ? "No limit" : halfDaysText(b.remaining)}
                  </dd>
                  <dd className="text-[0.92rem] text-muted">
                    {b.allowance > 0 ? `of ${halfDaysText(b.allowance)}` : `${halfDaysText(b.approved)} taken`}
                    {b.pending > 0 ? `, ${halfDaysText(b.pending)} waiting` : ""}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          <details className="mb-6 rounded-xl border border-line-strong" open={rows.length === 0}>
            <summary className="cursor-pointer px-4 py-3 font-bold text-ink">Request time off</summary>
            <div className="max-w-3xl border-t border-line px-4 py-4">
              <LeaveRequestForm types={types.map((t) => ({ id: t.id, name: t.name }))} today={today} />
            </div>
          </details>
        </>
      ) : null}

      {scope === "all" ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <YearLinks base="/leave?show=all" year={year} thisYear={thisYear} />
          <a href={`/people/export/leave?year=${year}`} className="btn btn-ghost btn-sm" download>
            Download {year} as CSV
          </a>
        </div>
      ) : null}

      {scope === "away" ? (
        away.length === 0 ? (
          <EmptyState title="Nobody is away">No approved leave in the next 60 days.</EmptyState>
        ) : (
          <ul className="max-w-2xl divide-y divide-line border-y border-line">
            {away.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
                <Link href={`/people/${a.userId}`} className="w-48 font-semibold text-ink hover:underline">
                  {a.userName}
                </Link>
                <span className="tabular text-body">{range(a.startDate, a.endDate)}</span>
                <span className="tabular ml-auto text-muted">{halfDaysText(a.halfDays)}</span>
                {a.startDate <= today ? <span className="chip bg-warn-soft text-warn">Away now</span> : null}
              </li>
            ))}
          </ul>
        )
      ) : rows.length === 0 ? (
        <EmptyState title={scope === "decide" ? "Nothing waiting for you" : scope === "all" ? `No leave in ${year}` : "No requests yet"}>
          {scope === "mine" ? "Use the form above to ask for time off." : undefined}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="table min-w-[52rem]">
            <thead>
              <tr>
                {scope === "mine" ? null : <th>Who</th>}
                <th>Kind</th>
                <th>Dates</th>
                <th className="text-right">Working time</th>
                <th>Note</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  {scope === "mine" ? null : (
                    <td>
                      <Link href={`/people/${r.userId}`} className="font-semibold text-ink hover:underline">
                        {r.userName}
                      </Link>
                    </td>
                  )}
                  <td>{r.typeName}</td>
                  <td className="tabular">{range(r.startDate, r.endDate)}</td>
                  <td className="tabular text-right">{halfDaysText(r.halfDays)}</td>
                  <td>{r.reason || <span className="text-faint">None</span>}</td>
                  <td>
                    <span className={`chip ${STATUS_STYLE[r.status]}`}>{LEAVE_STATUS_LABEL[r.status]}</span>
                    {r.decisionNote ? <span className="mt-0.5 block text-muted">{r.decisionNote}</span> : null}
                  </td>
                  <td className="text-right">
                    {scope === "decide" ? (
                      <LeaveDecision id={r.id} who={r.userName} />
                    ) : r.status === "pending" || (r.status === "approved" && (editsAny || r.startDate > today)) ? (
                      (scope === "all" && editsAny) || r.userId === user.id ? (
                        <ConfirmButton action={cancelLeaveAction.bind(null, r.id)} label="Cancel" confirmLabel="Confirm" className="btn btn-ghost btn-sm text-danger" />
                      ) : null
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/** Links for last year, this year and next year. The current choice is marked for screen readers and by weight. */
function YearLinks({ base, year, thisYear }: { base: string; year: number; thisYear: number }) {
  const join = base.includes("?") ? "&" : "?";
  return (
    <nav aria-label="Year" className="flex items-center gap-1">
      {[thisYear - 1, thisYear, thisYear + 1].map((y) => (
        <Link
          key={y}
          href={y === thisYear ? base : `${base}${join}year=${y}`}
          aria-current={y === year ? "page" : undefined}
          className={`tabular rounded-md px-2.5 py-1 font-semibold ${y === year ? "bg-brand-soft text-ink" : "text-muted hover:text-ink"}`}
        >
          {y}
        </Link>
      ))}
    </nav>
  );
}
