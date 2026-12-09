import { X } from "lucide-react";
import Link from "next/link";
import { deleteTimeEntryAction } from "@/actions/time";
import { can, canEditTimeEntry } from "@/lib/access";
import type { SessionUser } from "@/lib/auth";
import { getRunningTimer, getTaskDetail, listStaff, type ListRow, type StatusRow } from "@/lib/data";
import { formatDate, formatMinutes, relativeTime } from "@/lib/format";
import { projectHref, type ProjectQuery } from "@/lib/urls";
import { Attachments } from "./attachments";
import { CustomFieldsCard } from "./custom-fields-card";
import { ConfirmButton } from "./forms";
import {
  AssigneePicker,
  CommentForm,
  DeleteTaskButton,
  DoneToggle,
  EscapeToClose,
  LogTimeForm,
  QuickAdd,
  TaskFields,
  TimerButton,
} from "./task-controls";
import { Avatar } from "./ui";

/** The task drawer: everything about one task, opened over the current project view. */
export async function TaskPanel({
  user,
  projectId,
  taskId,
  query,
  statuses,
  lists,
  projectShared,
  today,
}: {
  user: SessionUser;
  projectId: string;
  taskId: string;
  query: ProjectQuery;
  statuses: StatusRow[];
  lists: ListRow[];
  projectShared: boolean;
  today: string;
}) {
  const closeHref = projectHref(projectId, query, { task: null });
  const detail = await getTaskDetail(user, taskId);
  const missing = !detail || detail.task.projectId !== projectId;

  return (
    <div className="fixed inset-x-0 bottom-0 top-12 z-20 flex justify-end">
      <EscapeToClose href={closeHref} />
      <Link href={closeHref} scroll={false} aria-label="Close task" className="absolute inset-0 bg-ink/30" />
      <aside
        role="dialog"
        aria-label={missing ? "Task" : `${detail.projectKey}-${detail.task.number} ${detail.task.title}`}
        className="drawer relative flex h-full w-full max-w-[40rem] flex-col overflow-y-auto border-l border-line-strong bg-surface shadow-[-12px_0_32px_rgba(17,17,17,0.12)]"
      >
        {missing ? (
          <div className="p-6">
            <h2 className="section-title">This task is gone</h2>
            <p className="mt-1 text-muted">It may have been deleted or moved to another project.</p>
            <Link href={closeHref} scroll={false} className="btn btn-secondary mt-4">
              Close
            </Link>
          </div>
        ) : (
          <PanelBody
            user={user}
            detail={detail}
            projectId={projectId}
            query={query}
            statuses={statuses}
            lists={lists}
            projectShared={projectShared}
            today={today}
            closeHref={closeHref}
          />
        )}
      </aside>
    </div>
  );
}

async function PanelBody({
  user,
  detail,
  projectId,
  query,
  statuses,
  lists,
  projectShared,
  today,
  closeHref,
}: {
  user: SessionUser;
  detail: NonNullable<Awaited<ReturnType<typeof getTaskDetail>>>;
  projectId: string;
  query: ProjectQuery;
  statuses: StatusRow[];
  lists: ListRow[];
  projectShared: boolean;
  today: string;
  closeHref: string;
}) {
  const { task, projectKey, parent } = detail;
  const [staff, running] = await Promise.all([listStaff(), getRunningTimer(user.id)]);
  const now = new Date();
  const ref = `${projectKey}-${task.number}`;
  const runningHere = running?.taskId === task.id;
  const finished = detail.timeEntries.filter((e) => e.endedAt !== null);
  const statusLite = statuses.map((s) => ({ id: s.id, name: s.name, color: s.color }));
  const listLite = lists.map((l) => ({ id: l.id, name: l.name }));

  return (
    <>
      <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-surface px-5 py-3">
        <span className="tabular font-bold text-muted">{ref}</span>
        {parent ? (
          <Link href={projectHref(projectId, query, { task: parent.id })} scroll={false} className="link truncate">
            Subtask of {projectKey}-{parent.number}
          </Link>
        ) : null}
        <span className="ml-auto flex items-center gap-2">
          {can(user, "projects", "delete") ? (
            <DeleteTaskButton taskId={task.id} afterHref={parent ? projectHref(projectId, query, { task: parent.id }) : closeHref} />
          ) : null}
          <Link href={closeHref} scroll={false} className="btn btn-ghost btn-sm" aria-label="Close task">
            <X size={15} aria-hidden />
            Close
          </Link>
        </span>
      </div>

      <div className="space-y-8 px-5 pb-10 pt-4">
        <TaskFields
          key={task.id}
          task={{
            id: task.id,
            title: task.title,
            description: task.description,
            statusId: task.statusId,
            priority: task.priority,
            startDate: task.startDate,
            dueDate: task.dueDate,
            estimateMinutes: task.estimateMinutes,
            listId: task.listId,
            clientVisible: task.clientVisible,
          }}
          statuses={statusLite}
          lists={listLite}
          projectShared={projectShared}
        />

        <section aria-labelledby="assignees-title">
          <h3 id="assignees-title" className="section-title mb-2">
            Assignees
          </h3>
          <AssigneePicker key={task.id} taskId={task.id} staff={staff} assigned={detail.assignees} />
        </section>

        {task.parentId ? null : (
          <section aria-labelledby="subtasks-title">
            <h3 id="subtasks-title" className="section-title mb-1">
              Subtasks
              {detail.subtasks.length > 0 ? (
                <span className="tabular ml-2 font-semibold text-muted">
                  {detail.subtasks.filter((s) => s.done).length}/{detail.subtasks.length}
                </span>
              ) : null}
            </h3>
            <ul>
              {detail.subtasks.map((sub) => (
                <li key={sub.id} className="flex items-center gap-3 border-b border-line py-2">
                  <DoneToggle taskId={sub.id} done={sub.done} title={sub.title} />
                  <Link
                    href={projectHref(projectId, query, { task: sub.id })}
                    scroll={false}
                    className={`min-w-0 flex-1 truncate font-semibold hover:underline ${
                      sub.done ? "text-muted line-through" : "text-ink"
                    }`}
                  >
                    {sub.title}
                  </Link>
                  <span className="tabular text-[0.86rem] font-semibold text-muted">
                    {projectKey}-{sub.number}
                  </span>
                </li>
              ))}
            </ul>
            <div className="py-1">
              <QuickAdd
                projectId={projectId}
                parentId={task.id}
                placeholder="Add a subtask and press Enter"
                label="New subtask name"
              />
            </div>
          </section>
        )}

        <CustomFieldsCard user={user} entity="task" recordId={task.id} />

        <section aria-labelledby="files-title">
          <h3 id="files-title" className="section-title mb-2">
            Files
          </h3>
          <Attachments user={user} entity="task" entityId={task.id} />
        </section>

        <section aria-labelledby="time-title">
          <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-2">
            <h3 id="time-title" className="section-title">
              Time
            </h3>
            <span className="tabular text-body">
              <strong className="font-bold text-ink">{formatMinutes(detail.trackedMinutes)}</strong> tracked
              {task.estimateMinutes ? ` of ${formatMinutes(task.estimateMinutes)} estimated` : ""}
            </span>
            <span className="ml-auto">
              <TimerButton taskId={task.id} running={runningHere} />
            </span>
          </div>
          {running && !runningHere ? (
            <p className="hint mb-2">Starting a timer here stops the one you have running elsewhere.</p>
          ) : null}
          <details className="rounded-lg border border-line px-3 py-2">
            <summary className="cursor-pointer font-semibold text-ink">Add time by hand</summary>
            <div className="pt-3">
              <LogTimeForm taskId={task.id} today={today} />
            </div>
          </details>
          {finished.length > 0 ? (
            <ul className="mt-3">
              {finished.map((entry) => (
                <li key={entry.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-1.5">
                  <span className="tabular w-16 font-bold text-ink">{formatMinutes(entry.minutes)}</span>
                  <span className="tabular w-20 text-muted">{formatDate(entry.workDate, today)}</span>
                  <span className="text-body">{entry.userName}</span>
                  {entry.billable ? null : <span className="chip">Not billable</span>}
                  {entry.note ? <span className="min-w-0 flex-1 truncate text-muted">{entry.note}</span> : <span className="flex-1" />}
                  {canEditTimeEntry(user, entry) ? (
                    <ConfirmButton
                      action={deleteTimeEntryAction.bind(null, entry.id)}
                      label="Delete"
                      confirmLabel="Confirm delete"
                      className="btn btn-ghost btn-sm text-danger"
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        <section aria-labelledby="comments-title">
          <h3 id="comments-title" className="section-title mb-2">
            Comments
          </h3>
          {detail.comments.length > 0 ? (
            <ul className="mb-4 space-y-4">
              {detail.comments.map((comment) => (
                <li key={comment.id} className="flex gap-3">
                  <Avatar id={comment.authorId ?? "removed"} name={comment.authorName ?? "Removed user"} size={28} />
                  <div className="min-w-0 flex-1">
                    <p>
                      <span className="font-bold text-ink">{comment.authorName ?? "Removed user"}</span>{" "}
                      <span className="text-muted">{relativeTime(comment.createdAt, now)}</span>
                    </p>
                    <p className="mt-0.5 whitespace-pre-wrap break-words text-body">{comment.body}</p>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
          <CommentForm key={task.id} taskId={task.id} />
        </section>

        <section aria-labelledby="activity-title">
          <h3 id="activity-title" className="section-title mb-2">
            Activity
          </h3>
          <ul className="space-y-1.5 text-[0.93rem]">
            {detail.activity.map((item) => (
              <li key={item.id} className="flex gap-2 text-body">
                <span className="min-w-0 flex-1">
                  <span className="font-semibold text-ink">{item.actorName ?? "Someone"}</span>{" "}
                  {item.summary.replace(`${ref}: `, "")}
                </span>
                <span className="shrink-0 text-muted">{relativeTime(item.createdAt, now)}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
