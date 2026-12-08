import type { Metadata } from "next";
import Link from "next/link";
import { DueDate, EmptyState, PageHeader, Progress, ProjectStatusPill } from "@/components/ui";
import { requireClientUser } from "@/lib/auth";
import { listPortalProjects } from "@/lib/data";
import { getToday } from "@/lib/workspace";

export const metadata: Metadata = { title: "Your projects" };

export default async function PortalHome() {
  const user = await requireClientUser();
  const [projects, { today }] = await Promise.all([listPortalProjects(user), getToday()]);

  return (
    <>
      <PageHeader title="Your projects" description="Where each project stands, updated as the team works." />
      {projects.length === 0 ? (
        <EmptyState title="Nothing shared yet">
          When the team shares a project with you, it appears here with its progress and due date.
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {projects.map((p) => (
            <li key={p.id}>
              <Link
                href={`/portal/projects/${p.id}`}
                className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-line-strong px-5 py-4 hover:border-ink"
              >
                <span className="min-w-0 flex-1 truncate text-[1.15rem] font-extrabold tracking-tight text-ink">{p.name}</span>
                <ProjectStatusPill status={p.status} />
                <Progress done={p.done} total={p.total} label="tasks done" />
                <span className="text-muted">
                  Due <DueDate date={p.dueDate} today={today} done={p.status === "completed"} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
