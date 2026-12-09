"use client";

import { Bold, Eye, EyeOff, Heading2, Image as ImageIcon, Italic, Link2, List, Plus, Repeat, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type KeyboardEvent, type ReactNode, type TextareaHTMLAttributes } from "react";
import {
  addChecklistItemAction,
  addDependencyAction,
  addTaskLinkAction,
  deleteChecklistItemAction,
  removeDependencyAction,
  removeTaskLinkAction,
  reviewTaskAction,
  setRecurrenceAction,
  setTagsAction,
  setTaskArchivedAction,
  setWatchingAction,
  updateChecklistItemAction,
  type RepeatInput,
} from "@/actions/task-extras";
import { updateTaskAction } from "@/actions/tasks";
import type { Recurrence } from "@/db/schema";
import type { FormState } from "@/lib/forms";
import { ResultButton, useServerAction } from "./forms";

type Person = { id: string; name: string };

function Outcome({ pending, result }: { pending: boolean; result: FormState }) {
  if (pending) return <span className="text-[0.9rem] text-muted">Saving…</span>;
  if (result.error)
    return (
      <span role="alert" className="text-[0.9rem] text-danger">
        {result.error}
      </span>
    );
  if (result.ok)
    return (
      <span role="status" className="text-[0.9rem] text-muted">
        {result.ok}
      </span>
    );
  return null;
}

// Mentions -------------------------------------------------------------------

const MENTION_TAIL = /(^|[\s(])@([\p{L}\p{N}][\p{L}\p{N} .'-]{0,40}|)$/u;

/** A textarea that offers the team's names once someone types @. Choosing one writes "@Full Name". */
export function MentionTextarea({
  value,
  onValue,
  people,
  onSubmit,
  ...rest
}: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange"> & { value: string; onValue: (value: string) => void; people: Person[]; onSubmit?: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const matches = query === null ? [] : people.filter((p) => p.name.toLowerCase().startsWith(query.toLowerCase())).slice(0, 6);

  function look(el: HTMLTextAreaElement) {
    const before = el.value.slice(0, el.selectionStart);
    const found = MENTION_TAIL.exec(before);
    setQuery(found ? found[2] : null);
    setActive(0);
  }

  function choose(person: Person) {
    const el = ref.current;
    if (!el) return;
    const caret = el.selectionStart;
    const before = value.slice(0, caret);
    const found = MENTION_TAIL.exec(before);
    if (!found) return;
    const start = before.length - found[2].length - 1;
    const next = `${value.slice(0, start)}@${person.name} ${value.slice(caret)}`;
    onValue(next);
    setQuery(null);
    requestAnimationFrame(() => {
      el.focus();
      const at = start + person.name.length + 2;
      el.setSelectionRange(at, at);
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (matches.length > 0) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        setActive((a) => (a + (event.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
        return;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        choose(matches[active]);
        return;
      }
      if (event.key === "Escape") {
        event.stopPropagation();
        setQuery(null);
        return;
      }
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && onSubmit) {
      event.preventDefault();
      onSubmit();
    }
  }

  return (
    <div className="relative">
      <textarea
        {...rest}
        ref={ref}
        value={value}
        onChange={(e) => {
          onValue(e.target.value);
          look(e.target);
        }}
        onKeyDown={onKeyDown}
        onClick={(e) => look(e.currentTarget)}
        onBlur={() => setTimeout(() => setQuery(null), 150)}
      />
      {matches.length > 0 ? (
        <div role="listbox" aria-label="People to mention" className="absolute left-0 z-30 mt-1 w-64 overflow-hidden rounded-lg border border-line-strong bg-surface shadow-lg">
          {matches.map((person, index) => (
            <button
              key={person.id}
              type="button"
              role="option"
              aria-selected={index === active}
              tabIndex={-1}
              className={`block w-full px-3 py-1.5 text-left font-semibold ${index === active ? "bg-brand-soft text-ink" : "text-body hover:bg-subtle"}`}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(person);
              }}
            >
              {person.name}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// Description ------------------------------------------------------------------

const TOOLS: { label: string; icon: typeof Bold; before: string; after: string; sample: string; line?: boolean }[] = [
  { label: "Heading", icon: Heading2, before: "## ", after: "", sample: "Heading", line: true },
  { label: "Bold", icon: Bold, before: "**", after: "**", sample: "bold text" },
  { label: "Italic", icon: Italic, before: "*", after: "*", sample: "italic text" },
  { label: "List", icon: List, before: "- ", after: "", sample: "List item", line: true },
  { label: "Link", icon: Link2, before: "[", after: "](https://)", sample: "link text" },
  { label: "Image", icon: ImageIcon, before: "![", after: "](https://)", sample: "what the image shows" },
];

/** The task description: shown formatted, edited as text with a small toolbar. `children` is the formatted view. */
export function DescriptionEditor({ taskId, text, people, children }: { taskId: string; text: string; people: Person[]; children: ReactNode }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  const { pending, result, run } = useServerAction();
  const box = useRef<HTMLDivElement>(null);

  function insert(tool: (typeof TOOLS)[number]) {
    const el = box.current?.querySelector("textarea");
    if (!el) return;
    const { selectionStart: from, selectionEnd: to } = el;
    const picked = draft.slice(from, to) || tool.sample;
    const lead = tool.line && from > 0 && draft[from - 1] !== "\n" ? "\n" : "";
    const next = `${draft.slice(0, from)}${lead}${tool.before}${picked}${tool.after}${draft.slice(to)}`;
    setDraft(next);
    requestAnimationFrame(() => {
      el.focus();
      const start = from + lead.length + tool.before.length;
      el.setSelectionRange(start, start + picked.length);
    });
  }

  if (!editing) {
    return (
      <div data-description>
        <div className="mb-1 flex items-center gap-3">
          <span className="label mb-0">Description</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setDraft(text); setEditing(true); }}>
            {text ? "Edit" : "Add a description"}
          </button>
        </div>
        {text ? children : <p className="text-muted">What needs to happen, links, acceptance notes.</p>}
      </div>
    );
  }

  return (
    <div data-description ref={box}>
      <span className="label">Description</span>
      <div className="mb-1 flex flex-wrap gap-1" role="toolbar" aria-label="Formatting">
        {TOOLS.map((tool) => (
          <button key={tool.label} type="button" className="btn btn-ghost btn-sm" title={tool.label} aria-label={tool.label} onClick={() => insert(tool)}>
            <tool.icon size={15} aria-hidden />
          </button>
        ))}
      </div>
      <MentionTextarea
        value={draft}
        onValue={setDraft}
        people={people}
        aria-label="Description"
        className="textarea min-h-36"
        maxLength={20000}
        placeholder="Write with **bold**, ## headings and - lists. Type @ to mention someone. A Loom or Figma link on its own line shows as an embed."
      />
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={pending}
          onClick={() => run(() => updateTaskAction(taskId, { description: draft }), () => setEditing(false))}
        >
          {pending ? "Saving…" : "Save description"}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>
          Cancel
        </button>
        {result.error ? (
          <span role="alert" className="text-[0.9rem] text-danger">
            {result.error}
          </span>
        ) : null}
      </div>
    </div>
  );
}

// Checklist ------------------------------------------------------------------

export type ChecklistLine = { id: string; title: string; done: boolean; assigneeId: string | null; assigneeName: string | null; dueDate: string | null };

export function Checklist({ taskId, items, staff, qa = false, canTick = true }: { taskId: string; items: ChecklistLine[]; staff: Person[]; qa?: boolean; canTick?: boolean }) {
  const [title, setTitle] = useState("");
  const { pending, result, run } = useServerAction();
  // A tick shows at once and is confirmed by the server; a refusal puts it back.
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const stamp = items.map((i) => `${i.id}:${i.done}`).join(",");
  const [seen, setSeen] = useState(stamp);
  if (seen !== stamp) {
    setSeen(stamp);
    setTicked({});
  }
  const isDone = (item: ChecklistLine) => ticked[item.id] ?? item.done;
  const done = items.filter(isDone).length;
  const tick = (item: ChecklistLine, value: boolean) => {
    setTicked((now) => ({ ...now, [item.id]: value }));
    run(async () => {
      const outcome = await updateChecklistItemAction(item.id, { done: value }, taskId);
      if (outcome.error) setTicked((now) => ({ ...now, [item.id]: item.done }));
      return outcome;
    });
  };

  return (
    <div data-checklist={qa ? "qa" : "item"}>
      {items.length > 0 ? (
        <p className="tabular mb-1 text-[0.9rem] font-semibold text-muted">
          {done}/{items.length} done
        </p>
      ) : null}
      <ul>
        {items.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line py-1.5" data-line-done={isDone(item)}>
            <label className="flex min-w-0 flex-1 items-center gap-2">
              <input type="checkbox" className="checkbox" checked={isDone(item)} disabled={!canTick || pending} onChange={(e) => tick(item, e.target.checked)} />
              <span className={isDone(item) ? "text-muted line-through" : "text-ink"}>{item.title}</span>
            </label>
            {qa ? null : (
              <>
                <select
                  aria-label={`Who does "${item.title}"`}
                  className="select h-8 w-36"
                  value={item.assigneeId ?? ""}
                  onChange={(e) => run(() => updateChecklistItemAction(item.id, { assigneeId: e.target.value || null }, taskId))}
                >
                  <option value="">Anyone</option>
                  {staff.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <input
                  type="date"
                  aria-label={`Due date of "${item.title}"`}
                  className="input h-8 w-36"
                  defaultValue={item.dueDate ?? ""}
                  onChange={(e) => run(() => updateChecklistItemAction(item.id, { dueDate: e.target.value || null }, taskId))}
                />
                <button type="button" className="btn btn-ghost btn-sm text-danger" aria-label={`Remove "${item.title}"`} onClick={() => run(() => deleteChecklistItemAction(item.id))}>
                  <Trash2 size={14} aria-hidden />
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      {qa ? null : (
        <form
          className="mt-1 flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!title.trim()) return;
            run(() => addChecklistItemAction(taskId, title), () => setTitle(""));
          }}
        >
          <Plus size={15} className="text-muted" aria-hidden />
          <input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="New checklist line" placeholder="Add a checklist line and press Enter" maxLength={300} className="quiet-control flex-1" />
        </form>
      )}
      <Outcome pending={false} result={result.error ? result : {}} />
    </div>
  );
}

// Dependencies ---------------------------------------------------------------

export type TaskRefLite = { id: string; number: number; title: string; projectId: string; projectKey: string; done: boolean };

export function Dependencies({
  taskId,
  blockedBy,
  blocking,
  choices,
  projectKey,
  hrefFor,
}: {
  taskId: string;
  blockedBy: TaskRefLite[];
  blocking: TaskRefLite[];
  choices: { id: string; number: number; title: string; done: boolean }[];
  projectKey: string;
  hrefFor: Record<string, string>;
}) {
  const [picked, setPicked] = useState("");
  const { pending, result, run } = useServerAction();
  const open = blockedBy.filter((t) => !t.done);
  const taken = new Set(blockedBy.map((t) => t.id));

  const row = (task: TaskRefLite, removable: boolean) => (
    <li key={task.id} className="flex items-center gap-3 border-b border-line py-1.5">
      <span className="tabular w-20 shrink-0 font-semibold text-muted">
        {task.projectKey}-{task.number}
      </span>
      <Link href={hrefFor[task.id] ?? `/projects/${task.projectId}?task=${task.id}`} scroll={false} className={`min-w-0 flex-1 truncate font-semibold hover:underline ${task.done ? "text-muted line-through" : "text-ink"}`}>
        {task.title}
      </Link>
      <span className="chip">{task.done ? "Done" : "Open"}</span>
      {removable ? (
        <button type="button" className="btn btn-ghost btn-sm" aria-label={`Stop waiting for ${task.projectKey}-${task.number}`} onClick={() => run(() => removeDependencyAction(taskId, task.id))}>
          <X size={14} aria-hidden />
        </button>
      ) : null}
    </li>
  );

  return (
    <div data-dependencies>
      {open.length > 0 ? (
        <p className="alert alert-error mb-2" data-blocked-warning>
          Blocked: this task waits for {open.map((t) => `${t.projectKey}-${t.number}`).join(", ")}, which {open.length === 1 ? "is" : "are"} still open.
        </p>
      ) : null}
      {blockedBy.length > 0 ? (
        <>
          <p className="label">Waits for</p>
          <ul className="mb-3">{blockedBy.map((t) => row(t, true))}</ul>
        </>
      ) : null}
      {blocking.length > 0 ? (
        <>
          <p className="label">Blocks</p>
          <ul className="mb-3">{blocking.map((t) => row(t, false))}</ul>
        </>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Task this one waits for" className="select h-8 max-w-xs flex-1" value={picked} onChange={(e) => setPicked(e.target.value)}>
          <option value="">This task waits for…</option>
          {choices
            .filter((c) => !taken.has(c.id))
            .map((c) => (
              <option key={c.id} value={c.id}>
                {projectKey}-{c.number} {c.title}
                {c.done ? " (done)" : ""}
              </option>
            ))}
        </select>
        <button type="button" className="btn btn-secondary btn-sm" disabled={!picked || pending} onClick={() => run(() => addDependencyAction(taskId, picked), () => setPicked(""))}>
          Add
        </button>
        <Outcome pending={pending} result={result} />
      </div>
    </div>
  );
}

// Watchers and tags ------------------------------------------------------------

export function Watchers({ taskId, watchers, meId, staff }: { taskId: string; watchers: Person[]; meId: string; staff: Person[] }) {
  const { pending, result, run } = useServerAction();
  const watching = watchers.some((w) => w.id === meId);
  const others = staff.filter((p) => !watchers.some((w) => w.id === p.id));
  return (
    <div data-watchers className="flex flex-wrap items-center gap-2">
      {watchers.map((w) => (
        <span key={w.id} className="chip">
          {w.name}
          <button type="button" className="ml-1" aria-label={`Remove ${w.name} from watchers`} onClick={() => run(() => setWatchingAction(taskId, w.id, false))}>
            <X size={12} aria-hidden />
          </button>
        </span>
      ))}
      <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => run(() => setWatchingAction(taskId, meId, !watching))}>
        {watching ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
        {watching ? "Stop watching" : "Watch"}
      </button>
      <select aria-label="Add a watcher" className="select h-8 w-44" value="" onChange={(e) => e.target.value && run(() => setWatchingAction(taskId, e.target.value, true))}>
        <option value="">Add a watcher…</option>
        {others.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      {result.error ? <Outcome pending={false} result={result} /> : null}
    </div>
  );
}

export function TagEditor({ taskId, tags, allTags }: { taskId: string; tags: { id: string; name: string; color: string }[]; allTags: { name: string }[] }) {
  const [draft, setDraft] = useState("");
  const { pending, result, run } = useServerAction();
  const names = tags.map((t) => t.name);
  const save = (next: string[]) => run(() => setTagsAction(taskId, next), () => setDraft(""));
  return (
    <div data-tags className="flex flex-wrap items-center gap-2">
      {tags.map((tag) => (
        <span key={tag.id} className="chip" style={{ borderColor: tag.color }}>
          <span aria-hidden className="mr-1 inline-block size-2 rounded-full" style={{ background: tag.color }} />
          {tag.name}
          <button type="button" className="ml-1" aria-label={`Remove the tag ${tag.name}`} onClick={() => save(names.filter((n) => n !== tag.name))}>
            <X size={12} aria-hidden />
          </button>
        </span>
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const name = draft.trim();
          if (name && !names.some((n) => n.toLowerCase() === name.toLowerCase())) save([...names, name]);
        }}
      >
        <input value={draft} onChange={(e) => setDraft(e.target.value)} list={`tags-${taskId}`} aria-label="Add a tag" placeholder="Add a tag" maxLength={40} className="input h-8 w-36" disabled={pending} />
        <datalist id={`tags-${taskId}`}>
          {allTags
            .filter((t) => !names.includes(t.name))
            .map((t) => (
              <option key={t.name} value={t.name} />
            ))}
        </datalist>
      </form>
      {result.error ? <Outcome pending={false} result={result} /> : null}
    </div>
  );
}

// Links ----------------------------------------------------------------------

export type LinkChoices = Partial<Record<"deal" | "client" | "invoice", { id: string; label: string }[]>>;
const LINK_LABEL = { deal: "Deal", client: "Client", invoice: "Invoice" } as const;

export function TaskLinks({ taskId, links, choices }: { taskId: string; links: { id: string; type: "deal" | "client" | "invoice"; label: string; href: string | null }[]; choices: LinkChoices }) {
  const kinds = (Object.keys(LINK_LABEL) as (keyof typeof LINK_LABEL)[]).filter((k) => choices[k]);
  const [kind, setKind] = useState<keyof typeof LINK_LABEL>(kinds[0] ?? "client");
  const [picked, setPicked] = useState("");
  const { pending, result, run } = useServerAction();
  return (
    <div data-task-links>
      <ul className="mb-2">
        {links.map((link) => (
          <li key={link.id} className="flex items-center gap-3 border-b border-line py-1.5">
            <span className="chip">{LINK_LABEL[link.type]}</span>
            {link.href ? (
              <Link href={link.href} className="link min-w-0 flex-1 truncate">
                {link.label}
              </Link>
            ) : (
              <span className="min-w-0 flex-1 text-muted">{link.label}</span>
            )}
            <button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove the link to ${link.label}`} onClick={() => run(() => removeTaskLinkAction(link.id))}>
              <X size={14} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {kinds.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Kind of record to link" className="select h-8 w-28" value={kind} onChange={(e) => { setKind(e.target.value as keyof typeof LINK_LABEL); setPicked(""); }}>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {LINK_LABEL[k]}
              </option>
            ))}
          </select>
          <select aria-label="Record to link" className="select h-8 max-w-xs flex-1" value={picked} onChange={(e) => setPicked(e.target.value)}>
            <option value="">Choose…</option>
            {(choices[kind] ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <button type="button" className="btn btn-secondary btn-sm" disabled={!picked || pending} onClick={() => run(() => addTaskLinkAction(taskId, kind, picked), () => setPicked(""))}>
            Link
          </button>
          <Outcome pending={pending} result={result} />
        </div>
      ) : null}
    </div>
  );
}

// Repeat ---------------------------------------------------------------------

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export function RepeatControl({ taskId, rule, summary }: { taskId: string; rule: Recurrence | null; summary: string | null }) {
  const [form, setForm] = useState<RepeatInput>({
    every: rule?.every ?? "none",
    interval: String(rule?.interval ?? 1),
    weekdays: (rule?.weekdays ?? []).map(String),
    dayOfMonth: rule?.dayOfMonth ? String(rule.dayOfMonth) : "",
    nth: String(rule?.nth ?? 1),
    weekday: String(rule?.weekday ?? 1),
    mode: rule?.mode ?? "schedule",
  });
  const { pending, result, run } = useServerAction();
  const set = (patch: Partial<RepeatInput>) => setForm((f) => ({ ...f, ...patch }));
  const unit = form.every === "day" ? "day(s)" : form.every === "week" ? "week(s)" : "month(s)";

  return (
    <details className="rounded-lg border border-line px-3 py-2" data-repeat>
      <summary className="cursor-pointer font-semibold text-ink">
        <Repeat size={14} className="mr-1.5 inline" aria-hidden />
        {summary ?? "Does not repeat"}
      </summary>
      <div className="space-y-3 pt-3">
        <div className="flex flex-wrap items-end gap-3">
          <label>
            <span className="label">Repeats</span>
            <select className="select h-8 w-48" value={form.every} onChange={(e) => set({ every: e.target.value })} aria-label="How the task repeats">
              <option value="none">Does not repeat</option>
              <option value="day">Daily</option>
              <option value="week">Weekly</option>
              <option value="month">Monthly, on a day</option>
              <option value="nth_weekday">Monthly, on a weekday</option>
            </select>
          </label>
          {form.every !== "none" ? (
            <label>
              <span className="label">Every</span>
              <span className="flex items-center gap-2">
                <input type="number" min={1} max={365} className="input h-8 w-20" value={form.interval} onChange={(e) => set({ interval: e.target.value })} aria-label="Every how many" />
                <span className="text-muted">{unit}</span>
              </span>
            </label>
          ) : null}
          {form.every === "month" ? (
            <label>
              <span className="label">On day</span>
              <input type="number" min={1} max={31} className="input h-8 w-20" value={form.dayOfMonth} placeholder="same" onChange={(e) => set({ dayOfMonth: e.target.value })} aria-label="Day of the month" />
            </label>
          ) : null}
          {form.every === "nth_weekday" ? (
            <>
              <label>
                <span className="label">On the</span>
                <select className="select h-8 w-28" value={form.nth} onChange={(e) => set({ nth: e.target.value })} aria-label="Which one in the month">
                  <option value="1">first</option>
                  <option value="2">second</option>
                  <option value="3">third</option>
                  <option value="4">fourth</option>
                  <option value="-1">last</option>
                </select>
              </label>
              <label>
                <span className="label">Weekday</span>
                <select className="select h-8 w-28" value={form.weekday} onChange={(e) => set({ weekday: e.target.value })} aria-label="Weekday">
                  {DAY_ORDER.map((d) => (
                    <option key={d} value={d}>
                      {DAYS[d]}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : null}
        </div>
        {form.every === "week" ? (
          <fieldset>
            <legend className="label">On these days (none keeps the task&apos;s own weekday)</legend>
            <div className="flex flex-wrap gap-3">
              {DAY_ORDER.map((d) => (
                <label key={d} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    className="checkbox"
                    checked={form.weekdays.includes(String(d))}
                    onChange={(e) => set({ weekdays: e.target.checked ? [...form.weekdays, String(d)] : form.weekdays.filter((w) => w !== String(d)) })}
                  />
                  {DAYS[d]}
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}
        {form.every !== "none" ? (
          <fieldset>
            <legend className="label">The next task is made</legend>
            <label className="flex items-center gap-2">
              <input type="radio" name={`mode-${taskId}`} checked={form.mode === "schedule"} onChange={() => set({ mode: "schedule" })} />
              On schedule, whether or not this one is finished
            </label>
            <label className="mt-1 flex items-center gap-2">
              <input type="radio" name={`mode-${taskId}`} checked={form.mode === "after_completion"} onChange={() => set({ mode: "after_completion" })} />
              When this one is closed
            </label>
          </fieldset>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => run(() => setRecurrenceAction(taskId, form))}>
            Save repeat
          </button>
          <Outcome pending={pending} result={result} />
        </div>
      </div>
    </details>
  );
}

// QA -------------------------------------------------------------------------

export function QaReviewForm({ taskId, openLines }: { taskId: string; openLines: number }) {
  const [comment, setComment] = useState("");
  const [reason, setReason] = useState("");
  const { pending, result, run } = useServerAction();
  return (
    <div className="mt-3 space-y-3 rounded-lg border border-line-strong p-3" data-qa-review>
      <label className="block">
        <span className="label">Comment for the person who did the work</span>
        <textarea className="textarea min-h-16" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={2000} aria-label="Review comment" />
      </label>
      {openLines > 0 ? (
        <label className="block">
          <span className="label">
            Reason for approving with {openLines} line{openLines === 1 ? "" : "s"} unticked
          </span>
          <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} aria-label="Reason for approving with lines unticked" />
        </label>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => run(() => reviewTaskAction(taskId, { result: "approved", comment, reason }))}>
          Approve
        </button>
        <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => run(() => reviewTaskAction(taskId, { result: "changes_needed", comment, reason: "" }))}>
          Request changes
        </button>
        <Outcome pending={pending} result={result} />
      </div>
    </div>
  );
}

export function ArchiveTaskButton({ taskId, archived }: { taskId: string; archived: boolean }) {
  return (
    <ResultButton action={() => setTaskArchivedAction(taskId, !archived)} className="btn btn-ghost btn-sm">
      {archived ? "Restore" : "Archive"}
    </ResultButton>
  );
}
