import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteDealAction, reopenDealAction } from "@/actions/sales";
import { NewQuoteForm } from "@/components/finance-forms";
import { QuoteStatusPill } from "@/components/finance-ui";
import { ActionButton, ConfirmButton } from "@/components/forms";
import { ActivityForm, DealForm, LoseDealForm, StageSteps, WinDealForm } from "@/components/sales-forms";
import { ActivityTimeline, DealStatusPill, Stat, StatRow } from "@/components/sales-ui";
import { Editable, ViewOnlyNote } from "@/components/ui";
import { can } from "@/lib/access";
import { requireCan } from "@/lib/auth";
import { documentNumber } from "@/lib/finance";
import { listQuotes } from "@/lib/finance-data";
import { formatDate, isOverdue } from "@/lib/format";
import { formatMoney, weighted } from "@/lib/money";
import { dealRef } from "@/lib/sales";
import {
  getDeal,
  listActivities,
  listCompanyOptions,
  listContactOptions,
  listCustomFields,
  listSalesPeople,
  listStages,
} from "@/lib/sales-data";
import { isUuid } from "@/lib/urls";
import { getToday, getWorkspace } from "@/lib/workspace";
import { Attachments } from "@/components/attachments";
import { CustomFieldsCard } from "@/components/custom-fields-card";

export const metadata: Metadata = { title: "Deal" };

export default async function DealPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireCan("deals");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const deal = await getDeal(user, id);
  if (!deal) notFound();

  const [stages, companies, contacts, people, defs, activity, quotes, ws, { today }] = await Promise.all([
    listStages(user),
    listCompanyOptions(user),
    listContactOptions(user),
    listSalesPeople(user),
    listCustomFields(user, { entity: "deal" }),
    listActivities(user, { dealId: id }),
    can(user, "quotes") ? listQuotes(user, { dealId: id }) : [],
    getWorkspace(),
    getToday(),
  ]);
  const currency = ws?.currency ?? "USD";
  const open = deal.status === "open";
  const canEdit = can(user, "deals", "edit");
  const canDeleteLogged = can(user, "deals", "delete") || can(user, "contacts", "delete");
  const closedOn = deal.closedAt ? formatDate(deal.closedAt.toISOString().slice(0, 10), today) : null;
  // Offer the deal's own company first in the contact list, then everyone else.
  const orderedContacts = [...contacts].sort(
    (a, b) => Number(b.clientId === deal.clientId) - Number(a.clientId === deal.clientId) || a.name.localeCompare(b.name),
  );

  return (
    <div className="max-w-6xl">
      <p className="mb-2">
        <Link href="/sales" className="link">
          Pipeline
        </Link>
      </p>
      <header className="mb-5">
        <p className="tabular font-semibold text-muted">{dealRef(deal.number)}</p>
        <h1 className="page-title flex flex-wrap items-center gap-3">
          {deal.title}
          <DealStatusPill status={deal.status} />
        </h1>
        <p className="mt-1 text-body">
          {deal.clientId && deal.clientName ? (
            <Link href={`/clients/${deal.clientId}`} className="link">
              {deal.clientName}
            </Link>
          ) : (
            <span className="text-muted">No company yet</span>
          )}
          {deal.contactId && deal.contactName ? (
            <>
              {", "}
              <Link href={`/sales/contacts/${deal.contactId}`} className="link">
                {deal.contactName}
              </Link>
            </>
          ) : null}
          {deal.leadId ? (
            <>
              {". Started as a "}
              <Link href={`/sales/leads/${deal.leadId}`} className="link">
                lead
              </Link>
            </>
          ) : null}
        </p>
      </header>

      {canEdit ? null : <ViewOnlyNote what="this deal" />}
      <StatRow>
        {deal.amount !== null ? <Stat value={formatMoney(deal.amount, currency)} label="deal value" /> : null}
        {open ? (
          <>
            {deal.amount !== null ? (
              <Stat value={formatMoney(weighted(deal.amount, deal.probability), currency)} label={`weighted at ${deal.probability}%`} />
            ) : null}
            <Stat
              value={deal.expectedCloseDate ? formatDate(deal.expectedCloseDate, today) : "Not set"}
              label="expected close"
              tone={isOverdue(deal.expectedCloseDate, today, false) ? "danger" : undefined}
            />
          </>
        ) : (
          <Stat value={closedOn ?? "Unknown"} label={deal.status === "won" ? "won on" : "lost on"} />
        )}
        <Stat value={deal.ownerName ?? "Nobody"} label="owner" />
      </StatRow>

      <Editable when={canEdit}>
      {open ? (
        <section className="mb-8" aria-labelledby="deal-stage">
          <h2 id="deal-stage" className="section-title mb-2">
            Stage
          </h2>
          <StageSteps dealId={deal.id} stages={stages} current={deal.stageId} />
          <div className="mt-4 grid items-start gap-3 lg:grid-cols-2">
            <details className="rounded-xl border border-line-strong">
              <summary className="cursor-pointer px-4 py-3 font-bold text-ink">Mark as won</summary>
              <div className="border-t border-line px-4 py-4">
                <WinDealForm dealId={deal.id} title={deal.title} companyName={deal.clientName} />
              </div>
            </details>
            <details className="rounded-xl border border-line-strong">
              <summary className="cursor-pointer px-4 py-3 font-bold text-ink">Mark as lost</summary>
              <div className="border-t border-line px-4 py-4">
                <LoseDealForm dealId={deal.id} />
              </div>
            </details>
          </div>
        </section>
      ) : (
        <section className="mb-8 rounded-xl border border-line-strong p-4" aria-label="Outcome">
          {deal.status === "won" ? (
            <p className="text-body">
              Won{closedOn ? ` on ${closedOn}` : ""}, closing in the {deal.stageName} stage.{" "}
              {deal.projectId && deal.projectName ? (
                <>
                  The work continues in the project{" "}
                  <Link href={`/projects/${deal.projectId}`} className="link">
                    {deal.projectName}
                  </Link>
                  .
                </>
              ) : (
                "No project was opened for it."
              )}
            </p>
          ) : (
            <p className="text-body">
              Lost{closedOn ? ` on ${closedOn}` : ""} at the {deal.stageName} stage. Reason: {deal.lostReason || "none given"}.
            </p>
          )}
          <div className="mt-3">
            <ActionButton action={reopenDealAction.bind(null, deal.id)}>Reopen deal</ActionButton>
          </div>
        </section>
      )}
      </Editable>

      {can(user, "quotes") ? (
      <section className="mb-8" aria-labelledby="deal-quotes">
        <h2 id="deal-quotes" className="section-title mb-2">
          Quotes
        </h2>
        {quotes.length > 0 ? (
          <ul className="mb-3 divide-y divide-line border-y border-line">
            {quotes.map((q) => (
              <li key={q.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
                <span className="tabular w-20 font-semibold text-muted">{documentNumber(ws?.quotePrefix ?? "Q-", q.number)}</span>
                <Link href={`/quotes/${q.id}`} className="font-semibold text-ink hover:underline">
                  {q.title}
                </Link>
                <QuoteStatusPill status={q.status} />
                <span className="tabular ml-auto font-semibold text-ink">{formatMoney(q.total, currency)}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {can(user, "quotes", "create") ? (
        <details className="rounded-xl border border-line-strong">
          <summary className="cursor-pointer px-4 py-3 font-bold text-ink">New quote for this deal</summary>
          <div className="max-w-2xl border-t border-line px-4 py-4">
            <p className="hint mb-3">Starts with one line for the deal&apos;s value, which you can then break down.</p>
            <NewQuoteForm companies={companies} defaultClientId={deal.clientId} defaultTitle={deal.title} dealId={deal.id} />
          </div>
        </details>
        ) : null}
      </section>
      ) : null}

      <section className="mb-8 max-w-3xl" aria-labelledby="deal-files">
        <h2 id="deal-files" className="section-title mb-2">
          Files
        </h2>
        <Attachments user={user} entity="deal" entityId={deal.id} />
        <div className="mt-4 empty:hidden">
          <CustomFieldsCard user={user} entity="deal" recordId={deal.id} only={["file"]} title="File fields" />
        </div>
      </section>

      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <section aria-labelledby="deal-details">
          <h2 id="deal-details" className="section-title mb-3">
            Details
          </h2>
          <Editable when={canEdit}>
          <DealForm
            key={`${deal.clientId}-${deal.status}`}
            deal={{
              id: deal.id,
              title: deal.title,
              amount: deal.amount,
              stageId: deal.stageId,
              status: deal.status,
              expectedCloseDate: deal.expectedCloseDate,
              clientId: deal.clientId,
              contactId: deal.contactId,
              ownerId: deal.ownerId,
              source: deal.source,
              notes: deal.notes,
              customValues: deal.customValues,
            }}
            stages={stages}
            companies={companies}
            contacts={orderedContacts}
            people={people}
            defs={defs}
            currency={currency}
          />
          </Editable>
          {can(user, "deals", "delete") ? (
            <div className="mt-10 rounded-xl border border-line-strong p-4">
              <h3 className="font-bold text-ink">Delete deal</h3>
              <p className="hint mb-3">Removes the deal and everything logged on it. This cannot be undone.</p>
              <ConfirmButton action={deleteDealAction.bind(null, deal.id)} label="Delete deal" confirmLabel="Confirm delete" />
            </div>
          ) : null}
        </section>

        <section aria-labelledby="deal-activity">
          <h2 id="deal-activity" className="section-title mb-3">
            Activity
          </h2>
          {canEdit ? (
            <div className="mb-5 rounded-xl border border-line-strong p-4">
              <ActivityForm targetType="deal" targetId={deal.id} people={people} me={user.id} />
            </div>
          ) : null}
          <ActivityTimeline
            items={activity}
            today={today}
            viewer={{ id: user.id, admin: canDeleteLogged }}
            empty="Nothing logged yet. Log the first call or plan a follow-up above."
          />
        </section>
      </div>
    </div>
  );
}
