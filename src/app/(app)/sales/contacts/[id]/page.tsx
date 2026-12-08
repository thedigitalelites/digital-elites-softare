import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { setContactArchivedAction } from "@/actions/sales";
import { ActionButton, ConfirmButton } from "@/components/forms";
import { ActivityForm, ContactForm, DealCreateForm } from "@/components/sales-forms";
import { ActivityTimeline, DealTable } from "@/components/sales-ui";
import { Editable, PageHeader, ViewOnlyNote } from "@/components/ui";
import { can } from "@/lib/access";
import { requireCan } from "@/lib/auth";
import {
  getContact,
  listActivities,
  listCompanyOptions,
  listCustomFields,
  listDeals,
  listSalesPeople,
  listStages,
} from "@/lib/sales-data";
import { isUuid } from "@/lib/urls";
import { getToday, getWorkspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Contact" };

export default async function ContactPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireCan("contacts");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const contact = await getContact(user, id);
  if (!contact) notFound();

  const [deals, activity, stages, companies, people, contactDefs, dealDefs, ws, { today }] = await Promise.all([
    listDeals(user, { status: "all", contactId: id }),
    listActivities(user, { contactId: id }),
    listStages(user),
    listCompanyOptions(user),
    listSalesPeople(user),
    listCustomFields(user, { entity: "contact" }),
    listCustomFields(user, { entity: "deal" }),
    getWorkspace(),
    getToday(),
  ]);
  const currency = ws?.currency ?? "USD";
  const reach = [contact.email, contact.phone].filter(Boolean).join(", ");

  return (
    <div className="max-w-6xl">
      {can(user, "contacts", "edit") ? null : <ViewOnlyNote what="this contact" />}
      <Editable when={can(user, "contacts", "edit")}>
      <p className="mb-2">
        <Link href="/sales/contacts" className="link">
          Contacts
        </Link>
      </p>
      <PageHeader
        title={contact.name}
        description={
          <>
            {contact.jobTitle ? `${contact.jobTitle}${contact.clientName ? " at " : ""}` : ""}
            {contact.clientId && contact.clientName ? (
              <Link href={`/clients/${contact.clientId}`} className="link">
                {contact.clientName}
              </Link>
            ) : null}
            {(contact.jobTitle || contact.clientName) && reach ? ". " : ""}
            {reach}
            {contact.archivedAt ? " This contact is archived." : ""}
          </>
        }
      />

      <section className="mb-10" aria-labelledby="contact-deals">
        <h2 id="contact-deals" className="section-title mb-3">
          Deals
        </h2>
        {deals.length > 0 ? (
          <div className="mb-4">
            <DealTable deals={deals} currency={currency} today={today} />
          </div>
        ) : (
          <p className="mb-4 text-muted">No deals with {contact.name} yet.</p>
        )}
        <details className="rounded-xl border border-line-strong">
          <summary className="cursor-pointer px-4 py-3 font-bold text-ink">New deal with {contact.name}</summary>
          <div className="max-w-2xl border-t border-line px-4 py-4">
            <DealCreateForm
              stages={stages}
              companies={companies}
              people={people}
              me={user.id}
              defs={dealDefs}
              currency={currency}
              defaultClientId={contact.clientId ?? undefined}
              defaultContactId={contact.id}
            />
          </div>
        </details>
      </section>

      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <section aria-labelledby="contact-details">
          <h2 id="contact-details" className="section-title mb-3">
            Details
          </h2>
          <ContactForm
            key={contact.clientId ?? "none"}
            contact={{
              id: contact.id,
              name: contact.name,
              email: contact.email,
              phone: contact.phone,
              jobTitle: contact.jobTitle,
              notes: contact.notes,
              clientId: contact.clientId,
              ownerId: contact.ownerId,
              customValues: contact.customValues,
            }}
            companies={companies}
            people={people}
            me={user.id}
            defs={contactDefs}
          />
          <div className="mt-10 rounded-xl border border-line-strong p-4">
            <h3 className="font-bold text-ink">{contact.archivedAt ? "Restore contact" : "Archive contact"}</h3>
            <p className="hint mb-3">
              {contact.archivedAt
                ? "Restoring returns the contact to lists and pickers."
                : "Archiving hides the contact from lists and pickers. Deals and history are kept."}
            </p>
            {contact.archivedAt ? (
              <ActionButton action={setContactArchivedAction.bind(null, contact.id, false)}>Restore contact</ActionButton>
            ) : (
              <ConfirmButton action={setContactArchivedAction.bind(null, contact.id, true)} label="Archive contact" confirmLabel="Confirm archive" />
            )}
          </div>
        </section>

        <section aria-labelledby="contact-activity">
          <h2 id="contact-activity" className="section-title mb-3">
            Activity
          </h2>
          <div className="mb-5 rounded-xl border border-line-strong p-4">
            <ActivityForm targetType="contact" targetId={contact.id} people={people} me={user.id} />
          </div>
          <ActivityTimeline items={activity} today={today} viewer={{ id: user.id, admin: can(user, "contacts", "delete") || can(user, "deals", "delete") }} />
        </section>
      </div>
      </Editable>
    </div>
  );
}
