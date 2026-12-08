import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState, PageHeader } from "@/components/ui";
import { requireCan } from "@/lib/auth";
import { AUDIT_PAGE_SIZE, listAudit } from "@/lib/data";
import { one, type SearchParams } from "@/lib/urls";
import { getWorkspace } from "@/lib/workspace";

export const metadata: Metadata = { title: "Audit log" };

export default async function AuditPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const admin = await requireCan("audit");
  const requested = Number(one((await searchParams).page) ?? "1");
  const page = Number.isInteger(requested) && requested >= 1 && requested <= 10000 ? requested : 1;
  const [rows, ws] = await Promise.all([listAudit(admin, page), getWorkspace()]);
  const hasNext = rows.length > AUDIT_PAGE_SIZE;
  const stamp = new Intl.DateTimeFormat("en-GB", {
    timeZone: ws?.timezone ?? "UTC",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Audit log"
        description={`Every change and sign-in, newest first. Times are in ${ws?.timezone ?? "UTC"}. Entries cannot be edited or deleted from the app.`}
      />
      {rows.length === 0 ? (
        <EmptyState title="No entries on this page" />
      ) : (
        <div className="overflow-x-auto">
          <table className="table min-w-[44rem]">
            <thead>
              <tr>
                <th className="w-44">When</th>
                <th className="w-44">Who</th>
                <th>What</th>
                <th className="w-44">Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, AUDIT_PAGE_SIZE).map((r) => (
                <tr key={r.id}>
                  <td className="tabular whitespace-nowrap text-body">{stamp.format(r.createdAt)}</td>
                  <td className="font-semibold text-ink">{r.actorName ?? (r.actorId ? "Removed user" : (r.via ?? "System"))}</td>
                  <td>{r.summary}</td>
                  <td className="text-muted">{r.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <nav aria-label="Pages" className="mt-4 flex items-center gap-2">
        {page > 1 ? (
          <Link href={`/admin/audit?page=${page - 1}`} className="btn btn-secondary btn-sm">
            Newer
          </Link>
        ) : null}
        <span className="tabular text-muted">Page {page}</span>
        {hasNext ? (
          <Link href={`/admin/audit?page=${page + 1}`} className="btn btn-secondary btn-sm">
            Older
          </Link>
        ) : null}
      </nav>
    </div>
  );
}
