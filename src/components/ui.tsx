import type { ReactNode } from "react";
import type { Priority, ProjectStatus } from "@/db/schema";
import { avatarColor } from "@/lib/brand";
import { formatDate, initials, isOverdue } from "@/lib/format";

export function PageHeader({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="page-title">{title}</h1>
        {description ? <p className="mt-1 max-w-[70ch] text-muted">{description}</p> : null}
      </div>
      {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
    </header>
  );
}

export function Avatar({ id, name, size = 24 }: { id: string; name: string; size?: number }) {
  return (
    <span
      title={name}
      aria-label={name}
      className="inline-flex shrink-0 items-center justify-center rounded-full font-bold text-ink ring-2 ring-surface"
      style={{ background: avatarColor(id), width: size, height: size, fontSize: size * 0.42 }}
    >
      {initials(name)}
    </span>
  );
}

export function AvatarStack({ people, max = 3 }: { people: { id: string; name: string }[]; max?: number }) {
  if (people.length === 0) return <span className="text-faint">Unassigned</span>;
  const shown = people.slice(0, max);
  return (
    <span className="inline-flex items-center">
      {shown.map((p, i) => (
        <span key={p.id} style={{ marginLeft: i === 0 ? 0 : -6 }}>
          <Avatar id={p.id} name={p.name} />
        </span>
      ))}
      {people.length > max ? (
        <span className="ml-1.5 text-[0.86rem] font-semibold text-muted">+{people.length - max}</span>
      ) : null}
    </span>
  );
}

export const PRIORITY_LABEL: Record<Priority, string> = {
  urgent: "Urgent",
  high: "High",
  normal: "Normal",
  low: "Low",
};

const PRIORITY_COLOR: Record<Priority, string> = {
  urgent: "var(--danger)",
  high: "#D9730D",
  normal: "var(--faint)",
  low: "#B9C2CC",
};

/** Priority as a small bar gauge plus the word, so it never relies on colour alone. */
export function PriorityFlag({ priority, compact = false }: { priority: Priority; compact?: boolean }) {
  const level = { urgent: 4, high: 3, normal: 2, low: 1 }[priority];
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap" title={`${PRIORITY_LABEL[priority]} priority`}>
      <span className="inline-flex items-end gap-[2px]" aria-hidden>
        {[1, 2, 3, 4].map((n) => (
          <span
            key={n}
            className="w-[3px] rounded-[1px]"
            style={{ height: 3 + n * 2.5, background: n <= level ? PRIORITY_COLOR[priority] : "var(--line)" }}
          />
        ))}
      </span>
      {compact ? (
        <span className="sr-only">{PRIORITY_LABEL[priority]} priority</span>
      ) : (
        <span className="text-[0.9rem] text-body">{PRIORITY_LABEL[priority]}</span>
      )}
    </span>
  );
}

export function StatusDot({ color }: { color: string }) {
  return <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-full" style={{ background: color }} />;
}

export function StatusPill({ name, color }: { name: string; color: string }) {
  return (
    <span className="chip">
      <StatusDot color={color} />
      {name}
    </span>
  );
}

export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  planned: "Planned",
  active: "Active",
  on_hold: "On hold",
  completed: "Completed",
};

const PROJECT_STATUS_COLOR: Record<ProjectStatus, string> = {
  planned: "var(--faint)",
  active: "var(--brand-line)",
  on_hold: "#D99A00",
  completed: "var(--ink)",
};

export function ProjectStatusPill({ status }: { status: ProjectStatus }) {
  return <StatusPill name={PROJECT_STATUS_LABEL[status]} color={PROJECT_STATUS_COLOR[status]} />;
}

/** Done-of-total bar with the count beside it. */
export function Progress({ done, total, label = "done" }: { done: number; total: number; label?: string }) {
  const pct = total === 0 ? 0 : Math.round((done / total) * 100);
  return (
    <span className="inline-flex items-center gap-2.5">
      <span
        className="block h-1.5 w-24 overflow-hidden rounded-full bg-line"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label={`${done} of ${total} ${label}`}
      >
        <span className="block h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
      </span>
      <span className="tabular text-[0.9rem] text-muted">
        {done}/{total}
      </span>
    </span>
  );
}

export function DueDate({ date, today, done }: { date: string | null; today: string; done: boolean }) {
  if (!date) return <span className="text-faint">No date</span>;
  const overdue = isOverdue(date, today, done);
  return (
    <span className={`tabular whitespace-nowrap ${overdue ? "font-semibold text-danger" : "text-body"}`}>
      {date === today ? "Today" : formatDate(date, today)}
      {overdue ? <span className="sr-only"> (overdue)</span> : null}
    </span>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line-strong px-6 py-10 text-center">
      <p className="section-title">{title}</p>
      {children ? <div className="mx-auto mt-1.5 max-w-[52ch] text-muted">{children}</div> : null}
    </div>
  );
}

/** The wordmark used when no logo image is set: a nod to the brand's boxed "Elites". */
export function Wordmark({ name }: { name: string }) {
  const words = name.trim().split(/\s+/);
  const last = words.length > 1 ? words.pop() : null;
  return (
    <span className="inline-flex items-center gap-1.5 text-[1.05rem] font-extrabold uppercase leading-none tracking-tight text-ink">
      <span>{words.join(" ")}</span>
      {last ? <span className="rounded-[5px] bg-brand px-1.5 py-1 text-brand-fg">{last}</span> : null}
    </span>
  );
}

/**
 * Wraps a part of a page that changes things. When the viewer's role may only
 * view, every control inside is switched off, so the details stay readable
 * but nothing can be submitted. The server refuses the change as well.
 */
export function Editable({ when, children }: { when: boolean; children: ReactNode }) {
  if (when) return <>{children}</>;
  return (
    <fieldset disabled className="m-0 min-w-0 border-0 p-0" data-read-only>
      {children}
    </fieldset>
  );
}

/** A line explaining why a page's controls are switched off. */
export function ViewOnlyNote({ what = "this" }: { what?: string }) {
  return <p className="alert mb-5 bg-canvas text-body">Your role can view {what} but not change it.</p>;
}
