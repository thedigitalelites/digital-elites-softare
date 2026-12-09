import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { setUserActiveAction } from "@/actions/admin";
import { setClientArchivedAction } from "@/actions/projects";
import { promoteProspectAction } from "@/actions/sales";
import { AccountActions, PortalUserForm, RoleSelect } from "@/components/admin-forms";
import { ActionButton, ConfirmButton } from "@/components/forms";
import { ClientForm, ProjectCreateForm } from "@/components/project-forms";
import { BillingDetailsForm } from "@/components/finance-forms";
import { InvoiceStatePill } from "@/components/finance-ui";
import { ActivityForm, ContactForm, DealCreateForm } from "@/components/sales-forms";
import { ActivityTimeline, DealTable } from "@/components/sales-ui";
import { DueDate, Editable, PageHeader, Progress, ProjectStatusPill } from "@/components/ui";
import { can, seesProspects } from "@/lib/access";
import { requireCan } from "@/lib/auth";
import { getClient, listProjects } from "@/lib/data";
import { balanceDue, documentNumber, invoiceState } from "@/lib/finance";
import { listInvoices } from "@/lib/finance-data";
import { formatDate } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import {
  listActivities,
  listCompanyOptions,
  listContacts,
  listCustomFields,
  listDeals,
  listSalesPeople,
  listStages,
} from "@/lib/sales-data";
import { isUuid } from "@/lib/urls";
import { getToday, getWorkspace } from "@/lib/workspace";
import { listRoles } from "@/lib/role-data";
import { Attachments, DriveLink } from "@/components/attachments";
import { CustomFieldsCard } from "@/components/custom-fields-card";
import { EmailHistory } from "@/components/email-history";

export const metadata: Metadata = { title: "Client" };

export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireCan("clients");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const found = await getClient(id);
  if (!found) notFound();
  const { client, portalUsers } = found;
  const seesContacts = can(user, "contacts");
  const seesDeals = can(user, "deals");
  const sales = seesContacts || seesDeals;
  const prospect = client.lifecycle === "prospect";
  // A prospect is a pipeline record: to anyone whose role does not open deals it does not exist.
  if (prospect && !seesProspects(user)) notFound();
  const seesProjects = can(user, "projects");
  const [projects, { today }] = await Promise.all([
    seesProjects ? listProjects(user, { clientId: id, includeArchived: true }) : [],
    getToday(),
  ]);
  const managesUsers = can(user, "settings", "edit");
  const portalRoles = managesUsers ? (await listRoles()).filter((r) => r.kind === "client").map((r) => ({ id: r.id, name: r.name, description: r.description })) : [];
  const editsSales = can(user, "contacts", "edit") || can(user, "deals", "edit");
  const billing = can(user, "invoices")
    ? await Promise.all([listInvoices(user, { clientId: id, today }), getWorkspace()]).then(([invoices, ws]) => ({
        invoices,
        currency: ws?.currency ?? "USD",
        prefix: ws?.invoicePrefix ?? "INV-",
      }))
    : null;
  const selling = sales
    ? await Promise.all([
        seesContacts ? listContacts(user, { clientId: id }) : [],
        seesDeals ? listDeals(user, { status: "all", clientId: id }) : [],
        listActivities(user, { clientId: id }),
        listStages(user),
        listCompanyOptions(user),
        listSalesPeople(user),
        listCustomFields(user, { entity: "contact" }),
        listCustomFields(user, { entity: "deal" }),
        getWorkspace(),
      ]).then(([contacts, deals, activity, stages, companies, people, contactDefs, dealDefs, ws]) => ({
        contacts,
        deals,
        activity,
        stages,
        companies,
        people,
        contactDefs,
        dealDefs,
        currency: ws?.currency ?? "USD",
      }))
    : null;

  return (
    <div className="max-w-4xl">
      <p className="mb-2">
        <Link href={prospect ? "/clients?show=prospects" : "/clients"} className="link">
          {prospect ? "All prospects" : "All clients"}
        </Link>
      </p>
      <PageHeader
        title={client.name}
        description={
          client.archivedAt
            ? `This ${prospect ? "prospect" : "client"} is archived.`
            : prospect
              ? "A prospect. It becomes a client when one of its deals is won."
              : undefined
        }
      >
        {prospect && !client.archivedAt && can(user, "clients", "create") ? (
          <ActionButton action={promoteProspectAction.bind(null, client.id)}>Make this a client now</ActionButton>
        ) : null}
      </PageHeader>

      {billing ? (
        <section className="mb-10" aria-labelledby="client-billing">
          <h2 id="client-billing" className="section-title mb-3">
            Invoices
          </h2>
          {billing.invoices.length > 0 ? (
            <ul className="mb-4 divide-y divide-line border-y border-line">
              {billing.invoices.map((inv) => (
                <li key={inv.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
                  <Link href={`/finance/invoices/${inv.id}`} className="tabular w-24 font-semibold text-ink hover:underline">
                    {inv.number === null ? "Draft" : documentNumber(billing.prefix, inv.number)}
                  </Link>
                  <InvoiceStatePill state={invoiceState(inv, today)} />
                  <span className="tabular text-body">{formatMoney(inv.total, billing.currency)}</span>
                  {balanceDue(inv) > 0 ? (
                    <span className="tabular text-muted">{formatMoney(balanceDue(inv), billing.currency)} still owed</span>
                  ) : null}
                  {inv.dueDate ? <span className="tabular ml-auto text-muted">Due {formatDate(inv.dueDate, today)}</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mb-4 text-muted">
              No invoices for {client.name} yet. Start one from the{" "}
              <Link href="/finance" className="link">
                Invoices
              </Link>{" "}
              page.
            </p>
          )}
          <details className="rounded-xl border border-line-strong">
            <summary className="cursor-pointer px-4 py-3 font-bold text-ink">Billing details</summary>
            <div className="max-w-2xl border-t border-line px-4 py-4">
              <p className="hint mb-3">Printed under &quot;Bill to&quot; on this company&apos;s quotes and invoices.</p>
              <Editable when={can(user, "invoices", "edit")}>
                <BillingDetailsForm
                  client={{ id: client.id, billingAddress: client.billingAddress, billingEmail: client.billingEmail, taxId: client.taxId }}
                />
              </Editable>
            </div>
          </details>
        </section>
      ) : null}

      {selling ? (
        <>
          {seesDeals ? (
          <section className="mb-10" aria-labelledby="client-deals">
            <h2 id="client-deals" className="section-title mb-3">
              Deals
            </h2>
            {selling.deals.length > 0 ? (
              <div className="mb-4">
                <DealTable deals={selling.deals} currency={selling.currency} today={today} showCompany={false} />
              </div>
            ) : (
              <p className="mb-4 text-muted">No deals with {client.name} yet.</p>
            )}
            {can(user, "deals", "create") ? (
            <details className="rounded-xl border border-line-strong">
              <summary className="cursor-pointer px-4 py-3 font-bold text-ink">New deal with {client.name}</summary>
              <div className="max-w-2xl border-t border-line px-4 py-4">
                <DealCreateForm
                  stages={selling.stages}
                  companies={selling.companies}
                  people={selling.people}
                  me={user.id}
                  defs={selling.dealDefs}
                  currency={selling.currency}
                  defaultClientId={client.id}
                />
              </div>
            </details>
            ) : null}
          </section>
          ) : null}

          {seesContacts ? (
          <section className="mb-10" aria-labelledby="client-contacts">
            <h2 id="client-contacts" className="section-title mb-3">
              Contacts
            </h2>
            {selling.contacts.length > 0 ? (
              <ul className="mb-4 divide-y divide-line border-y border-line">
                {selling.contacts.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
                    <Link href={`/sales/contacts/${c.id}`} className="font-semibold text-ink hover:underline">
                      {c.name}
                    </Link>
                    {c.jobTitle ? <span className="text-muted">{c.jobTitle}</span> : null}
                    {c.email ? <span className="text-body">{c.email}</span> : null}
                    {c.phone ? <span className="tabular text-body">{c.phone}</span> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mb-4 text-muted">No contacts at {client.name} yet.</p>
            )}
            {can(user, "contacts", "create") ? (
            <details className="rounded-xl border border-line-strong">
              <summary className="cursor-pointer px-4 py-3 font-bold text-ink">Add a contact at {client.name}</summary>
              <div className="max-w-2xl border-t border-line px-4 py-4">
                <ContactForm
                  companies={selling.companies}
                  people={selling.people}
                  me={user.id}
                  defs={selling.contactDefs}
                  defaultClientId={client.id}
                />
              </div>
            </details>
            ) : null}
          </section>
          ) : null}

          <section className="mb-10 max-w-3xl" aria-labelledby="client-activity">
            <h2 id="client-activity" className="section-title">
              Sales activity
            </h2>
            <p className="hint mb-3">Everything logged on {client.name}, its deals and its contacts.</p>
            {editsSales ? (
              <details className="mb-4 rounded-xl border border-line-strong">
                <summary className="cursor-pointer px-4 py-3 font-bold text-ink">Log an activity or plan a follow-up</summary>
                <div className="border-t border-line px-4 py-4">
                  <ActivityForm targetType="client" targetId={client.id} people={selling.people} me={user.id} />
                </div>
              </details>
            ) : null}
            <ActivityTimeline
              items={selling.activity}
              today={today}
              viewer={{ id: user.id, admin: can(user, "deals", "delete") || can(user, "contacts", "delete") }}
              showTarget
            />
          </section>
        </>
      ) : null}

      {prospect || !seesProjects ? null : (
        <section className="mb-10" aria-labelledby="client-projects">
          <h2 id="client-projects" className="section-title mb-3">
            Projects
          </h2>
          {projects.length > 0 ? (
            <div className="mb-4 overflow-x-auto">
              <table className="table min-w-[36rem]">
                <thead>
                  <tr>
                    <th>Project</th>
                    <th>Status</th>
                    <th>Tasks done</th>
                    <th>Due</th>
                    <th>Portal</th>
                  </tr>
                </thead>
                <tbody>
                  {projects.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <Link href={`/projects/${p.id}`} className="font-bold text-ink hover:underline">
                          {p.name}
                        </Link>
                        {p.archivedAt ? <span className="chip ml-2">Archived</span> : null}
                      </td>
                      <td>
                        <ProjectStatusPill status={p.status} />
                      </td>
                      <td>
                        <Progress done={p.done} total={p.total} label="tasks done" />
                      </td>
                      <td>
                        <DueDate date={p.dueDate} today={today} done={p.status === "completed"} />
                      </td>
                      <td>{p.clientVisible ? "Shared" : <span className="text-faint">Not shared</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mb-4 text-muted">No projects for this client yet.</p>
          )}
          {can(user, "projects", "create") ? (
            <details className="rounded-xl border border-line-strong">
              <summary className="cursor-pointer px-4 py-3 font-bold text-ink">Create a project for {client.name}</summary>
              <div className="max-w-2xl border-t border-line px-4 py-4">
                <ProjectCreateForm clients={[{ id: client.id, name: client.name }]} defaultClientId={client.id} />
              </div>
            </details>
          ) : null}
        </section>
      )}

      {prospect ? null : (
        <section className="mb-10" aria-labelledby="client-portal">
          <h2 id="client-portal" className="section-title">
            Portal users
          </h2>
          <p className="hint mb-3">
            People at {client.name} who can sign in and follow the projects you share. They see progress and task names,
            never internal comments, time or costs.
          </p>
          {portalUsers.length > 0 ? (
            <ul className="mb-4 divide-y divide-line border-y border-line">
              {portalUsers.map((p) => (
                <li key={p.id} className="py-2.5">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="font-semibold text-ink">{p.name}</span>
                    <span className="text-body">{p.email}</span>
                    {managesUsers && p.isActive ? <RoleSelect userId={p.id} roleId={p.roleId} name={p.name} roles={portalRoles} /> : <span className="text-muted">{p.roleName}</span>}
                    <span className="text-muted">
                      {!p.isActive
                        ? "Deactivated"
                        : !p.passwordSetAt
                          ? "Invited, not accepted yet"
                          : p.lastLoginAt
                            ? `Last signed in ${formatDate(p.lastLoginAt.toISOString().slice(0, 10), today)}`
                            : "Has not signed in yet"}
                    </span>
                    {managesUsers ? (
                      <span className="ml-auto">
                        {p.isActive ? (
                          <ConfirmButton
                            action={setUserActiveAction.bind(null, p.id, false)}
                            label="Deactivate"
                            confirmLabel="Confirm deactivate"
                            className="btn btn-ghost btn-sm text-danger"
                          />
                        ) : (
                          <ActionButton action={setUserActiveAction.bind(null, p.id, true)}>Reactivate</ActionButton>
                        )}
                      </span>
                    ) : null}
                  </div>
                  {managesUsers && p.isActive ? (
                    <div className="mt-2">
                      <AccountActions userId={p.id} name={p.name} accepted={p.passwordSetAt !== null} twoFactorOn={p.twoFactorOn} />
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {managesUsers && portalUsers.length > 0 ? (
            <div className="mb-4">
              <EmailHistory userIds={portalUsers.map((p) => p.id)} title="Email the suite sent to these people" />
            </div>
          ) : null}
          {managesUsers ? (
            client.archivedAt ? null : (
              <div className="rounded-xl border border-line-strong p-4">
                <h3 className="mb-3 font-bold text-ink">Invite a portal user</h3>
                <PortalUserForm client={{ id: client.id, name: client.name }} roles={portalRoles} />
              </div>
            )
          ) : (
            <p className="text-muted">Ask an admin to invite or remove portal users.</p>
          )}
        </section>
      )}

      <section className="mb-10 max-w-3xl" aria-labelledby="client-files">
        <h2 id="client-files" className="section-title mb-3">
          Files
        </h2>
        <Attachments user={user} entity="client" entityId={client.id} />
        <DriveLink kind="client" id={client.id} url={client.driveUrl} canEdit={can(user, "clients", "edit")} />
      </section>

      <div className="mb-10 max-w-3xl empty:hidden">
        <CustomFieldsCard user={user} entity="client" recordId={client.id} canEdit={client.archivedAt === null} />
      </div>

      <section className="mb-10" aria-labelledby="client-details">
        <h2 id="client-details" className="section-title mb-3">
          Details
        </h2>
        <div className="max-w-2xl">
          <Editable when={can(user, "clients", "edit")}>
          <ClientForm
            client={{
              id: client.id,
              name: client.name,
              contactName: client.contactName,
              contactEmail: client.contactEmail,
              phone: client.phone,
              website: client.website,
              notes: client.notes,
            }}
          />
          </Editable>
        </div>
      </section>

      {can(user, "clients", "delete") ? (
        <section aria-labelledby="client-archive" className="max-w-2xl rounded-xl border border-line-strong p-4">
          <h2 id="client-archive" className="section-title">
            {client.archivedAt ? "Restore" : "Archive"} {prospect ? "prospect" : "client"}
          </h2>
          <p className="hint mb-3">
            {client.archivedAt
              ? "Restoring returns the client to the client list."
              : "Archiving hides the client from lists and pickers. Projects and history are kept."}
          </p>
          {client.archivedAt ? (
            <ActionButton action={setClientArchivedAction.bind(null, id, false)}>Restore client</ActionButton>
          ) : (
            <ConfirmButton action={setClientArchivedAction.bind(null, id, true)} label="Archive client" confirmLabel="Confirm archive" />
          )}
        </section>
      ) : null}
    </div>
  );
}
