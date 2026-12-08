import { Download } from "lucide-react";
import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { importContactsAction } from "@/actions/sales";
import { ContactForm, ImportForm } from "@/components/sales-forms";
import { EmptyState, PageHeader } from "@/components/ui";
import { requireCan } from "@/lib/auth";
import { listCompanyOptions, listContacts, listCustomFields, listSalesPeople } from "@/lib/sales-data";
import { one, type SearchParams } from "@/lib/urls";
import { can } from "@/lib/access";

export const metadata: Metadata = { title: "Contacts" };

export default async function ContactsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireCan("contacts");
  const sp = await searchParams;
  const q = one(sp.q);
  const showArchived = one(sp.archived) === "1";
  const [contacts, companies, people, defs] = await Promise.all([
    listContacts(user, { q, includeArchived: showArchived }),
    listCompanyOptions(user),
    listSalesPeople(user),
    listCustomFields(user, { entity: "contact" }),
  ]);

  return (
    <>
      <PageHeader title="Contacts" description="The people you talk to at clients and prospects.">
        <Link href={showArchived ? "/sales/contacts" : "/sales/contacts?archived=1"} className="btn btn-ghost">
          {showArchived ? "Hide archived" : "Show archived"}
        </Link>
        {can(user, "contacts", "export") ? (
          <a href="/sales/export/contacts" className="btn btn-ghost" download>
            <Download size={15} aria-hidden />
            Export CSV
          </a>
        ) : null}
      </PageHeader>

      {can(user, "contacts", "create") ? (
        <div className="mb-5 grid items-start gap-3 lg:grid-cols-2">
          <details className="rounded-xl border border-line-strong" open={contacts.length === 0 && !q}>
            <summary className="cursor-pointer px-4 py-3 font-bold text-ink">Add a contact</summary>
            <div className="border-t border-line px-4 py-4">
              <ContactForm companies={companies} people={people} me={user.id} defs={defs} />
            </div>
          </details>
          <details className="rounded-xl border border-line-strong">
            <summary className="cursor-pointer px-4 py-3 font-bold text-ink">Import from a spreadsheet</summary>
            <div className="border-t border-line px-4 py-4">
              <ImportForm action={importContactsAction} noun="contacts" columns="Name, Email, Phone, Job title, Company, Notes" />
              <p className="hint mt-3">
                A company that is not on file yet is added as a prospect. Rows whose email is already a contact are skipped.
              </p>
            </div>
          </details>
        </div>
      ) : null}

      <Form action="/sales/contacts" className="mb-4 flex flex-wrap items-center gap-2">
        {showArchived ? <input type="hidden" name="archived" value="1" /> : null}
        <input
          name="q"
          type="search"
          aria-label="Find a contact"
          placeholder="Find by name, email or company"
          defaultValue={q ?? ""}
          key={q ?? ""}
          className="input h-8 w-72"
        />
        <button type="submit" className="btn btn-secondary btn-sm">
          Search
        </button>
        {q ? (
          <Link href={showArchived ? "/sales/contacts?archived=1" : "/sales/contacts"} className="btn btn-ghost btn-sm">
            Clear
          </Link>
        ) : null}
      </Form>

      {contacts.length === 0 ? (
        <EmptyState title={q ? "No contacts match" : "No contacts yet"}>
          {q ? "Try a different name, email or company." : "Add a contact above, import a spreadsheet, or convert a lead."}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="table min-w-[44rem]">
            <thead>
              <tr>
                <th>Name</th>
                <th>Company</th>
                <th>Job title</th>
                <th>Email</th>
                <th>Phone</th>
                <th>Owner</th>
              </tr>
            </thead>
            <tbody>
              {contacts.map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link href={`/sales/contacts/${c.id}`} className="font-bold text-ink hover:underline">
                      {c.name}
                    </Link>
                    {c.archivedAt ? <span className="chip ml-2">Archived</span> : null}
                  </td>
                  <td>
                    {c.clientId && c.clientName ? (
                      <Link href={`/clients/${c.clientId}`} className="hover:underline">
                        {c.clientName}
                      </Link>
                    ) : (
                      <span className="text-faint">None</span>
                    )}
                  </td>
                  <td>{c.jobTitle || <span className="text-faint">Not set</span>}</td>
                  <td>{c.email || <span className="text-faint">Not set</span>}</td>
                  <td className="tabular">{c.phone || <span className="text-faint">Not set</span>}</td>
                  <td>{c.ownerName ?? <span className="text-faint">Nobody</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
