import { Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { importLeadsAction } from "@/actions/sales";
import { ImportForm, LeadForm } from "@/components/sales-forms";
import { LeadStatusPill, Tabs } from "@/components/sales-ui";
import { EmptyState, PageHeader } from "@/components/ui";
import type { LeadStatus } from "@/db/schema";
import { requireCan } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { LEAD_STATUSES, LEAD_STATUS_LABEL } from "@/lib/sales";
import { countLeadsByStatus, listCustomFields, listLeads, listSalesPeople } from "@/lib/sales-data";
import { one, type SearchParams } from "@/lib/urls";
import { getToday, getWorkspace } from "@/lib/workspace";
import { can } from "@/lib/access";

export const metadata: Metadata = { title: "Leads" };

export default async function LeadsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireCan("contacts");
  const param = one((await searchParams).status);
  const status: LeadStatus | "open" = LEAD_STATUSES.includes(param as LeadStatus) ? (param as LeadStatus) : "open";

  const [all, counts, people, defs, ws, { today }] = await Promise.all([
    listLeads(user, { status: status === "open" ? "all" : status }),
    countLeadsByStatus(user),
    listSalesPeople(user),
    listCustomFields(user, { entity: "lead" }),
    getWorkspace(),
    getToday(),
  ]);
  // The default view is the inbox: everything still waiting for a decision.
  const leads = status === "open" ? all.filter((l) => l.status === "new" || l.status === "working") : all;

  return (
    <>
      <PageHeader
        title="Leads"
        description="Enquiries that are not deals yet. Qualify each one, then convert it to a deal or disqualify it with a reason."
      >
        {can(user, "contacts", "export") ? (
          <a href="/sales/export/leads" className="btn btn-ghost" download>
            <Download size={15} aria-hidden />
            Export CSV
          </a>
        ) : null}
      </PageHeader>

      <Tabs
        items={[
          { href: "/sales/leads", label: "Inbox", active: status === "open", count: counts.new + counts.working },
          ...LEAD_STATUSES.map((s) => ({
            href: `/sales/leads?status=${s}`,
            label: LEAD_STATUS_LABEL[s],
            active: status === s,
            count: counts[s],
          })),
        ]}
      />

      {can(user, "contacts", "create") ? (
        <div className="mb-5 grid items-start gap-3 lg:grid-cols-2">
          <details className="rounded-xl border border-line-strong">
            <summary className="cursor-pointer px-4 py-3 font-bold text-ink">Add a lead</summary>
            <div className="border-t border-line px-4 py-4">
              <LeadForm people={people} defs={defs} />
            </div>
          </details>
          <details className="rounded-xl border border-line-strong">
            <summary className="cursor-pointer px-4 py-3 font-bold text-ink">Import from a spreadsheet</summary>
            <div className="border-t border-line px-4 py-4">
              <ImportForm action={importLeadsAction} noun="leads" columns="Name, Email, Phone, Company, Source, Message" />
            </div>
          </details>
        </div>
      ) : null}

      {ws?.leadFormEnabled ? null : (
        <p className="mb-5 text-muted">
          The public enquiry form is off, so website visitors cannot send leads here yet. An admin can turn it on in Sales
          settings.
        </p>
      )}

      {leads.length === 0 ? (
        <EmptyState title={status === "open" ? "The inbox is clear" : `No ${LEAD_STATUS_LABEL[status].toLowerCase()} leads`}>
          {status === "open" ? "New enquiries from the website form, imports and manual entries arrive here." : undefined}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="table min-w-[48rem]">
            <thead>
              <tr>
                <th>Lead</th>
                <th>Company</th>
                <th>Contact</th>
                <th>Source</th>
                <th>Received</th>
                <th>Owner</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {leads.map((l) => (
                <tr key={l.id}>
                  <td>
                    <Link href={`/sales/leads/${l.id}`} className="font-bold text-ink hover:underline">
                      {l.name}
                    </Link>
                  </td>
                  <td>{l.companyName || <span className="text-faint">Not given</span>}</td>
                  <td>{l.email || l.phone || <span className="text-faint">Not given</span>}</td>
                  <td>{l.source || <span className="text-faint">Not recorded</span>}</td>
                  <td className="tabular">{formatDate(l.createdAt.toISOString().slice(0, 10), today)}</td>
                  <td>{l.ownerName ?? <span className="text-faint">Nobody yet</span>}</td>
                  <td>
                    <LeadStatusPill status={l.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
