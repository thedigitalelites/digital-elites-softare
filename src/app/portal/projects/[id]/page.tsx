import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DueDate, PageHeader, ProjectStatusPill, StatusDot } from "@/components/ui";
import type { StatusCategory } from "@/db/schema";
import { requireClientUser } from "@/lib/auth";
import { getPortalProject } from "@/lib/data";
import { formatDate } from "@/lib/format";
import { isUuid } from "@/lib/urls";
import { getToday } from "@/lib/workspace";

export const metadata: Metadata = { title: "Project" };

const GROUPS: { category: StatusCategory; title: string }[] = [
  { category: "in_progress", title: "In progress" },
  { category: "todo", title: "Coming up" },
  { category: "done", title: "Done" },
];

export default async function PortalProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireClientUser();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const found = await getPortalProject(user, id);
  if (!found) notFound();
  const { project, tasks } = found;
  const { today } = await getToday();
  const done = tasks.filter((t) => t.done).length;
  const pct = tasks.length === 0 ? 0 : Math.round((done / tasks.length) * 100);

  return (
    <>
      <p className="mb-2">
        <Link href="/portal" className="link">
          All your projects
        </Link>
      </p>
      <PageHeader title={project.name}>
        <ProjectStatusPill status={project.status} />
      </PageHeader>

      <section aria-label="Progress" className="mb-9 rounded-xl border border-line-strong p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <p>
            <span className="tabular text-[2.4rem] font-extrabold leading-none tracking-tight text-ink">{pct}%</span>
            <span className="ml-3 text-muted">
              {done} of {tasks.length} tasks done
            </span>
          </p>
          <p className="text-muted">
            {project.startDate ? `Started ${formatDate(project.startDate, today)}. ` : ""}
            {project.dueDate ? `Due ${formatDate(project.dueDate, today)}.` : "No due date set."}
          </p>
        </div>
        <div
          className="mt-4 h-2.5 overflow-hidden rounded-full bg-line"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-label="Project progress"
        >
          <div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
        </div>
      </section>

      {tasks.length === 0 ? (
        <p className="text-muted">The team has not added tasks to this project yet.</p>
      ) : (
        <div className="space-y-8">
          {GROUPS.map((group) => {
            const items = tasks.filter((t) => t.statusCategory === group.category);
            if (items.length === 0) return null;
            return (
              <section key={group.category} aria-label={`${group.title}, ${items.length} tasks`}>
                <h2 className="section-title border-b border-line-strong pb-2">
                  {group.title} <span className="tabular font-semibold text-muted">{items.length}</span>
                </h2>
                <ul>
                  {items.map((task) => (
                    <li key={task.id} className="flex items-center gap-3 border-b border-line py-2.5">
                      <StatusDot color={task.statusColor} />
                      <span className={`min-w-0 flex-1 ${task.done ? "text-muted line-through" : "font-semibold text-ink"}`}>
                        {task.title}
                      </span>
                      <span className="hidden text-muted sm:block">{task.statusName}</span>
                      <span className="w-[5.5rem] shrink-0 text-right">
                        {task.dueDate ? <DueDate date={task.dueDate} today={today} done={task.done} /> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
