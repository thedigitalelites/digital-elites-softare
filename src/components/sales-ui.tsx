import { CalendarCheck, Mail, NotebookPen, Phone, SquareCheckBig, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import type { ActivityType, DealStatus, LeadStatus } from "@/db/schema";
import { formatDate, isOverdue } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { ACTIVITY_LABEL, DEAL_STATUS_LABEL, LEAD_STATUS_LABEL, dealRef } from "@/lib/sales";
import type { ActivityRow, DealRow } from "@/lib/sales-data";
import { DeleteActivityButton, FollowUpToggle } from "./sales-forms";
import { Avatar } from "./ui";

const DEAL_STATUS_STYLE: Record<DealStatus, string> = {
  open: "bg-canvas text-body",
  won: "bg-brand-soft text-ink",
  lost: "bg-danger-soft text-danger",
};

export function DealStatusPill({ status }: { status: DealStatus }) {
  return <span className={`chip ${DEAL_STATUS_STYLE[status]}`}>{DEAL_STATUS_LABEL[status]}</span>;
}

const LEAD_STATUS_STYLE: Record<LeadStatus, string> = {
  new: "bg-brand-soft text-ink",
  working: "bg-warn-soft text-warn",
  converted: "bg-canvas text-body",
  disqualified: "bg-canvas text-muted",
};

export function LeadStatusPill({ status }: { status: LeadStatus }) {
  return <span className={`chip ${LEAD_STATUS_STYLE[status]}`}>{LEAD_STATUS_LABEL[status]}</span>;
}

/** A figure with its label, used in the summary rows at the top of sales pages. */
export function Stat({ value, label, tone }: { value: ReactNode; label: string; tone?: "danger" }) {
  return (
    <div className="min-w-[8rem] px-5 first:pl-0">
      <dd className={`tabular text-[1.7rem] font-extrabold leading-tight ${tone === "danger" ? "text-danger" : "text-ink"}`}>{value}</dd>
      <dt className="text-muted">{label}</dt>
    </div>
  );
}

export function StatRow({ children }: { children: ReactNode }) {
  return <dl className="mb-6 flex flex-wrap gap-y-4 divide-x divide-line border-b border-line pb-4">{children}</dl>;
}

/** Links that switch between views of one page, with the current one marked. */
export function Tabs({ items }: { items: { href: string; label: string; active: boolean; count?: number }[] }) {
  return (
    <nav className="mb-5 flex flex-wrap gap-1 border-b border-line" aria-label="Views">
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.active ? "page" : undefined}
          className={`-mb-px border-b-2 px-3 pb-2 pt-1 font-semibold ${
            item.active ? "border-brand text-ink" : "border-transparent text-muted hover:text-ink"
          }`}
        >
          {item.label}
          {item.count !== undefined ? <span className="tabular ml-1.5 text-muted">{item.count}</span> : null}
        </Link>
      ))}
    </nav>
  );
}

const ACTIVITY_ICON: Record<ActivityType, LucideIcon> = {
  note: NotebookPen,
  call: Phone,
  email: Mail,
  meeting: Users,
  todo: SquareCheckBig,
};

function targetLink(a: ActivityRow): { href: string; label: string } | null {
  if (a.dealId) return { href: `/sales/deals/${a.dealId}`, label: a.dealTitle ?? "Deal" };
  if (a.leadId) return { href: `/sales/leads/${a.leadId}`, label: a.leadName ?? "Lead" };
  if (a.contactId) return { href: `/sales/contacts/${a.contactId}`, label: a.contactName ?? "Contact" };
  if (a.clientId) return { href: `/clients/${a.clientId}`, label: a.clientName ?? "Company" };
  return null;
}

/**
 * Calls, emails, meetings, notes and follow-ups, newest first. Open
 * follow-ups carry a tick box and are listed before the history.
 */
export function ActivityTimeline({
  items,
  today,
  viewer,
  showTarget = false,
  plain = false,
  empty = "Nothing logged yet.",
}: {
  items: ActivityRow[];
  today: string;
  viewer: { id: string; admin: boolean };
  /** Link each entry to the deal, lead, contact or company it belongs to. */
  showTarget?: boolean;
  /** One list in the order given, with no Follow-ups and History headings. */
  plain?: boolean;
  empty?: string;
}) {
  if (items.length === 0) return <p className="text-muted">{empty}</p>;
  const open = items.filter((a) => a.dueDate && !a.doneAt).sort((a, b) => (a.dueDate! < b.dueDate! ? -1 : 1));
  const history = items.filter((a) => !(a.dueDate && !a.doneAt));

  const row = (a: ActivityRow) => {
    const Icon = ACTIVITY_ICON[a.type];
    const planned = a.dueDate !== null;
    const target = showTarget ? targetLink(a) : null;
    const when = a.doneAt ?? a.createdAt;
    return (
      <li key={a.id} className="flex gap-3 py-3">
        <span className="mt-0.5 flex w-5 shrink-0 justify-center">
          {planned ? (
            <FollowUpToggle id={a.id} done={a.doneAt !== null} label={a.subject} />
          ) : (
            <Icon size={16} className="text-muted" aria-hidden />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <p className={`font-semibold ${planned && a.doneAt ? "text-muted line-through" : "text-ink"}`}>{a.subject}</p>
          {a.body ? <p className="mt-0.5 whitespace-pre-wrap break-words text-body">{a.body}</p> : null}
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[0.9rem] text-muted">
            <span>{ACTIVITY_LABEL[a.type]}</span>
            {planned && !a.doneAt ? (
              <span className={isOverdue(a.dueDate, today, false) ? "font-semibold text-danger" : ""}>
                Due {formatDate(a.dueDate, today)}
                {a.ownerName ? `, ${a.ownerName}` : ""}
              </span>
            ) : (
              <span>
                {planned ? "Done " : ""}
                {formatDate(when.toISOString().slice(0, 10), today)}
                {a.authorName ? `, ${a.authorName}` : ""}
              </span>
            )}
            {target ? (
              <Link href={target.href} className="link truncate">
                {target.label}
              </Link>
            ) : null}
          </p>
        </div>
        {viewer.admin || a.createdBy === viewer.id ? <DeleteActivityButton id={a.id} label={a.subject} /> : null}
      </li>
    );
  };

  if (plain) return <ul className="divide-y divide-line border-y border-line">{items.map(row)}</ul>;

  return (
    <div>
      {open.length > 0 ? (
        <>
          <h3 className="flex items-center gap-1.5 font-bold text-ink">
            <CalendarCheck size={15} aria-hidden />
            Follow-ups
          </h3>
          <ul className="mb-4 divide-y divide-line border-b border-line">{open.map(row)}</ul>
        </>
      ) : null}
      {history.length > 0 ? (
        <>
          {open.length > 0 ? <h3 className="font-bold text-ink">History</h3> : null}
          <ul className="divide-y divide-line">{history.map(row)}</ul>
        </>
      ) : null}
    </div>
  );
}

/** Deals as rows. Open deals show their stage and expected close; closed ones show the outcome and date. */
export function DealTable({
  deals,
  currency,
  today,
  showCompany = true,
}: {
  deals: DealRow[];
  currency: string;
  today: string;
  showCompany?: boolean;
}) {
  // Values arrive as null for roles that may not see money on deals; the column is then left out.
  const money = deals.some((d) => d.amount !== null);
  return (
    <div className="overflow-x-auto">
      <table className="table min-w-[44rem]">
        <thead>
          <tr>
            <th>Deal</th>
            {showCompany ? <th>Company</th> : null}
            <th>Stage</th>
            {money ? <th className="text-right">Value</th> : null}
            <th>Close</th>
            <th>Owner</th>
          </tr>
        </thead>
        <tbody>
          {deals.map((d) => {
            const closed = d.status !== "open";
            const closeDate = closed ? (d.closedAt?.toISOString().slice(0, 10) ?? null) : d.expectedCloseDate;
            return (
              <tr key={d.id}>
                <td>
                  <span className="tabular mr-2 text-[0.86rem] font-semibold text-muted">{dealRef(d.number)}</span>
                  <Link href={`/sales/deals/${d.id}`} className="font-bold text-ink hover:underline">
                    {d.title}
                  </Link>
                </td>
                {showCompany ? (
                  <td>
                    {d.clientId && d.clientName ? (
                      <Link href={`/clients/${d.clientId}`} className="hover:underline">
                        {d.clientName}
                      </Link>
                    ) : (
                      <span className="text-faint">None</span>
                    )}
                  </td>
                ) : null}
                <td>
                  {closed ? (
                    <span className="inline-flex flex-wrap items-center gap-2">
                      <DealStatusPill status={d.status} />
                      {d.status === "lost" && d.lostReason ? <span className="text-muted">{d.lostReason}</span> : null}
                    </span>
                  ) : (
                    d.stageName
                  )}
                </td>
                {money ? <td className="tabular text-right font-semibold text-ink">{d.amount !== null ? formatMoney(d.amount, currency) : ""}</td> : null}
                <td className={`tabular ${!closed && isOverdue(closeDate, today, false) ? "font-semibold text-danger" : ""}`}>
                  {closeDate ? formatDate(closeDate, today) : <span className="text-faint">Not set</span>}
                </td>
                <td>
                  {d.ownerId && d.ownerName ? (
                    <span className="inline-flex items-center gap-2">
                      <Avatar id={d.ownerId} name={d.ownerName} />
                      {d.ownerName}
                    </span>
                  ) : (
                    <span className="text-faint">Nobody</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
