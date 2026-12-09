"use client";

import { Bookmark, Columns3 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { deleteViewAction, saveViewAction } from "@/actions/project-extras";
import { COLUMN_LABEL, GROUPS, GROUP_LABEL, SORTS, SORT_LABEL, TABLE_COLUMNS, readColumns, readGroup, readSort, writeColumns, type TableColumn } from "@/lib/task-views";
import { projectHref, type ProjectQuery } from "@/lib/urls";
import { useServerAction } from "./forms";

export type SavedView = { id: string; name: string; params: string; shared: boolean; ownerId: string };

/** The settings a saved view keeps: the view, its filters, grouping, order and columns. Never the open task. */
const KEPT: (keyof ProjectQuery)[] = ["view", "assignee", "priority", "list", "type", "tag", "q", "group", "sort", "cols"];

function paramsOf(query: ProjectQuery): string {
  const sp = new URLSearchParams();
  for (const key of KEPT) if (query[key]) sp.set(key, query[key] as string);
  return sp.toString();
}

/** Grouping, order, the table's columns and the project's saved views. */
export function ViewOptions({
  projectId,
  query,
  view,
  savedViews,
  currentUserId,
  canShare,
  canRemoveAny,
}: {
  projectId: string;
  query: ProjectQuery;
  view: string;
  savedViews: SavedView[];
  currentUserId: string;
  /** People who can edit projects may share a view with everyone on the project. */
  canShare: boolean;
  canRemoveAny: boolean;
}) {
  const router = useRouter();
  const set = (key: keyof ProjectQuery, value: string | null) => router.replace(projectHref(projectId, query, { [key]: value, task: null }), { scroll: false });
  const columns = readColumns(query.cols);
  const current = paramsOf(query);
  const applied = savedViews.find((v) => v.params === current);

  return (
    <div className="flex flex-wrap items-center gap-2" data-view-options>
      {view === "list" ? (
        <label className="inline-flex items-center gap-1.5 text-muted">
          Group by
          <select className="select h-8 w-auto" value={readGroup(query.group)} onChange={(e) => set("group", e.target.value === "status" ? null : e.target.value)}>
            {GROUPS.map((g) => (
              <option key={g} value={g}>
                {GROUP_LABEL[g]}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {view === "list" || view === "table" ? (
        <label className="inline-flex items-center gap-1.5 text-muted">
          Sort by
          <select className="select h-8 w-auto" value={readSort(query.sort)} onChange={(e) => set("sort", e.target.value === "manual" ? null : e.target.value)}>
            {SORTS.map((s) => (
              <option key={s} value={s}>
                {SORT_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {view === "table" ? (
        <details className="relative" data-columns>
          <summary className="btn btn-secondary btn-sm cursor-pointer list-none">
            <Columns3 size={14} aria-hidden /> Columns
          </summary>
          <div className="absolute right-0 z-30 mt-1 w-48 rounded-lg border border-line-strong bg-surface p-3 shadow-lg">
            {TABLE_COLUMNS.map((column) => (
              <label key={column} className="flex items-center gap-2 py-1 text-body">
                <input
                  type="checkbox"
                  checked={columns.includes(column)}
                  onChange={(e) => {
                    const next: TableColumn[] = e.target.checked ? [...columns, column] : columns.filter((c) => c !== column);
                    set("cols", writeColumns(next));
                  }}
                />
                {COLUMN_LABEL[column]}
              </label>
            ))}
          </div>
        </details>
      ) : null}
      <SavedViews projectId={projectId} views={savedViews} current={current} appliedId={applied?.id ?? null} currentUserId={currentUserId} canShare={canShare} canRemoveAny={canRemoveAny} />
    </div>
  );
}

function SavedViews({
  projectId,
  views,
  current,
  appliedId,
  currentUserId,
  canShare,
  canRemoveAny,
}: {
  projectId: string;
  views: SavedView[];
  current: string;
  appliedId: string | null;
  currentUserId: string;
  canShare: boolean;
  canRemoveAny: boolean;
}) {
  const { pending, result, run, clear } = useServerAction();
  const [name, setName] = useState("");
  const [shared, setShared] = useState(false);
  const applied = views.find((v) => v.id === appliedId);

  return (
    <details className="relative" data-saved-views>
      <summary className="btn btn-secondary btn-sm cursor-pointer list-none">
        <Bookmark size={14} aria-hidden /> {applied ? applied.name : "Saved views"}
        {views.length > 0 && !applied ? <span className="tabular text-muted">{views.length}</span> : null}
      </summary>
      <div className="absolute right-0 z-30 mt-1 w-80 rounded-lg border border-line-strong bg-surface p-3 shadow-lg">
        {views.length === 0 ? <p className="mb-3 text-muted">No saved views yet. Set the view, filters and order you want, then save them here.</p> : null}
        <ul className="mb-3 space-y-1">
          {views.map((v) => (
            <li key={v.id} className="flex items-center gap-2">
              <Link
                href={`/projects/${projectId}${v.params ? `?${v.params}` : ""}`}
                scroll={false}
                aria-current={v.id === appliedId ? "true" : undefined}
                className={`min-w-0 flex-1 truncate rounded px-2 py-1 font-semibold hover:bg-subtle ${v.id === appliedId ? "bg-brand-soft text-ink" : "text-body"}`}
              >
                {v.name}
              </Link>
              <span className="shrink-0 text-[0.86rem] text-muted">{v.shared ? "Shared" : "Only you"}</span>
              {v.ownerId === currentUserId || canRemoveAny ? (
                <button type="button" className="btn btn-ghost btn-sm" disabled={pending} aria-label={`Remove the view ${v.name}`} onClick={() => run(() => deleteViewAction(v.id))}>
                  Remove
                </button>
              ) : null}
            </li>
          ))}
        </ul>
        <form
          className="space-y-2 border-t border-line pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => saveViewAction(projectId, name, current, shared),
              () => {
                setName("");
                setShared(false);
              },
            );
          }}
        >
          <label className="block font-semibold text-ink" htmlFor="saved-view-name">
            Save what is on screen as a view
          </label>
          <input
            id="saved-view-name"
            className="input h-8"
            value={name}
            maxLength={60}
            placeholder="For example: My overdue tasks"
            onChange={(e) => {
              setName(e.target.value);
              clear();
            }}
          />
          {canShare ? (
            <label className="flex items-center gap-2 text-body">
              <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
              Share with everyone on this project
            </label>
          ) : null}
          <button type="submit" className="btn btn-primary btn-sm" disabled={pending || name.trim() === ""}>
            Save view
          </button>
          <p className="min-h-5 text-[0.9rem]" aria-live="polite">
            {result.error ? (
              <span role="alert" className="text-danger">
                {result.error}
              </span>
            ) : result.ok ? (
              <span className="text-muted">{result.ok}</span>
            ) : null}
          </p>
        </form>
      </div>
    </details>
  );
}
