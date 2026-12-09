"use client";

import { useState } from "react";
import { addProjectFieldAction, createFolderAction, createTaskTypeAction, setProjectMembersAction, setProjectPlaceAction, setTaskTypeQaAction } from "@/actions/project-extras";
import { setProjectQaAction } from "@/actions/task-extras";
import { ActionForm, ResultButton, useServerAction } from "./forms";

type Person = { id: string; name: string };

/** Turns the QA workflow on or off for a project. */
export function QaToggle({ projectId, required }: { projectId: string; required: boolean }) {
  return (
    <div data-qa-toggle>
      <p className="mb-2 font-semibold text-ink">{required ? "QA is on for this project." : "QA is off for this project."}</p>
      <ResultButton action={() => setProjectQaAction(projectId, !required)}>{required ? "Turn QA off" : "Require QA on this project"}</ResultButton>
    </div>
  );
}

/** The project's folder, and whether only its team can see it. */
export function ProjectPlaceForm({ projectId, folderId, isPrivate, folders }: { projectId: string; folderId: string | null; isPrivate: boolean; folders: { id: string; name: string }[] }) {
  const [folder, setFolder] = useState(folderId ?? "");
  const [hidden, setHidden] = useState(isPrivate);
  const { pending, result, run } = useServerAction();
  return (
    <form
      className="space-y-3"
      data-project-place
      onSubmit={(e) => {
        e.preventDefault();
        run(() => setProjectPlaceAction(projectId, { folderId: folder || null, isPrivate: hidden }));
      }}
    >
      <label className="block max-w-sm">
        <span className="label">Folder</span>
        <select className="select" value={folder} onChange={(e) => setFolder(e.target.value)}>
          <option value="">No folder</option>
          {folders.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="checkbox mt-1" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
        <span>
          <span className="font-semibold text-ink">Private project</span>
          <span className="block text-muted">Only the team below, the project lead and admins can see it or its tasks.</span>
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn btn-secondary btn-sm" disabled={pending}>
          {pending ? "Saving…" : "Save folder and privacy"}
        </button>
        {result.error ? (
          <span role="alert" className="text-[0.9rem] text-danger">
            {result.error}
          </span>
        ) : result.ok ? (
          <span role="status" className="text-[0.9rem] text-muted">
            {result.ok}
          </span>
        ) : null}
      </div>
    </form>
  );
}

/** Who is on the project's team. */
export function MembersPicker({ projectId, staff, members }: { projectId: string; staff: Person[]; members: { id: string; role: string }[] }) {
  const [picked, setPicked] = useState<string[]>(members.map((m) => m.id));
  const { pending, result, run } = useServerAction();
  const roleOf = new Map(members.map((m) => [m.id, m.role]));
  return (
    <form
      data-project-members
      onSubmit={(e) => {
        e.preventDefault();
        run(() => setProjectMembersAction(projectId, picked));
      }}
    >
      <ul className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
        {staff.map((person) => (
          <li key={person.id}>
            <label className="flex items-center gap-2 py-0.5">
              <input
                type="checkbox"
                className="checkbox"
                checked={picked.includes(person.id)}
                onChange={(e) => setPicked((now) => (e.target.checked ? [...now, person.id] : now.filter((id) => id !== person.id)))}
              />
              <span className="text-ink">{person.name}</span>
              {roleOf.get(person.id) ? <span className="text-muted">{roleOf.get(person.id)}</span> : null}
            </label>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="submit" className="btn btn-secondary btn-sm" disabled={pending}>
          {pending ? "Saving…" : "Save team"}
        </button>
        {result.error ? (
          <span role="alert" className="text-[0.9rem] text-danger">
            {result.error}
          </span>
        ) : result.ok ? (
          <span role="status" className="text-[0.9rem] text-muted">
            {result.ok}
          </span>
        ) : null}
      </div>
    </form>
  );
}

/** Adds a field that only this project's tasks have. */
export function ProjectFieldForm({ projectId }: { projectId: string }) {
  return (
    <ActionForm action={addProjectFieldAction} submitLabel="Add field" pendingLabel="Adding…" className="flex flex-wrap items-end gap-3" resetOnSuccess>
      <input type="hidden" name="projectId" value={projectId} />
      <label className="block">
        <span className="label">Field name</span>
        <input name="label" required maxLength={80} className="input w-56" placeholder="Target keyword" />
      </label>
      <label className="block">
        <span className="label">Kind</span>
        <select name="type" className="select w-40" defaultValue="text">
          <option value="text">Text</option>
          <option value="number">Number</option>
          <option value="date">Date</option>
          <option value="checkbox">Tick box</option>
          <option value="url">Link</option>
        </select>
      </label>
    </ActionForm>
  );
}

/** One kind of task: who reviews it and which QA checklist the reviewer works through. */
export function TaskTypeRow({
  type,
  staff,
  checklists,
}: {
  type: { id: string; name: string; color: string; reviewerId: string | null; qaTemplateId: string | null };
  staff: Person[];
  checklists: { id: string; name: string }[];
}) {
  const [reviewerId, setReviewerId] = useState(type.reviewerId ?? "");
  const [qaTemplateId, setQaTemplateId] = useState(type.qaTemplateId ?? "");
  const { pending, result, run } = useServerAction();
  const save = (next: { reviewerId: string; qaTemplateId: string }) => run(() => setTaskTypeQaAction(type.id, { reviewerId: next.reviewerId || null, qaTemplateId: next.qaTemplateId || null }));
  return (
    <tr data-task-type={type.name}>
      <td className="font-semibold text-ink">
        <span aria-hidden className="mr-2 inline-block size-2.5 rounded-full" style={{ background: type.color }} />
        {type.name}
      </td>
      <td>
        <select
          aria-label={`Reviewer for ${type.name} tasks`}
          className="select h-8"
          value={reviewerId}
          disabled={pending}
          onChange={(e) => {
            setReviewerId(e.target.value);
            save({ reviewerId: e.target.value, qaTemplateId });
          }}
        >
          <option value="">The project lead</option>
          {staff.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </td>
      <td>
        <select
          aria-label={`QA checklist for ${type.name} tasks`}
          className="select h-8"
          value={qaTemplateId}
          disabled={pending}
          onChange={(e) => {
            setQaTemplateId(e.target.value);
            save({ reviewerId, qaTemplateId: e.target.value });
          }}
        >
          <option value="">No checklist</option>
          {checklists.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {result.error ? (
          <span role="alert" className="ml-2 text-[0.9rem] text-danger">
            {result.error}
          </span>
        ) : null}
      </td>
    </tr>
  );
}

export function TaskTypeForm() {
  return (
    <ActionForm action={createTaskTypeAction} submitLabel="Add type" pendingLabel="Adding…" className="flex flex-wrap items-end gap-3" resetOnSuccess>
      <label className="block">
        <span className="label">New task type</span>
        <input name="name" required maxLength={40} className="input w-56" placeholder="Reporting" />
      </label>
    </ActionForm>
  );
}

export function FolderForm() {
  return (
    <ActionForm action={createFolderAction} submitLabel="Add folder" pendingLabel="Adding…" className="flex flex-wrap items-end gap-3" resetOnSuccess>
      <label className="block">
        <span className="label">New folder</span>
        <input name="name" required maxLength={60} className="input w-56" placeholder="Partnerships" />
      </label>
    </ActionForm>
  );
}
