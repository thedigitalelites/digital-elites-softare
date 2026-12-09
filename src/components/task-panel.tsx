import { X } from "lucide-react";
import Link from "next/link";
import { deleteTimeEntryAction } from "@/actions/time";
import { can, canEditTimeEntry } from "@/lib/access";
import type { SessionUser } from "@/lib/auth";
import { getRunningTimer, getTaskDetail, listStaff, type ListRow, type StatusRow } from "@/lib/data";
import { formatDate, formatMinutes, relativeTime } from "@/lib/format";
import { getTaskExtras, linkChoices, listTags, listTaskChoices, listTaskTypes } from "@/lib/project-data";
import { describeRecurrence } from "@/lib/recurrence";
import { QA_RESULTS, type QaResult } from "@/lib/task-rules";
import { projectHref, type ProjectQuery } from "@/lib/urls";
import { Attachments } from "./attachments";
import { CustomFieldsCard } from "./custom-fields-card";
import { ConfirmButton } from "./forms";
import { RichText } from "./rich-text";
import { ArchiveTaskButton, Checklist, Dependencies, DescriptionEditor, QaReviewForm, RepeatControl, TagEditor, TaskLinks, Watchers } from "./task-extras";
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
  qaRequired = false,
}: {
  user: SessionUser;
  projectId: string;
  taskId: string;
  query: ProjectQuery;
  statuses: StatusRow[];
  lists: ListRow[];
  projectShared: boolean;
  today: string;
  qaRequired?: boolean;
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
            qaRequired={qaRequired}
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
  qaRequired,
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
  qaRequired: boolean;
}) {
  const { task, projectKey, parent } = detail;
  const [staff, running, extras, types, allTags, choices, links] = await Promise.all([
    listStaff(),
    getRunningTimer(user.id),
    getTaskExtras(user, task.id),
    listTaskTypes(),
    listTags(),
    listTaskChoices(projectId, task.id),
    linkChoices(user),
  ]);
  const status = statuses.find((s) => s.id === task.statusId);
  const underQa = qaRequired && task.parentId === null;
  const waitingForQa = underQa && status?.qaStage === "ready";
  const mayReview = task.reviewerId === user.id || can(user, "settings", "edit");
  const reviewerName = task.reviewerId ? (staff.find((p) => p.id === task.reviewerId)?.name ?? "someone who has left") : null;
  const canEdit = can(user, "projects", "edit");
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
          {canEdit ? <ArchiveTaskButton taskId={task.id} archived={task.archivedAt !== null} /> : null}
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
        {task.archivedAt ? <p className="alert alert-error">This task is archived. Restore it to make changes.</p> : null}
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
            clientTitle: task.clientTitle,
            typeId: task.typeId,
            isMilestone: task.isMilestone,
          }}
          statuses={statusLite}
          lists={listLite}
          types={types.map((t) => ({ id: t.id, name: t.name }))}
          projectShared={projectShared}
        />

        <DescriptionEditor key={`d-${task.id}-${task.updatedAt.getTime()}`} taskId={task.id} text={task.description} people={staff}>
          <RichText text={task.description} people={staff} />
        </DescriptionEditor>

        <section aria-labelledby="tags-title">
          <h3 id="tags-title" className="section-title mb-2">
            Tags
          </h3>
          <TagEditor taskId={task.id} tags={extras.tags} allTags={allTags} />
        </section>

        {underQa ? (
          <section aria-labelledby="qa-title" data-qa>
            <h3 id="qa-title" className="section-title mb-1">
              QA review
            </h3>
            <p className="text-muted">
              {waitingForQa
                ? reviewerName
                  ? `Waiting for ${reviewerName} to review (round ${Math.max(1, task.qaCycle)}).`
                  : "Waiting for a review, but nobody is set as reviewer: give the project a lead, or the task type a reviewer. An admin can decide it meanwhile."
                : task.qaApproved
                  ? "Approved. It can now be marked done."
                  : "This project requires QA: move the task to Ready for QA when the work is finished. It can be marked done once it is approved."}
            </p>
            {extras.qaChecklist.length > 0 ? (
              <div className="mt-2">
                <Checklist taskId={task.id} items={extras.qaChecklist} staff={staff} qa canTick={waitingForQa && mayReview} />
              </div>
            ) : null}
            {waitingForQa && mayReview ? <QaReviewForm taskId={task.id} openLines={extras.qaChecklist.filter((l) => !l.done).length} /> : null}
            {extras.reviews.length > 0 ? (
              <ul className="mt-3 space-y-2" data-qa-history>
                {extras.reviews.map((review) => (
                  <li key={review.id} className="rounded-lg border border-line px-3 py-2">
                    <p>
                      <span className={`font-bold ${review.result === "approved" ? "text-ink" : "text-danger"}`}>{QA_RESULTS[review.result as QaResult] ?? review.result}</span>{" "}
                      <span className="text-muted">
                        round {review.cycle}, by {review.reviewerName ?? "someone who has left"}, {relativeTime(review.createdAt, now)}
                      </span>
                    </p>
                    {review.comment ? <p className="mt-0.5 whitespace-pre-wrap text-body">{review.comment}</p> : null}
                    {review.reason ? <p className="mt-0.5 text-muted">Approved with lines unticked: {review.reason}</p> : null}
                    {review.checklist.length > 0 ? (
                      <p className="mt-0.5 text-[0.9rem] text-muted">
                        Checklist: {review.checklist.filter((c) => c.done).length} of {review.checklist.length} ticked
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ) : null}

        <section aria-labelledby="checklist-title">
          <h3 id="checklist-title" className="section-title mb-1">
            Checklist
          </h3>
          <Checklist taskId={task.id} items={extras.checklist} staff={staff} />
        </section>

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

        <section aria-labelledby="deps-title">
          <h3 id="deps-title" className="section-title mb-2">
            Dependencies
          </h3>
          <Dependencies
            taskId={task.id}
            blockedBy={extras.blockedBy}
            blocking={extras.blocking}
            choices={choices}
            projectKey={projectKey}
            hrefFor={Object.fromEntries([...extras.blockedBy, ...extras.blocking].filter((t) => t.projectId === projectId).map((t) => [t.id, projectHref(projectId, query, { task: t.id })]))}
          />
        </section>

        <section aria-labelledby="repeat-title">
          <h3 id="repeat-title" className="section-title mb-2">
            Repeat
          </h3>
          <RepeatControl key={`r-${task.id}-${JSON.stringify(task.recurrence)}`} taskId={task.id} rule={task.recurrence} summary={task.recurrence ? describeRecurrence(task.recurrence) : null} />
          {task.recurrence?.mode === "schedule" && task.recurrenceNextOn ? <p className="hint mt-1">The next one is made on {formatDate(task.recurrenceNextOn, today)}.</p> : null}
        </section>

        <section aria-labelledby="watchers-title">
          <h3 id="watchers-title" className="section-title mb-2">
            Watchers
          </h3>
          <Watchers taskId={task.id} watchers={extras.watchers} meId={user.id} staff={staff} />
        </section>

        <section aria-labelledby="links-title">
          <h3 id="links-title" className="section-title mb-2">
            Linked records
          </h3>
          <TaskLinks taskId={task.id} links={extras.links} choices={links} />
        </section>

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
                    <RichText text={comment.body} people={staff} className="mt-0.5" />
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
          <CommentForm key={task.id} taskId={task.id} people={staff} />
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
