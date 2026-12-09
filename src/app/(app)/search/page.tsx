import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState, PageHeader } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { searchAll } from "@/lib/data";
import { dealRef } from "@/lib/sales";
import { searchSales } from "@/lib/sales-data";
import { one, taskHref, type SearchParams } from "@/lib/urls";

export const metadata: Metadata = { title: "Search" };

export default async function SearchPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireStaff();
  const q = one((await searchParams).q) ?? "";
  const [results, sales] = await Promise.all([searchAll(user, q), searchSales(user, q)]);
  const total =
    results.tasks.length +
    results.projects.length +
    results.clients.length +
    sales.deals.length +
    sales.contacts.length +
    sales.leads.length;

  return (
    <>
      <PageHeader
        title="Search"
        description={q.length >= 2 ? `${total} ${total === 1 ? "result" : "results"} for "${q}"` : "Type at least two characters in the search box above."}
      />
      {q.length >= 2 && total === 0 ? (
        <EmptyState title="No matches">
          Search looks at task names, task numbers such as WEB-12, project names and client names.
        </EmptyState>
      ) : null}
      <div className="max-w-3xl space-y-8">
        {results.tasks.length > 0 ? (
          <section aria-labelledby="search-tasks">
            <h2 id="search-tasks" className="section-title border-b border-line-strong pb-2">
              Tasks
            </h2>
            <ul>
              {results.tasks.map((t) => (
                <li key={t.id} className="flex items-center gap-3 border-b border-line py-2">
                  <span className="tabular w-[4.5rem] shrink-0 text-[0.86rem] font-semibold text-muted">
                    {t.projectKey}-{t.number}
                  </span>
                  <Link href={taskHref(t.projectId, t.id)} className={`min-w-0 flex-1 truncate font-semibold hover:underline ${t.done ? "text-muted line-through" : "text-ink"}`}>
                    {t.title}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {results.projects.length > 0 ? (
          <section aria-labelledby="search-projects">
            <h2 id="search-projects" className="section-title border-b border-line-strong pb-2">
              Projects
            </h2>
            <ul>
              {results.projects.map((p) => (
                <li key={p.id} className="border-b border-line py-2">
                  <Link href={`/projects/${p.id}`} className="font-semibold text-ink hover:underline">
                    {p.name}
                  </Link>
                  <span className="tabular ml-2 text-[0.86rem] font-semibold text-muted">{p.key}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {results.clients.length > 0 ? (
          <section aria-labelledby="search-clients">
            <h2 id="search-clients" className="section-title border-b border-line-strong pb-2">
              Clients
            </h2>
            <ul>
              {results.clients.map((c) => (
                <li key={c.id} className="border-b border-line py-2">
                  <Link href={`/clients/${c.id}`} className="font-semibold text-ink hover:underline">
                    {c.name}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {sales.deals.length > 0 ? (
          <section aria-labelledby="search-deals">
            <h2 id="search-deals" className="section-title border-b border-line-strong pb-2">
              Deals
            </h2>
            <ul>
              {sales.deals.map((d) => (
                <li key={d.id} className="flex items-center gap-3 border-b border-line py-2">
                  <span className="tabular w-[4.5rem] shrink-0 text-[0.86rem] font-semibold text-muted">{dealRef(d.number)}</span>
                  <Link href={`/sales/deals/${d.id}`} className="min-w-0 flex-1 truncate font-semibold text-ink hover:underline">
                    {d.title}
                  </Link>
                  {d.clientName ? <span className="truncate text-muted">{d.clientName}</span> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {sales.contacts.length > 0 ? (
          <section aria-labelledby="search-contacts">
            <h2 id="search-contacts" className="section-title border-b border-line-strong pb-2">
              Contacts
            </h2>
            <ul>
              {sales.contacts.map((c) => (
                <li key={c.id} className="border-b border-line py-2">
                  <Link href={`/sales/contacts/${c.id}`} className="font-semibold text-ink hover:underline">
                    {c.name}
                  </Link>
                  {c.clientName ? <span className="ml-2 text-muted">{c.clientName}</span> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {sales.leads.length > 0 ? (
          <section aria-labelledby="search-leads">
            <h2 id="search-leads" className="section-title border-b border-line-strong pb-2">
              Leads
            </h2>
            <ul>
              {sales.leads.map((l) => (
                <li key={l.id} className="border-b border-line py-2">
                  <Link href={`/sales/leads/${l.id}`} className="font-semibold text-ink hover:underline">
                    {l.name}
                  </Link>
                  {l.companyName ? <span className="ml-2 text-muted">{l.companyName}</span> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </>
  );
}
