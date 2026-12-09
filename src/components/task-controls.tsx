"use client";

import { Check, Play, Plus, Square } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  addCommentAction,
  createTaskAction,
  deleteTaskAction,
  setAssigneesAction,
  setTaskDoneAction,
  updateTaskAction,
  type TaskPatch,
} from "@/actions/tasks";
import { logTimeAction, startTimerAction, stopTimerAction } from "@/actions/time";
import type { Priority } from "@/db/schema";
import { formatMinutes } from "@/lib/format";
import { projectHref, type ProjectQuery } from "@/lib/urls";
import { ActionForm, ConfirmButton, useServerAction } from "./forms";
import { MentionTextarea } from "./task-extras";
import { Avatar, PRIORITY_LABEL } from "./ui";

export type StatusLite = { id: string; name: string; color: string };
export type ListLite = { id: string; name: string };
export type PersonLite = { id: string; name: string };

const PRIORITIES: Priority[] = ["urgent", "high", "normal", "low"];

/** One-line task entry: type a name, press Enter, keep typing the next one. */
export function QuickAdd({
  projectId,
  statusId,
  listId,
  parentId,
  placeholder = "Add a task and press Enter",
  label = "New task name",
}: {
  projectId: string;
  statusId?: string | null;
  listId?: string | null;
  parentId?: string | null;
  placeholder?: string;
  label?: string;
}) {
  const [title, setTitle] = useState("");
  const { pending, result, run } = useServerAction();

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || pending) return;
    run(
      () => createTaskAction({ projectId, title, statusId, listId, parentId }),
      () => setTitle(""),
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex items-center gap-2">
      <Plus size={15} className="shrink-0 text-faint" aria-hidden />
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder={placeholder}
        aria-label={label}
        maxLength={300}
        className="quiet-control"
      />
      {result.error ? (
        <span role="alert" className="shrink-0 text-[0.9rem] text-danger">
          {result.error}
        </span>
      ) : null}
    </form>
  );
}

/** Round tick box that marks a task done or not done. */
export function DoneToggle({ taskId, done, title }: { taskId: string; done: boolean; title: string }) {
  const { pending, run } = useServerAction();
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={`Mark "${title}" as ${done ? "not done" : "done"}`}
      disabled={pending}
      onClick={() => run(() => setTaskDoneAction(taskId, !done))}
      className={`flex size-[18px] shrink-0 items-center justify-center rounded-full border transition-colors ${
        done ? "border-brand-line bg-brand text-brand-fg" : "border-line-strong bg-surface hover:border-brand-line"
      }`}
    >
      {done ? <Check size={12} strokeWidth={3} aria-hidden /> : null}
    </button>
  );
}

/** Assignee, priority, list and text filters for a project. They live in the URL, so views can be shared. */
export function FilterBar({
  projectId,
  query,
  staff,
  lists,
  types = [],
  tags = [],
  currentUserId,
}: {
  projectId: string;
  query: ProjectQuery;
  staff: PersonLite[];
  lists: ListLite[];
  types?: { id: string; name: string }[];
  /** Tags in use on this project's tasks. */
  tags?: string[];
  currentUserId: string;
}) {
  const router = useRouter();
  const [text, setText] = useState(query.q ?? "");

  function set(key: keyof ProjectQuery, value: string) {
    router.replace(projectHref(projectId, query, { [key]: value || null, task: null }), { scroll: false });
  }

  const active = Boolean(query.assignee || query.priority || query.list || query.type || query.tag || query.q);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        aria-label="Filter by assignee"
        className="select h-8 w-auto"
        value={query.assignee ?? ""}
        onChange={(e) => set("assignee", e.target.value)}
      >
        <option value="">Everyone</option>
        <option value={currentUserId}>Assigned to me</option>
        {staff
          .filter((p) => p.id !== currentUserId)
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
      </select>
      <select
        aria-label="Filter by priority"
        className="select h-8 w-auto"
        value={query.priority ?? ""}
        onChange={(e) => set("priority", e.target.value)}
      >
        <option value="">Any priority</option>
        {PRIORITIES.map((p) => (
          <option key={p} value={p}>
            {PRIORITY_LABEL[p]}
          </option>
        ))}
      </select>
      {lists.length > 1 ? (
        <select
          aria-label="Filter by list"
          className="select h-8 w-auto"
          value={query.list ?? ""}
          onChange={(e) => set("list", e.target.value)}
        >
          <option value="">All lists</option>
          {lists.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      ) : null}
      {types.length > 0 ? (
        <select aria-label="Filter by type" className="select h-8 w-auto" value={query.type ?? ""} onChange={(e) => set("type", e.target.value)}>
          <option value="">Any type</option>
          {types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      ) : null}
      {tags.length > 0 || query.tag ? (
        <select aria-label="Filter by tag" className="select h-8 w-auto" value={query.tag ?? ""} onChange={(e) => set("tag", e.target.value)}>
          <option value="">Any tag</option>
          {[...new Set([...tags, ...(query.tag ? [query.tag] : [])])].map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      ) : null}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          set("q", text.trim());
        }}
      >
        <input
          type="search"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            if (e.target.value === "" && query.q) set("q", "");
          }}
          placeholder="Find in this project"
          aria-label="Find tasks in this project"
          className="input h-8 w-48"
        />
      </form>
      {active ? (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => {
            setText("");
            router.replace(projectHref(projectId, { view: query.view, month: query.month, group: query.group, sort: query.sort, cols: query.cols }), { scroll: false });
          }}
        >
          Clear filters
        </button>
      ) : null}
    </div>
  );
}

type EditableTask = {
  id: string;
  title: string;
  description: string;
  statusId: string;
  priority: Priority;
  startDate: string | null;
  dueDate: string | null;
  estimateMinutes: number | null;
  listId: string | null;
  clientVisible: boolean;
  clientTitle: string;
  typeId: string | null;
  isMilestone: boolean;
};

/** The editable fields of a task. Each field saves on its own when changed. */
export function TaskFields({
  task,
  statuses,
  lists,
  types = [],
  projectShared,
}: {
  task: EditableTask;
  statuses: StatusLite[];
  lists: ListLite[];
  types?: { id: string; name: string }[];
  projectShared: boolean;
}) {
  const { pending, result, run } = useServerAction();
  const save = (patch: TaskPatch) => run(() => updateTaskAction(task.id, patch));

  return (
    <div>
      <input
        defaultValue={task.title}
        aria-label="Task name"
        maxLength={300}
        className="quiet-control -ml-1.5 text-[1.3rem] font-extrabold tracking-tight text-ink"
        onBlur={(e) => {
          const value = e.target.value.trim();
          if (value && value !== task.title) save({ title: value });
          else e.target.value = task.title;
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />

      <dl className="mt-4 grid grid-cols-[7rem_1fr] items-center gap-x-3 gap-y-2">
        <dt className="text-muted">Status</dt>
        <dd>
          <select
            aria-label="Status"
            className="select h-8"
            defaultValue={task.statusId}
            onChange={(e) => save({ statusId: e.target.value })}
          >
            {statuses.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </dd>

        {types.length > 0 ? (
          <>
            <dt className="text-muted">Type</dt>
            <dd>
              <select aria-label="Type" className="select h-8" defaultValue={task.typeId ?? ""} onChange={(e) => save({ typeId: e.target.value || null })}>
                <option value="">No type</option>
                {types.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </dd>
          </>
        ) : null}

        <dt className="text-muted">Priority</dt>
        <dd>
          <select
            aria-label="Priority"
            className="select h-8"
            defaultValue={task.priority}
            onChange={(e) => save({ priority: e.target.value as Priority })}
          >
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {PRIORITY_LABEL[p]}
              </option>
            ))}
          </select>
        </dd>

        <dt className="text-muted">Start date</dt>
        <dd>
          <input
            type="date"
            aria-label="Start date"
            className="input h-8"
            defaultValue={task.startDate ?? ""}
            onChange={(e) => save({ startDate: e.target.value || null })}
          />
        </dd>

        <dt className="text-muted">Due date</dt>
        <dd>
          <input
            type="date"
            aria-label="Due date"
            className="input h-8"
            defaultValue={task.dueDate ?? ""}
            onChange={(e) => save({ dueDate: e.target.value || null })}
          />
        </dd>

        <dt className="text-muted">Estimate</dt>
        <dd>
          <input
            aria-label="Estimate"
            className="input h-8"
            placeholder="e.g. 2h 30m"
            defaultValue={task.estimateMinutes ? formatMinutes(task.estimateMinutes) : ""}
            onBlur={(e) => {
              const before = task.estimateMinutes ? formatMinutes(task.estimateMinutes) : "";
              if (e.target.value.trim() !== before) save({ estimate: e.target.value });
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
        </dd>

        {lists.length > 0 ? (
          <>
            <dt className="text-muted">List</dt>
            <dd>
              <select
                aria-label="List"
                className="select h-8"
                defaultValue={task.listId ?? ""}
                onChange={(e) => save({ listId: e.target.value || null })}
              >
                <option value="">No list</option>
                {lists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </dd>
          </>
        ) : null}

        <dt className="text-muted">Client portal</dt>
        <dd>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              className="checkbox"
              defaultChecked={task.clientVisible}
              onChange={(e) => save({ clientVisible: e.target.checked })}
            />
            <span>
              Show this task to the client
              {projectShared ? null : <span className="text-muted"> (the project is not shared yet)</span>}
            </span>
          </label>
          {task.clientVisible ? (
            <input
              aria-label="Title the client sees"
              className="input mt-1.5 h-8"
              placeholder="Title the client sees, if different"
              maxLength={300}
              defaultValue={task.clientTitle}
              onBlur={(e) => {
                if (e.target.value.trim() !== task.clientTitle) save({ clientTitle: e.target.value });
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
            />
          ) : null}
        </dd>

        <dt className="text-muted">Milestone</dt>
        <dd>
          <label className="flex items-center gap-2">
            <input type="checkbox" className="checkbox" defaultChecked={task.isMilestone} onChange={(e) => save({ isMilestone: e.target.checked })} />
            <span>A date to hit, shown as a diamond on the timeline</span>
          </label>
        </dd>
      </dl>

      <p className="mt-1.5 h-5 text-[0.9rem]" aria-live="polite">
        {pending ? (
          <span className="text-muted">Saving…</span>
        ) : result.error ? (
          <span role="alert" className="text-danger">
            {result.error}
          </span>
        ) : result.ok ? (
          <span className="text-muted">{result.ok}</span>
        ) : null}
      </p>
    </div>
  );
}

/** Tick the people responsible. Saves on each change and notifies anyone newly added. */
export function AssigneePicker({
  taskId,
  staff,
  assigned,
}: {
  taskId: string;
  staff: PersonLite[];
  assigned: PersonLite[];
}) {
  const [selected, setSelected] = useState<string[]>(assigned.map((a) => a.id));
  const { pending, result, run } = useServerAction();
  // Someone assigned earlier may since have been deactivated; keep them listed so they can be removed.
  const people = [...staff, ...assigned.filter((a) => !staff.some((s) => s.id === a.id))];

  function toggle(id: string) {
    const next = selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
    setSelected(next);
    run(() => setAssigneesAction(taskId, next));
  }

  const chosen = people.filter((p) => selected.includes(p.id));

  // Close the list when the person clicks or tabs somewhere else.
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      const el = ref.current;
      if (el?.open && event.target instanceof Node && !el.contains(event.target)) el.open = false;
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  return (
    <details ref={ref} className="relative">
      <summary className="flex min-h-8 cursor-pointer list-none flex-wrap items-center gap-1.5 rounded-lg border border-line-strong px-2 py-1 hover:border-ink">
        {chosen.length === 0 ? (
          <span className="text-faint">Nobody yet</span>
        ) : (
          chosen.map((p) => (
            <span key={p.id} className="chip pl-0.5">
              <Avatar id={p.id} name={p.name} size={18} />
              {p.name}
            </span>
          ))
        )}
        <span className="ml-auto text-[0.87rem] font-semibold text-muted">{pending ? "Saving…" : "Change"}</span>
      </summary>
      <div className="absolute left-0 right-0 z-10 mt-1 max-h-64 overflow-y-auto rounded-lg border border-line-strong bg-surface p-1.5 shadow-[0_8px_24px_rgba(17,17,17,0.12)]">
        {people.map((p) => (
          <label key={p.id} className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-canvas">
            <input
              type="checkbox"
              className="checkbox"
              checked={selected.includes(p.id)}
              onChange={() => toggle(p.id)}
            />
            <Avatar id={p.id} name={p.name} size={20} />
            <span>{p.name}</span>
          </label>
        ))}
        {result.error ? (
          <p role="alert" className="px-2 py-1 text-[0.9rem] text-danger">
            {result.error}
          </p>
        ) : null}
      </div>
    </details>
  );
}

export function CommentForm({ taskId, people = [] }: { taskId: string; people?: PersonLite[] }) {
  const [body, setBody] = useState("");
  const { pending, result, run } = useServerAction();

  function submit() {
    if (!body.trim() || pending) return;
    run(
      () => addCommentAction(taskId, body),
      () => setBody(""),
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="space-y-2"
    >
      <MentionTextarea
        value={body}
        onValue={setBody}
        people={people}
        onSubmit={submit}
        placeholder="Write a comment. Type @ to mention someone. Assignees and watchers are notified."
        aria-label="Comment"
        className="textarea min-h-20"
        maxLength={5000}
      />
      <div className="flex items-center gap-3">
        <button type="submit" className="btn btn-secondary btn-sm" disabled={pending || !body.trim()}>
          {pending ? "Posting…" : "Post comment"}
        </button>
        {result.error ? (
          <span role="alert" className="text-[0.9rem] text-danger">
            {result.error}
          </span>
        ) : null}
      </div>
    </form>
  );
}

/** Start a timer on this task, or stop it if it is the one running. */
export function TimerButton({ taskId, running }: { taskId: string; running: boolean }) {
  const { pending, result, run } = useServerAction();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        className={running ? "btn btn-secondary btn-sm" : "btn btn-primary btn-sm"}
        disabled={pending}
        onClick={() => run(() => (running ? stopTimerAction() : startTimerAction({ taskId })))}
      >
        {running ? <Square size={11} fill="currentColor" aria-hidden /> : <Play size={12} fill="currentColor" aria-hidden />}
        {running ? "Stop timer" : "Start timer"}
      </button>
      {result.error ? (
        <span role="alert" className="text-[0.9rem] text-danger">
          {result.error}
        </span>
      ) : result.ok?.startsWith("Logged") && !running ? (
        <span className="text-[0.9rem] text-muted">{result.ok}</span>
      ) : null}
    </span>
  );
}

/** Add time by hand, against a task or a whole project. */
export function LogTimeForm({
  taskId,
  projects,
  today,
}: {
  taskId?: string;
  projects?: { id: string; name: string }[];
  today: string;
}) {
  return (
    <ActionForm
      action={logTimeAction}
      submitLabel="Log time"
      pendingLabel="Logging…"
      submitClassName="btn btn-secondary btn-sm"
      resetOnSuccess
      className="space-y-2.5"
    >
      {taskId ? <input type="hidden" name="taskId" value={taskId} /> : null}
      <div className="flex flex-wrap gap-2">
        {projects ? (
          <label className="min-w-40 flex-1">
            <span className="label">Project</span>
            <select name="projectId" className="select h-8" required defaultValue="">
              <option value="" disabled>
                Choose a project
              </option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="w-28">
          <span className="label">Time</span>
          <input name="duration" className="input h-8" placeholder="1h 30m" required />
        </label>
        <label className="w-40">
          <span className="label">Day</span>
          <input name="workDate" type="date" className="input h-8" defaultValue={today} max={today} required />
        </label>
        <label className="min-w-40 flex-1">
          <span className="label">Note</span>
          <input name="note" className="input h-8" maxLength={500} placeholder="Optional" />
        </label>
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" name="billable" className="checkbox" defaultChecked />
        Billable to the client
      </label>
    </ActionForm>
  );
}

export function DeleteTaskButton({ taskId, afterHref }: { taskId: string; afterHref: string }) {
  const router = useRouter();
  return (
    <ConfirmButton
      action={() => deleteTaskAction(taskId)}
      label="Delete task"
      confirmLabel="Delete it and its subtasks"
      onDone={() => router.replace(afterHref, { scroll: false })}
    />
  );
}

/** Closes the task panel when Escape is pressed, unless the person is typing in a field. */
export function EscapeToClose({ href }: { href: string }) {
  const router = useRouter();
  useEffect(() => {
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") return;
      const el = document.activeElement;
      if (el instanceof HTMLElement && ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName)) {
        el.blur();
        return;
      }
      router.replace(href, { scroll: false });
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [href, router]);
  return null;
}
