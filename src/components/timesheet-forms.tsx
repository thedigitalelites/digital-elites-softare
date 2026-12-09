"use client";

import { useState } from "react";
import { decideTimesheetAction, submitTimesheetAction, withdrawTimesheetAction } from "@/actions/timesheets";
import { SHEET_LABEL, type SheetStatus } from "@/lib/timesheets";
import { useServerAction } from "./forms";

type Sheet = { id: string; status: SheetStatus; note: string; decidedByName: string | null } | null;

/**
 * Where a week stands, and what the person looking at it can do about it:
 * submit or take back their own, approve or send back someone else's.
 */
export function TimesheetStatus({
  weekStart,
  sheet,
  own,
  canSubmit,
  canDecide,
  personName,
}: {
  weekStart: string;
  sheet: Sheet;
  own: boolean;
  /** The week has started and the person logs time. */
  canSubmit: boolean;
  canDecide: boolean;
  personName: string;
}) {
  const { pending, result, run } = useServerAction();
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const status = sheet?.status ?? "open";

  return (
    <section className="mb-6 max-w-3xl rounded-xl border border-line-strong p-4" aria-label="Timesheet approval" data-timesheet-status={status}>
      <div className="flex flex-wrap items-center gap-3">
        <span className={`chip ${status === "approved" ? "bg-brand-soft text-ink" : ""}`}>{SHEET_LABEL[status]}</span>
        <span className="min-w-0 flex-1 text-body">
          {status === "open" ? (own ? "Submit the week when it is complete. Its time is then closed to changes until it is decided." : `${personName} has not submitted this week.`) : null}
          {status === "submitted" ? (own ? "Waiting for someone who manages the team's time. Take it back if you need to change something." : `${personName} submitted this week for approval.`) : null}
          {status === "approved" ? `Approved${sheet?.decidedByName ? ` by ${sheet.decidedByName}` : ""}. This week's time is closed to changes.` : null}
          {status === "rejected" ? `Sent back${sheet?.decidedByName ? ` by ${sheet.decidedByName}` : ""}${sheet?.note ? `: ${sheet.note}` : "."}` : null}
        </span>
        {own && canSubmit && (status === "open" || status === "rejected") ? (
          <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => run(() => submitTimesheetAction(weekStart))}>
            {status === "rejected" ? "Submit again" : "Submit for approval"}
          </button>
        ) : null}
        {own && status === "submitted" ? (
          <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => run(() => withdrawTimesheetAction(weekStart))}>
            Take back
          </button>
        ) : null}
        {!own && canDecide && sheet && status === "submitted" ? (
          <button type="button" className="btn btn-primary btn-sm" disabled={pending} onClick={() => run(() => decideTimesheetAction(sheet.id, "approved", ""))}>
            Approve
          </button>
        ) : null}
        {!own && canDecide && sheet && (status === "submitted" || status === "approved") && !sending ? (
          <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => setSending(true)}>
            Send back
          </button>
        ) : null}
      </div>
      {!own && canDecide && sheet && sending ? (
        <form
          className="mt-3 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              () => decideTimesheetAction(sheet.id, "rejected", note),
              () => {
                setSending(false);
                setNote("");
              },
            );
          }}
        >
          <label className="label" htmlFor="sheet-note">
            What needs changing
          </label>
          <textarea id="sheet-note" className="input min-h-20" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
          <div className="flex gap-2">
            <button type="submit" className="btn btn-primary btn-sm" disabled={pending}>
              Send back
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSending(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}
      <p className="mt-2 min-h-5 text-[0.9rem]" aria-live="polite">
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
    </section>
  );
}
