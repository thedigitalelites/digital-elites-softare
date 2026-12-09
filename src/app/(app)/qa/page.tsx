import type { Metadata } from "next";
import Link from "next/link";
import { DueDate, EmptyState, PageHeader } from "@/components/ui";
import { can } from "@/lib/access";
import { requireCan } from "@/lib/auth";
import { addDays, relativeTime } from "@/lib/format";
import { getQaReport, listQaQueue } from "@/lib/project-data";
import { one, type SearchParams } from "@/lib/urls";
import { getToday } from "@/lib/workspace";

export const metadata: Metadata = { title: "QA" };

const RANGES: Record<string, { label: string; days: number }> = { "30": { label: "30 days", days: 30 }, "90": { label: "90 days", days: 90 }, "365": { label: "12 months", days: 365 } };

export default async function QaPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireCan("projects");
  const sp = await searchParams;
  const range = RANGES[one(sp.days) ?? ""] ? (one(sp.days) as string) : "90";
  const { today } = await getToday();
  const [queue, report] = await Promise.all([listQaQueue(user), getQaReport(user, addDays(today, -RANGES[range].days))]);
  const mine = queue.filter((t) => t.reviewerId === user.id);
  const others = queue.filter((t) => t.reviewerId !== user.id);
  const seesAll = can(user, "projects", "delete");
  const now = new Date();

  const rows = (tasks: typeof queue) => (
    <ul className="divide-y divide-line border-y border-line">
      {tasks.map((task) => (
        <li key={task.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2" data-qa-task={`${task.projectKey}-${task.number}`}>
          <span className="tabular w-20 shrink-0 font-semibold text-muted">
            {task.projectKey}-{task.number}
          </span>
          <Link href={`/projects/${task.projectId}?task=${task.id}`} className="min-w-0 flex-1 truncate font-semibold text-ink hover:underline">
            {task.title}
          </Link>
          <span className="text-muted">{task.projectName}</span>
          {task.qaCycle > 1 ? <span className="chip">Round {task.qaCycle}</span> : null}
          <span className="text-muted">{task.reviewerName ? `Reviewer: ${task.reviewerName}` : "No reviewer set"}</span>
          <DueDate date={task.dueDate} today={today} done={false} />
          <span className="text-muted">waiting {relativeTime(task.updatedAt, now).replace(" ago", "")}</span>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="max-w-5xl">
      <PageHeader title="QA" description="Tasks waiting for a review, and how often work passes the first time." />

      <section className="mb-10" aria-labelledby="mine-title" data-qa-queue="mine">
        <h2 id="mine-title" className="section-title mb-2">
          Waiting for your review <span className="tabular font-semibold text-muted">{mine.length}</span>
        </h2>
        {mine.length === 0 ? <EmptyState title="Nothing is waiting for you">Tasks appear here when they are moved to Ready for QA and you are the reviewer.</EmptyState> : rows(mine)}
      </section>

      {seesAll && others.length > 0 ? (
        <section className="mb-10" aria-labelledby="others-title" data-qa-queue="others">
          <h2 id="others-title" className="section-title mb-2">
            Waiting for other reviewers <span className="tabular font-semibold text-muted">{others.length}</span>
          </h2>
          {rows(others)}
        </section>
      ) : null}

      <section aria-labelledby="report-title" data-qa-report>
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <h2 id="report-title" className="section-title">
            First-pass approval
          </h2>
          <nav aria-label="Period" className="flex gap-1">
            {Object.entries(RANGES).map(([key, r]) => (
              <Link key={key} href={`/qa?days=${key}`} aria-current={key === range ? "page" : undefined} className={`btn btn-sm ${key === range ? "btn-secondary" : "btn-ghost"}`}>
                {r.label}
              </Link>
            ))}
          </nav>
        </div>
        {report.reviews === 0 ? (
          <p className="text-muted">No reviews in this period yet.</p>
        ) : (
          <>
            <p className="mb-3 text-body">
              <strong className="font-bold text-ink">{report.firstPassRate}%</strong> of {report.reviewedTasks} reviewed task{report.reviewedTasks === 1 ? "" : "s"} passed the first time, with{" "}
              <strong className="font-bold text-ink">{report.reworkRounds}</strong> round{report.reworkRounds === 1 ? "" : "s"} of rework in all.
            </p>
            <div className="overflow-x-auto">
              <table className="table min-w-[36rem]">
                <thead>
                  <tr>
                    <th>Person whose work was reviewed</th>
                    <th className="text-right">Tasks reviewed</th>
                    <th className="text-right">Passed first time</th>
                    <th className="text-right">First-pass rate</th>
                    <th className="text-right">Rework rounds</th>
                  </tr>
                </thead>
                <tbody>
                  {report.perPerson.map((person) => (
                    <tr key={person.id} data-qa-person={person.name}>
                      <td className="font-semibold text-ink">{person.name}</td>
                      <td className="tabular text-right">{person.reviewed}</td>
                      <td className="tabular text-right">{person.firstPass}</td>
                      <td className="tabular text-right font-bold text-ink">{person.firstPassRate}%</td>
                      <td className="tabular text-right">{person.rework}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
