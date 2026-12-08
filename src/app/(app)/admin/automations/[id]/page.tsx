import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteAutomationAction, retryRunAction, runAutomationNowAction } from "@/actions/automations";
import { AutomationBuilder } from "@/components/automation-builder";
import { EnabledSwitch } from "@/components/automation-ui";
import { ConfirmButton, ResultButton } from "@/components/forms";
import { PageHeader } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { canBuildAutomations, canSeeAutomations, canSwitchAutomation } from "@/lib/automation/access";
import { MODULE_LABEL, isModuleName } from "@/lib/automation/catalog";
import { STEP_KINDS, describeConditions, describeTrigger } from "@/lib/automation/definition";
import { parseAutomation } from "@/lib/automation/engine";
import { builderOptions, getAutomation, listRuns, RUNS_PAGE } from "@/lib/automation-data";
import { relativeTime } from "@/lib/format";
import { isUuid, one, type SearchParams } from "@/lib/urls";
import { getWorkspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Automation" };

const STATUS: Record<string, { label: string; className: string }> = {
  queued: { label: "Waiting to run", className: "bg-canvas text-body" },
  running: { label: "Running", className: "bg-canvas text-body" },
  waiting: { label: "Waiting", className: "bg-canvas text-body" },
  retrying: { label: "Trying again", className: "bg-warn-soft text-warn" },
  succeeded: { label: "Succeeded", className: "bg-brand-soft text-ink" },
  failed: { label: "Failed", className: "bg-danger-soft text-danger" },
  stopped: { label: "Stopped", className: "bg-canvas text-muted" },
};


export default async function AutomationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const user = await requireStaff();
  if (!canSeeAutomations(user)) notFound();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const automation = await getAutomation(user, id);
  if (!automation) notFound();
  const sp = await searchParams;
  const openRun = one(sp.run);
  const canBuild = canBuildAutomations(user);
  const [runs, options] = await Promise.all([listRuns(id), builderOptions(id)]);
  const def = parseAutomation(automation);
  const sourceNames = Object.fromEntries(options.sources.map((s) => [s.id, s.name]));
  const now = new Date();
  const ws = await getWorkspace();
  const timeZone = ws?.timezone ?? "UTC";
  const stamp = new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  const clock = (at: string | Date) => stamp.format(new Date(at));

  return (
    <div className="max-w-5xl">
      <p className="mb-2">
        <Link href="/admin/automations" className="link">
          Back to automations
        </Link>
      </p>
      <PageHeader title={automation.name} description={automation.description || (automation.templateKey ? "A ready-made automation." : undefined)}>
        <EnabledSwitch id={automation.id} name={automation.name} enabled={automation.enabled} allowed={canSwitchAutomation(user, automation)} />
      </PageHeader>
      {one(sp.saved) ? (
        <p className="alert alert-ok mb-6" role="status">
          Created. It is switched off: check it, then switch it on at the top of this page.
        </p>
      ) : null}

      {canBuild && def ? (
        <AutomationBuilder
          initial={{
            id: automation.id,
            name: def.name,
            description: def.description,
            module: isModuleName(automation.module) ? automation.module : "general",
            trigger: def.trigger,
            conditions: def.conditions,
            steps: def.steps,
          }}
          options={options}
          sourceNames={sourceNames}
        />
      ) : def ? (
        <section className="rounded-xl bg-canvas p-5" aria-labelledby="au-what">
          <h2 id="au-what" className="section-title mb-1">
            What it does
          </h2>
          <p className="text-body">
            {describeTrigger(def.trigger, { source: (sid) => sourceNames[sid] ?? "(removed)" })}
            {def.conditions.rules.length > 0 ? `, if ${describeConditions(def.conditions)}` : ""}. Then: {def.steps.map((s) => STEP_KINDS[s.kind].toLowerCase()).join(", then ")}.
          </p>
          <p className="hint mt-2">Part of {MODULE_LABEL[isModuleName(automation.module) ? automation.module : "general"]}. An admin can change what it does; you can switch it on and off.</p>
        </section>
      ) : (
        <p className="alert alert-error">This automation&apos;s set-up can no longer be read. Delete it and build it again.</p>
      )}

      <section className="mt-12" aria-labelledby="au-runs">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="au-runs" className="section-title">
              Run log
            </h2>
            <p className="hint">
              One entry each time the trigger happened and the conditions held. The latest {RUNS_PAGE} are shown; runs are kept for 90 days. Times are in the workspace&apos;s time zone, {timeZone}.
            </p>
          </div>
          {canBuild && def?.trigger.kind === "schedule" ? <ResultButton action={runAutomationNowAction.bind(null, automation.id)}>Run now</ResultButton> : null}
        </div>
        {runs.length === 0 ? (
          <p className="text-muted" data-no-runs>
            It has not run yet.
          </p>
        ) : (
          <ul className="space-y-2" data-run-log>
            {runs.map((run) => {
              const status = STATUS[run.status] ?? STATUS.queued;
              return (
                <li key={run.id} className="rounded-lg border border-line" data-run-status={run.status}>
                  <details open={openRun === run.id || run.status === "failed" || runs.length === 1}>
                    <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
                      <span className={`chip ${status.className}`}>{status.label}</span>
                      <span className="min-w-0 flex-1 font-semibold text-ink">{run.reason || "Run"}</span>
                      <span className="text-[0.9rem] text-muted">{relativeTime(run.createdAt, now)}</span>
                    </summary>
                    <div className="border-t border-line px-4 py-3">
                      {run.log.length === 0 ? (
                        <p className="text-muted">{run.status === "queued" ? "Waiting for the worker to pick it up." : "Nothing logged yet."}</p>
                      ) : (
                        <ol className="space-y-1.5">
                          {run.log.map((entry, i) => (
                            <li key={i} className="flex flex-wrap gap-x-3 gap-y-0.5 text-[0.93rem]">
                              <span className="tabular w-[8.5rem] shrink-0 text-muted">{clock(entry.at)}</span>
                              <span className={`w-48 shrink-0 font-semibold ${entry.ok ? "text-ink" : "text-danger"}`}>
                                {entry.step === null ? "" : `${entry.step + 1}. `}
                                {entry.label}
                                <span className="sr-only">{entry.ok ? " (worked)" : " (failed)"}</span>
                              </span>
                              <span className={`min-w-0 flex-1 ${entry.ok ? "text-body" : "text-danger"}`}>{entry.detail}</span>
                            </li>
                          ))}
                        </ol>
                      )}
                      {run.status === "waiting" || run.status === "retrying" ? (
                        <p className="hint mt-2">
                          {run.status === "retrying" ? "Next try" : "Carries on"} at {clock(run.resumeAt)}.
                        </p>
                      ) : null}
                      {run.status === "failed" && canBuild ? (
                        <div className="mt-3">
                          <ResultButton action={retryRunAction.bind(null, run.id)}>Retry from the failed step</ResultButton>
                        </div>
                      ) : null}
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {canBuild ? (
        <section className="mt-12 border-t border-line pt-6" aria-labelledby="au-delete">
          <h2 id="au-delete" className="section-title mb-1">
            Delete
          </h2>
          <p className="hint mb-3">Removes the automation and its run log. Runs that are waiting stop. {automation.templateKey ? "A ready-made automation comes back, switched off, after the next update." : ""}</p>
          <ConfirmButton action={deleteAutomationAction.bind(null, automation.id)} label="Delete this automation" confirmLabel="Confirm delete" />
        </section>
      ) : null}
    </div>
  );
}
