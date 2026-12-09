"use client";

import { useState } from "react";
import { setProjectMembersAction, setProjectPlaceAction } from "@/actions/project-extras";
import { setProjectQaAction } from "@/actions/task-extras";
import { ResultButton, useServerAction } from "./forms";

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
