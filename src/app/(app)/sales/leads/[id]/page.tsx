import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteLeadAction, setLeadStatusAction } from "@/actions/sales";
import { ActionButton, ConfirmButton } from "@/components/forms";
import { ActivityForm, ConvertLeadForm, DisqualifyLeadForm, LeadForm } from "@/components/sales-forms";
import { ActivityTimeline, LeadStatusPill } from "@/components/sales-ui";
import { can } from "@/lib/access";
import { requireCan } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { dealRef } from "@/lib/sales";
import {
  getLead,
  listActivities,
  listCompanyOptions,
  listCustomFields,
  listSalesPeople,
  listStages,
} from "@/lib/sales-data";
import { isUuid } from "@/lib/urls";
import { getToday, getWorkspace } from "@/lib/workspace";
import { Editable, ViewOnlyNote } from "@/components/ui";

export const metadata: Metadata = { title: "Lead" };

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireCan("contacts");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const found = await getLead(user, id);
  if (!found) notFound();
  const { lead, deal } = found;

  const [stages, companies, people, defs, activity, ws, { today }] = await Promise.all([
    listStages(user),
    listCompanyOptions(user),
    listSalesPeople(user),
    listCustomFields(user, { entity: "lead" }),
    listActivities(user, { leadId: id }),
    getWorkspace(),
    getToday(),
  ]);
  const active = lead.status === "new" || lead.status === "working";

  return (
    <div className="max-w-6xl">
      {can(user, "contacts", "edit") ? null : <ViewOnlyNote what="this lead" />}
      <Editable when={can(user, "contacts", "edit")}>
      <p className="mb-2">
        <Link href="/sales/leads" className="link">
          Leads
        </Link>
      </p>
      <header className="mb-6">
        <h1 className="page-title flex flex-wrap items-center gap-3">
          {lead.name}
          <LeadStatusPill status={lead.status} />
        </h1>
        <p className="mt-1 text-body">
          {lead.companyName ? `${lead.companyName}. ` : ""}
          Received {formatDate(lead.createdAt.toISOString().slice(0, 10), today)}
          {lead.source ? ` from ${lead.source}` : ""}.
        </p>
      </header>

      {lead.message ? (
        <section className="mb-8 max-w-3xl" aria-labelledby="lead-message">
          <h2 id="lead-message" className="section-title mb-2">
            What they asked for
          </h2>
          <p className="whitespace-pre-wrap break-words rounded-xl bg-canvas p-4 text-body">{lead.message}</p>
        </section>
      ) : null}

      <section className="mb-8" aria-label="Next step">
        {lead.status === "converted" ? (
          <p className="rounded-xl border border-line-strong p-4 text-body">
            Converted
            {deal ? (
              <>
                {" into the deal "}
                <Link href={`/sales/deals/${deal.id}`} className="link">
                  {dealRef(deal.number)} {deal.title}
                </Link>
                .
              </>
            ) : (
              ". The deal has since been deleted."
            )}
          </p>
        ) : lead.status === "disqualified" ? (
          <div className="rounded-xl border border-line-strong p-4">
            <p className="mb-3 text-body">Disqualified. Reason: {lead.disqualifiedReason || "none given"}.</p>
            <ActionButton action={setLeadStatusAction.bind(null, lead.id, "working")}>Put back in the inbox</ActionButton>
          </div>
        ) : (
          <div className="grid items-start gap-3 lg:grid-cols-2">
            <details className="rounded-xl border border-line-strong" open>
              <summary className="cursor-pointer px-4 py-3 font-bold text-ink">Convert to a deal</summary>
              <div className="border-t border-line px-4 py-4">
                <ConvertLeadForm
                  lead={{ id: lead.id, name: lead.name, companyName: lead.companyName }}
                  stages={stages}
                  companies={companies}
                  currency={ws?.currency ?? "USD"}
                />
              </div>
            </details>
            <details className="rounded-xl border border-line-strong">
              <summary className="cursor-pointer px-4 py-3 font-bold text-ink">Disqualify</summary>
              <div className="border-t border-line px-4 py-4">
                <DisqualifyLeadForm leadId={lead.id} />
              </div>
            </details>
          </div>
        )}
      </section>

      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <section aria-labelledby="lead-details">
          <h2 id="lead-details" className="section-title mb-3">
            Details
          </h2>
          <LeadForm
            lead={{
              id: lead.id,
              name: lead.name,
              email: lead.email,
              phone: lead.phone,
              companyName: lead.companyName,
              source: lead.source,
              message: lead.message,
              ownerId: lead.ownerId,
              customValues: lead.customValues,
            }}
            people={people}
            defs={defs}
          />
          {can(user, "contacts", "delete") ? (
            <div className="mt-10 rounded-xl border border-line-strong p-4">
              <h3 className="font-bold text-ink">Delete lead</h3>
              <p className="hint mb-3">For spam and duplicates. Removes the lead and its history. This cannot be undone.</p>
              <ConfirmButton action={deleteLeadAction.bind(null, lead.id)} label="Delete lead" confirmLabel="Confirm delete" />
            </div>
          ) : null}
        </section>

        <section aria-labelledby="lead-activity">
          <h2 id="lead-activity" className="section-title mb-3">
            Activity
          </h2>
          {active ? (
            <div className="mb-5 rounded-xl border border-line-strong p-4">
              <ActivityForm targetType="lead" targetId={lead.id} people={people} me={user.id} />
            </div>
          ) : null}
          <ActivityTimeline items={activity} today={today} viewer={{ id: user.id, admin: can(user, "contacts", "delete") || can(user, "deals", "delete") }} />
        </section>
      </div>
      </Editable>
    </div>
  );
}
