import type { Metadata } from "next";
import Link from "next/link";
import { DoneToggle } from "@/components/task-controls";
import { DueDate, Editable, EmptyState, PageHeader, PriorityFlag, StatusPill } from "@/components/ui";
import { requireCan } from "@/lib/auth";
import { listMyTasks, type MyTask } from "@/lib/data";
import { addDays, formatDate, startOfWeek } from "@/lib/format";
import { listMyMentions, listMyReviews } from "@/lib/project-data";
import { listSheetsToApprove } from "@/lib/timesheet-data";
import { taskHref } from "@/lib/urls";
import { getToday } from "@/lib/workspace";
import { can } from "@/lib/access";

export const metadata: Metadata = { title: "My Work" };

const excerpt = (text: string) => (text.length > 160 ? `${text.slice(0, 157).trimEnd()}…` : text);

export default async function MyTasksPage() {
  const user = await requireCan("projects");
  const [{ today, weekStartsOn }, tasks, reviews, mentions, sheets] = await Promise.all([
    getToday(),
    listMyTasks(user),
    listMyReviews(user),
    listMyMentions(user),
    listSheetsToApprove(user),
  ]);
  const waiting = reviews.length + sheets.length;
  const weekEnd = addDays(startOfWeek(today, weekStartsOn), 6);

  const groups: { title: string; tasks: MyTask[] }[] = [
    { title: "Overdue", tasks: tasks.filter((t) => t.dueDate && t.dueDate < today) },
    { title: "Today", tasks: tasks.filter((t) => t.dueDate === today) },
    { title: "Later this week", tasks: tasks.filter((t) => t.dueDate && t.dueDate > today && t.dueDate <= weekEnd) },
    { title: "After this week", tasks: tasks.filter((t) => t.dueDate && t.dueDate > weekEnd) },
    { title: "No due date", tasks: tasks.filter((t) => !t.dueDate) },
  ].filter((g) => g.tasks.length > 0);

  return (
    <>
      <Editable when={can(user, "projects", "edit")}>
      <PageHeader title="My Work" description="Open tasks assigned to you across every project, what is waiting on you, and where you were mentioned." />
      {waiting > 0 ? (
        <section className="mb-8 max-w-5xl" aria-label={`Waiting on you, ${waiting} items`} data-waiting-on-me>
          <h2 className="section-title border-b border-line-strong pb-2">
            Waiting on you <span className="tabular font-semibold text-muted">{waiting}</span>
          </h2>
          <ul>
            {sheets.map((sheet) => (
              <li key={sheet.id} className="flex items-center gap-3 border-b border-line py-2 hover:bg-canvas">
                <span className="chip shrink-0">Timesheet</span>
                <Link href={`/timesheet?week=${sheet.weekStart}&user=${sheet.userId}`} className="min-w-0 flex-1 truncate font-semibold text-ink hover:underline">
                  {sheet.name}, week of {formatDate(sheet.weekStart, today)}
                </Link>
              </li>
            ))}
            {reviews.map((task) => (
              <li key={task.id} className="flex items-center gap-3 border-b border-line py-2 hover:bg-canvas">
                <span className="chip shrink-0">QA review</span>
                <span className="tabular hidden w-[4.5rem] shrink-0 text-[0.86rem] font-semibold text-muted sm:block">
                  {task.projectKey}-{task.number}
                </span>
                <Link href={taskHref(task.projectId, task.id)} className="min-w-0 flex-1 truncate font-semibold text-ink hover:underline">
                  {task.title}
                </Link>
                <Link href={`/projects/${task.projectId}`} className="hidden max-w-48 truncate text-muted hover:underline md:block">
                  {task.projectName}
                </Link>
                {task.qaCycle > 1 ? <span className="hidden text-muted lg:block">Round {task.qaCycle}</span> : null}
                <span className="w-[5.5rem] shrink-0 text-right">
                  <DueDate date={task.dueDate} today={today} done={false} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {mentions.length > 0 ? (
        <section className="mb-8 max-w-5xl" aria-label={`Mentions, ${mentions.length}`} data-my-mentions>
          <h2 className="section-title border-b border-line-strong pb-2">
            Mentions <span className="tabular font-semibold text-muted">{mentions.length}</span>
          </h2>
          <ul>
            {mentions.map((m) => (
              <li key={`${m.where}-${m.key}`} className="flex items-baseline gap-3 border-b border-line py-2 hover:bg-canvas">
                <span className="tabular hidden w-[4.5rem] shrink-0 text-[0.86rem] font-semibold text-muted sm:block">
                  {m.projectKey}-{m.number}
                </span>
                <span className="min-w-0 flex-1">
                  <Link href={taskHref(m.projectId, m.taskId)} className="font-semibold text-ink hover:underline">
                    {m.title}
                  </Link>
                  <span className="block truncate text-muted">
                    {m.where === "comment" ? `${m.by}: ${excerpt(m.text ?? "")}` : "You are mentioned in the description."}
                  </span>
                </span>
                <span className="shrink-0 text-[0.9rem] text-muted">{formatDate(m.at.toISOString().slice(0, 10), today)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {groups.length === 0 ? (
        <EmptyState title="You are all caught up">Nothing open is assigned to you right now.</EmptyState>
      ) : (
        <div className="max-w-5xl space-y-8">
          {groups.map((group) => (
            <section key={group.title} aria-label={`${group.title}, ${group.tasks.length} tasks`}>
              <h2 className={`section-title border-b border-line-strong pb-2 ${group.title === "Overdue" ? "text-danger" : ""}`}>
                {group.title} <span className="tabular font-semibold text-muted">{group.tasks.length}</span>
              </h2>
              <ul>
                {group.tasks.map((task) => (
                  <li key={task.id} className="flex items-center gap-3 border-b border-line py-2 hover:bg-canvas">
                    <DoneToggle taskId={task.id} done={false} title={task.title} />
                    <span className="tabular hidden w-[4.5rem] shrink-0 text-[0.86rem] font-semibold text-muted sm:block">
                      {task.projectKey}-{task.number}
                    </span>
                    <Link href={taskHref(task.projectId, task.id)} className="min-w-0 flex-1 truncate font-semibold text-ink hover:underline">
                      {task.title}
                    </Link>
                    <Link href={`/projects/${task.projectId}`} className="hidden max-w-48 truncate text-muted hover:underline md:block">
                      {task.projectName}
                    </Link>
                    <span className="hidden lg:block">
                      <StatusPill name={task.statusName} color={task.statusColor} />
                    </span>
                    <PriorityFlag priority={task.priority} compact />
                    <span className="w-[5.5rem] shrink-0 text-right">
                      <DueDate date={task.dueDate} today={today} done={false} />
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      </Editable>
    </>
  );
}
