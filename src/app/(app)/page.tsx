import Link from "next/link";
import { DueDate, EmptyState, PriorityFlag, Progress, ProjectStatusPill } from "@/components/ui";
import { DoneToggle } from "@/components/task-controls";
import { can } from "@/lib/access";
import { requireStaff, type SessionUser } from "@/lib/auth";
import { getHomeStats, listMyTasks, listProjects, listRecentActivity } from "@/lib/data";
import { formatDate, formatMinutes, formatWeekday, relativeTime, startOfWeek } from "@/lib/format";
import { taskHref } from "@/lib/urls";
import { getToday } from "@/lib/workspace";

function Stat({ value, label, tone }: { value: string; label: string; tone?: "danger" }) {
  return (
    <div className="flex items-center gap-3 px-5 first:pl-0">
      <span className={`tabular text-[2.4rem] font-extrabold leading-none tracking-tight ${tone === "danger" ? "text-danger" : "text-ink"}`}>
        {value}
      </span>
      <span className="max-w-[7rem] text-[0.93rem] leading-tight text-muted">{label}</span>
    </div>
  );
}

/** Home for roles that do not open Projects: a greeting and the places the role does open. */
function PlacesHome({ user, today }: { user: SessionUser; today: string }) {
  const places = [
    can(user, "deals") && { href: "/sales", label: "Pipeline", hint: "Open deals by stage" },
    can(user, "contacts") && { href: "/sales/leads", label: "Leads", hint: "New enquiries and leads to work" },
    can(user, "contacts") && { href: "/sales/contacts", label: "Contacts", hint: "People at clients and prospects" },
    can(user, "quotes") && { href: "/quotes", label: "Quotes", hint: "Quotes sent and waiting" },
    can(user, "clients") && { href: "/clients", label: "Clients", hint: "Client accounts" },
    can(user, "invoices") && { href: "/finance", label: "Invoices", hint: "Invoices and payments" },
    can(user, "finance_reports") && { href: "/finance/reports", label: "Finance reports", hint: "Who owes what, income and profit" },
    { href: "/expenses", label: "Expenses", hint: "Claim an expense or check your claims" },
    { href: "/leave", label: "Time off", hint: "Ask for leave and see who is away" },
    { href: "/inbox", label: "Inbox", hint: "Everything that needs your attention" },
  ].filter((place): place is { href: string; label: string; hint: string } => Boolean(place));
  return (
    <>
      <header className="mb-6">
        <p className="text-muted">
          {formatWeekday(today)}, {formatDate(today)}
        </p>
        <h1 className="page-title">Hello, {user.name.split(/\s+/)[0]}</h1>
        <p className="mt-1 text-body">You are signed in as {user.roleName}.</p>
      </header>
      <ul className="max-w-2xl divide-y divide-line border-y border-line">
        {places.map((place) => (
          <li key={place.href} className="flex flex-wrap items-baseline gap-x-4 py-2.5">
            <Link href={place.href} className="w-40 font-bold text-ink hover:underline">
              {place.label}
            </Link>
            <span className="text-muted">{place.hint}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

export default async function HomePage() {
  const user = await requireStaff();
  const { today, weekStartsOn } = await getToday();
  if (!can(user, "projects")) return <PlacesHome user={user} today={today} />;
  const weekStart = startOfWeek(today, weekStartsOn);
  const [stats, myTasks, projects, activity] = await Promise.all([
    getHomeStats(user, today, weekStart),
    listMyTasks(user),
    listProjects(user),
    listRecentActivity(),
  ]);
  const now = new Date();
  const active = projects.filter((p) => p.status === "active" || p.status === "planned").slice(0, 8);
  const firstName = user.name.split(/\s+/)[0];

  return (
    <>
      <header className="mb-6">
        <p className="text-muted">
          {formatWeekday(today)}, {formatDate(today)}
        </p>
        <h1 className="page-title">Hello, {firstName}</h1>
      </header>

      <section aria-label="Your week" className="mb-9 flex flex-wrap gap-y-4 divide-x divide-line border-y border-line py-4">
        <Stat value={String(stats.open)} label="open tasks assigned to you" />
        <Stat value={String(stats.overdue)} label="of them overdue" tone={stats.overdue > 0 ? "danger" : undefined} />
        <Stat value={String(stats.dueThisWeek)} label="due this week" />
        <Stat value={formatMinutes(stats.minutesThisWeek)} label="tracked by you this week" />
      </section>

      <div className="grid gap-x-10 gap-y-9 xl:grid-cols-[1.25fr_1fr]">
        <section aria-labelledby="home-tasks">
          <div className="mb-2 flex items-baseline justify-between">
            <h2 id="home-tasks" className="section-title">
              Your next tasks
            </h2>
            <Link href="/my-tasks" className="link">
              All my tasks
            </Link>
          </div>
          {myTasks.length === 0 ? (
            <EmptyState title="Nothing assigned to you">
              When a task is assigned to you it shows up here, soonest due date first.
            </EmptyState>
          ) : (
            <ul className="border-t border-line">
              {myTasks.slice(0, 8).map((task) => (
                <li key={task.id} className="flex items-center gap-3 border-b border-line py-2">
                  <DoneToggle taskId={task.id} done={false} title={task.title} />
                  <Link href={taskHref(task.projectId, task.id)} className="min-w-0 flex-1 truncate font-semibold text-ink hover:underline">
                    {task.title}
                  </Link>
                  <span className="hidden truncate text-muted sm:block">{task.projectName}</span>
                  <PriorityFlag priority={task.priority} compact />
                  <span className="w-[5.5rem] shrink-0 text-right">
                    <DueDate date={task.dueDate} today={today} done={false} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="home-projects">
          <div className="mb-2 flex items-baseline justify-between">
            <h2 id="home-projects" className="section-title">
              Projects in progress
            </h2>
            <Link href="/projects" className="link">
              All projects
            </Link>
          </div>
          {active.length === 0 ? (
            <EmptyState title="No projects in progress">
              <Link href="/projects" className="link">
                Create a project
              </Link>{" "}
              to start adding tasks.
            </EmptyState>
          ) : (
            <ul className="border-t border-line">
              {active.map((p) => (
                <li key={p.id} className="flex items-center gap-3 border-b border-line py-2">
                  <Link href={`/projects/${p.id}`} className="min-w-0 flex-1 truncate font-semibold text-ink hover:underline">
                    {p.name}
                  </Link>
                  <span className="hidden sm:block">
                    <ProjectStatusPill status={p.status} />
                  </span>
                  <Progress done={p.done} total={p.total} label="tasks done" />
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="home-activity" className="xl:col-span-2">
          <h2 id="home-activity" className="section-title mb-2">
            Recent activity
          </h2>
          {activity.length === 0 ? (
            <p className="text-muted">Changes to tasks, projects and clients will be listed here.</p>
          ) : (
            <ul className="max-w-3xl space-y-1.5">
              {activity.map((item) => (
                <li key={item.id} className="flex gap-3">
                  <span className="min-w-0 flex-1 text-body">
                    <span className="font-semibold text-ink">{item.actorName ?? "Someone"}</span> {item.summary}
                  </span>
                  <span className="shrink-0 text-muted">{relativeTime(item.createdAt, now)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
