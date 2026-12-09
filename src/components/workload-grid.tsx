"use client";

import Link from "next/link";
import { useState, type DragEvent } from "react";
import { reassignTaskAction, setCapacityAction } from "@/actions/project-extras";
import { addDays, formatDate, formatHours } from "@/lib/format";
import type { LoadCell, LoadLevel } from "@/lib/workload";
import { useServerAction } from "./forms";

type Row = { id: string; name: string; weekly: number; cells: LoadCell[] };
type Picked = { taskId: string; fromUserId: string; ref: string };

const LEVEL_CLASS: Record<LoadLevel, string> = {
  free: "bg-surface",
  ok: "bg-brand-soft",
  full: "bg-[#FFF3D6]",
  over: "bg-[#FDE2E2]",
};
const LEVEL_WORD: Record<LoadLevel, string> = { free: "Nothing due", ok: "Has room", full: "Nearly full", over: "Over capacity" };

/**
 * People down the side, weeks across. Each cell is coloured by how full the
 * week is. Drag a task onto another person's cell to hand it over, or click
 * it and choose the person from the bar that appears.
 */
export function WorkloadGrid({
  rows,
  weekStarts,
  today,
  canEdit,
  canSetCapacity,
  undated,
  unestimated,
}: {
  rows: Row[];
  weekStarts: string[];
  today: string;
  canEdit: boolean;
  canSetCapacity: boolean;
  undated: number;
  unestimated: number;
}) {
  const [picked, setPicked] = useState<Picked | null>(null);
  const [target, setTarget] = useState("");
  const [over, setOver] = useState<string | null>(null);
  const { pending, result, run } = useServerAction();

  const reassign = (move: Picked, toUserId: string) => {
    if (!toUserId || toUserId === move.fromUserId) return;
    run(
      () => reassignTaskAction(move.taskId, move.fromUserId, toUserId),
      () => {
        setPicked(null);
        setTarget("");
      },
    );
  };

  function onDrop(event: DragEvent<HTMLTableCellElement>, userId: string) {
    event.preventDefault();
    setOver(null);
    try {
      const move = JSON.parse(event.dataTransfer.getData("application/x-tde-task")) as Picked;
      reassign(move, userId);
    } catch {
      // Something else was dropped here: nothing to do.
    }
  }

  return (
    <div data-workload>
      <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-[0.9rem]">
        {(Object.keys(LEVEL_WORD) as LoadLevel[]).map((level) => (
          <span key={level} className="inline-flex items-center gap-1.5 text-muted">
            <span aria-hidden className={`inline-block size-3 rounded border border-line-strong ${LEVEL_CLASS[level]}`} />
            {LEVEL_WORD[level]}
            {level === "full" ? " (80% or more)" : ""}
          </span>
        ))}
        {unestimated > 0 ? <span className="text-muted">{unestimated} task{unestimated === 1 ? " has" : "s have"} no estimate and count as zero.</span> : null}
        {undated > 0 ? <span className="text-muted">{undated} assigned task{undated === 1 ? " has" : "s have"} no due date and {undated === 1 ? "is" : "are"} not shown.</span> : null}
      </div>

      {picked ? (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-line-strong bg-canvas px-3 py-2" data-reassign-bar>
          <span className="font-semibold text-ink">Hand {picked.ref} to</span>
          <select aria-label="Person to hand the task to" className="select h-8 w-48" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Choose a person…</option>
            {rows
              .filter((r) => r.id !== picked.fromUserId)
              .map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
          </select>
          <button type="button" className="btn btn-primary btn-sm" disabled={!target || pending} onClick={() => reassign(picked, target)}>
            Reassign
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicked(null)}>
            Cancel
          </button>
        </div>
      ) : null}
      <p className="mb-2 h-5 text-[0.9rem]" aria-live="polite">
        {pending ? <span className="text-muted">Saving…</span> : result.error ? <span role="alert" className="text-danger">{result.error}</span> : result.ok ? <span role="status" className="text-muted">{result.ok}</span> : null}
      </p>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[60rem] border-separate border-spacing-0 rounded-xl border border-line-strong">
          <thead>
            <tr>
              <th scope="col" className="w-48 border-b border-line-strong px-3 py-2 text-left font-bold text-ink">
                Person
              </th>
              {weekStarts.map((week) => (
                <th key={week} scope="col" className={`border-b border-l border-line-strong px-2 py-2 text-left font-bold ${week <= today && today <= addDays(week, 6) ? "text-ink" : "text-muted"}`}>
                  {formatDate(week)}
                  {week <= today && today <= addDays(week, 6) ? <span className="ml-1 font-semibold text-muted">this week</span> : null}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} data-person={row.name}>
                <th scope="row" className="border-b border-line px-3 py-2 text-left align-top">
                  <span className="block font-bold text-ink">{row.name}</span>
                  {canSetCapacity ? (
                    <CapacityInput userId={row.id} weekly={row.weekly} name={row.name} />
                  ) : (
                    <span className="text-[0.86rem] text-muted">{formatHours(row.weekly)}h a week</span>
                  )}
                </th>
                {row.cells.map((cell) => {
                  const key = `${row.id}:${cell.weekStart}`;
                  return (
                    <td
                      key={cell.weekStart}
                      data-load-level={cell.level}
                      data-week={cell.weekStart}
                      className={`border-b border-l border-line px-2 py-2 align-top ${LEVEL_CLASS[cell.level]} ${over === key ? "outline outline-2 outline-ink" : ""}`}
                      onDragOver={(e) => {
                        if (!canEdit) return;
                        e.preventDefault();
                        setOver(key);
                      }}
                      onDragLeave={() => setOver((now) => (now === key ? null : now))}
                      onDrop={(e) => onDrop(e, row.id)}
                    >
                      <p className="tabular mb-1 text-[0.86rem] font-bold text-ink" title={LEVEL_WORD[cell.level]}>
                        {formatHours(cell.load)}h of {formatHours(cell.capacity)}h
                        {cell.load > 0 ? <span className="ml-1 font-semibold text-muted">{cell.percent}%</span> : null}
                      </p>
                      <ul className="space-y-1">
                        {cell.tasks.map((task) => (
                          <li key={task.id}>
                            <span
                              draggable={canEdit}
                              onDragStart={(e) => {
                                e.dataTransfer.setData("application/x-tde-task", JSON.stringify({ taskId: task.id, fromUserId: row.id, ref: task.ref }));
                                e.dataTransfer.effectAllowed = "move";
                              }}
                              data-load-task={task.ref}
                              className={`flex items-center gap-1 rounded border border-line-strong bg-surface px-1.5 py-0.5 text-[0.82rem] ${canEdit ? "cursor-grab" : ""} ${picked?.taskId === task.id ? "outline outline-2 outline-ink" : ""}`}
                            >
                              <Link href={`/projects/${task.projectId}?task=${task.id}`} className="min-w-0 flex-1 truncate font-semibold text-ink hover:underline" title={`${task.ref} ${task.title}`}>
                                {task.ref} {task.title}
                              </Link>
                              <span className={`tabular shrink-0 ${task.overdue ? "font-bold text-danger" : "text-muted"}`}>{task.noEstimate ? "no est." : `${formatHours(task.minutes)}h`}</span>
                              {canEdit ? (
                                <button type="button" className="shrink-0 font-bold text-muted hover:text-ink" aria-label={`Hand ${task.ref} to someone else`} title="Hand to someone else" onClick={() => setPicked({ taskId: task.id, fromUserId: row.id, ref: task.ref })}>
                                  ⇄
                                </button>
                              ) : null}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CapacityInput({ userId, weekly, name }: { userId: string; weekly: number; name: string }) {
  const { result, run } = useServerAction();
  const hours = String(Math.round((weekly / 60) * 10) / 10);
  return (
    <span className="mt-0.5 flex items-center gap-1 whitespace-nowrap text-[0.86rem] font-normal text-muted">
      <input
        aria-label={`Hours ${name} can take on in a week`}
        className="input h-7 w-14 px-1.5"
        defaultValue={hours}
        inputMode="decimal"
        onBlur={(e) => {
          if (e.target.value.trim() !== hours) run(() => setCapacityAction(userId, e.target.value));
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
      h a week
      {result.error ? (
        <span role="alert" className="text-danger">
          {result.error}
        </span>
      ) : null}
    </span>
  );
}
