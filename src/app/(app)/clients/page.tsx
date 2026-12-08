import type { Metadata } from "next";
import Link from "next/link";
import { ClientForm } from "@/components/project-forms";
import { ProspectForm } from "@/components/sales-forms";
import { Tabs } from "@/components/sales-ui";
import { EmptyState, PageHeader } from "@/components/ui";
import { can, seesProspects } from "@/lib/access";
import { requireCan } from "@/lib/auth";
import { listClients } from "@/lib/data";
import { one, type SearchParams } from "@/lib/urls";

export const metadata: Metadata = { title: "Clients" };

export default async function ClientsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireCan("clients");
  const sp = await searchParams;
  const showArchived = one(sp.archived) === "1";
  const sales = seesProspects(user);
  // Prospects belong to the pipeline. Without a view of deals the page only ever lists clients.
  const prospects = sales && one(sp.show) === "prospects";
  const clients = await listClients({ includeArchived: showArchived, lifecycle: prospects ? "prospect" : "client" });
  const base = prospects ? "/clients?show=prospects" : "/clients";

  return (
    <>
      <PageHeader
        title="Clients"
        description={
          prospects
            ? "Companies in the sales pipeline. A prospect becomes a client when one of its deals is won."
            : "One record per client: who to contact, their projects and their portal logins."
        }
      >
        <Link href={showArchived ? base : `${base}${prospects ? "&" : "?"}archived=1`} className="btn btn-ghost">
          {showArchived ? "Hide archived" : "Show archived"}
        </Link>
      </PageHeader>

      {sales ? (
        <Tabs
          items={[
            { href: "/clients", label: "Clients", active: !prospects },
            { href: "/clients?show=prospects", label: "Prospects", active: prospects },
          ]}
        />
      ) : null}

      {can(user, prospects ? "contacts" : "clients", "create") ? (
        <details className="mb-6 rounded-xl border border-line-strong" open={clients.length === 0}>
          <summary className="cursor-pointer px-4 py-3 font-bold text-ink">{prospects ? "Add a prospect" : "Add a client"}</summary>
          <div className="max-w-2xl border-t border-line px-4 py-4">{prospects ? <ProspectForm /> : <ClientForm />}</div>
        </details>
      ) : null}

      {clients.length === 0 ? (
        <EmptyState title={prospects ? "No prospects yet" : "No clients yet"}>
          {prospects
            ? "Prospects are added here, when a lead is converted, or when a deal names a new company."
            : "Add the first client above, then create projects for them."}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="table min-w-[36rem]">
            <thead>
              <tr>
                <th>{prospects ? "Prospect" : "Client"}</th>
                <th>Main contact</th>
                <th>Email</th>
                <th className="text-right">Active projects</th>
              </tr>
            </thead>
            <tbody>
              {clients.map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link href={`/clients/${c.id}`} className="font-bold text-ink hover:underline">
                      {c.name}
                    </Link>
                    {c.archivedAt ? <span className="chip ml-2">Archived</span> : null}
                  </td>
                  <td>{c.contactName || <span className="text-faint">Not set</span>}</td>
                  <td>{c.contactEmail || <span className="text-faint">Not set</span>}</td>
                  <td className="tabular text-right">{c.projectCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
