import type { Metadata } from "next";
import Link from "next/link";
import { ClientForm } from "@/components/project-forms";
import { EmptyState, PageHeader } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { listClients } from "@/lib/data";
import { one, type SearchParams } from "@/lib/urls";

export const metadata: Metadata = { title: "Clients" };

export default async function ClientsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireStaff();
  const sp = await searchParams;
  const showArchived = one(sp.archived) === "1";
  const clients = await listClients({ includeArchived: showArchived });

  return (
    <>
      <PageHeader title="Clients" description="One record per client: who to contact, their projects and their portal logins.">
        <Link href={showArchived ? "/clients" : "/clients?archived=1"} className="btn btn-ghost">
          {showArchived ? "Hide archived" : "Show archived"}
        </Link>
      </PageHeader>

      <details className="mb-6 rounded-xl border border-line-strong" open={clients.length === 0}>
        <summary className="cursor-pointer px-4 py-3 font-bold text-ink">Add a client</summary>
        <div className="max-w-2xl border-t border-line px-4 py-4">
          <ClientForm />
        </div>
      </details>

      {clients.length === 0 ? (
        <EmptyState title="No clients yet">Add the first client above, then create projects for them.</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="table min-w-[36rem]">
            <thead>
              <tr>
                <th>Client</th>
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
