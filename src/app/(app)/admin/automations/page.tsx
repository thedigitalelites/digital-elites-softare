import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EnabledSwitch } from "@/components/automation-ui";
import { EmptyState, PageHeader } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { canBuildAutomations, canSeeAutomations, canSwitchAutomation } from "@/lib/automation/access";
import { MODULE_LABEL, type ModuleName } from "@/lib/automation/catalog";
import { describeConditions, describeTrigger } from "@/lib/automation/definition";
import { parseAutomation } from "@/lib/automation/engine";
import { builderOptions, listAutomations, type AutomationListRow } from "@/lib/automation-data";
import { relativeTime } from "@/lib/format";

export const metadata: Metadata = { title: "Automations" };

const STATUS_WORDS: Record<string, string> = {
  queued: "Waiting to run",
  running: "Running",
  waiting: "Waiting",
  retrying: "Trying again",
  succeeded: "Succeeded",
  failed: "Failed",
  stopped: "Stopped",
};

export default async function AutomationsPage() {
  const user = await requireStaff();
  if (!canSeeAutomations(user)) notFound();
  const canBuild = canBuildAutomations(user);
  const [rows, options] = await Promise.all([listAutomations(user), builderOptions()]);
  const sourceName = (id: string) => options.sources.find((s) => s.id === id)?.name ?? "(removed)";
  const now = new Date();
  const own = rows.filter((r) => r.templateKey === null);
  const ready = rows.filter((r) => r.templateKey !== null);

  const table = (list: AutomationListRow[], label: string) => (
    <div className="overflow-x-auto">
      <table className="table min-w-[56rem]" aria-label={label}>
        <thead>
          <tr>
            <th>Automation</th>
            <th>Part of</th>
            <th>Last run</th>
            <th className="text-right">Runs</th>
            <th>Switch</th>
          </tr>
        </thead>
        <tbody>
          {list.map((row) => {
            const def = parseAutomation(row);
            const when = def ? `${describeTrigger(def.trigger, { source: sourceName })}${def.conditions.rules.length > 0 ? `, if ${describeConditions(def.conditions)}` : ""}` : "Needs attention: open it and save it again";
            return (
              <tr key={row.id} data-automation={row.name}>
                <td className="max-w-[30rem]">
                  <Link href={`/admin/automations/${row.id}`} className="font-bold text-ink hover:underline">
                    {row.name}
                  </Link>
                  <span className="block text-[0.9rem] text-muted">{when}</span>
                </td>
                <td>{MODULE_LABEL[row.module as ModuleName] ?? row.module}</td>
                <td>
                  {row.lastStatus && row.lastAt ? (
                    <>
                      <span className={row.lastStatus === "failed" ? "font-semibold text-danger" : "text-body"}>{STATUS_WORDS[row.lastStatus] ?? row.lastStatus}</span>
                      <span className="block text-[0.9rem] text-muted">{relativeTime(row.lastAt, now)}</span>
                    </>
                  ) : (
                    <span className="text-muted">Never</span>
                  )}
                </td>
                <td className="tabular text-right">
                  {row.runs}
                  {row.failed > 0 ? <span className="block text-[0.9rem] text-danger">{row.failed} failed</span> : null}
                </td>
                <td>
                  <EnabledSwitch id={row.id} name={row.name} enabled={row.enabled} allowed={canSwitchAutomation(user, row)} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <div>
      <PageHeader
        title="Automations"
        description="Rules that do routine work for the team: when something happens, and the conditions hold, the steps run. Every run is logged, and a failed run can be retried from the step that failed."
      >
        {canBuild ? (
          <Link href="/admin/automations/new" className="btn btn-primary">
            New automation
          </Link>
        ) : null}
      </PageHeader>

      {canBuild ? (
        <section className="mb-12" aria-labelledby="au-own">
          <h2 id="au-own" className="section-title mb-3">
            Yours
          </h2>
          {own.length > 0 ? (
            table(own, "Your automations")
          ) : (
            <EmptyState title="No automations of your own yet">
              Start one from scratch, or open a ready-made one below and adjust it. A new automation is switched off until you turn it on.
            </EmptyState>
          )}
        </section>
      ) : null}

      <section aria-labelledby="au-ready">
        <h2 id="au-ready" className="section-title">
          Ready-made
        </h2>
        <p className="hint mb-3 max-w-3xl">
          Common rules, switched off until someone turns them on. {canBuild ? "Open one to see or change exactly what it does." : "You can switch on and off the ones for the part of the suite you lead."}
        </p>
        {ready.length > 0 ? table(ready, "Ready-made automations") : <p className="text-muted">There are none for the part of the suite you lead.</p>}
      </section>
    </div>
  );
}
