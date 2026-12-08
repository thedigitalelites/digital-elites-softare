import type { Metadata } from "next";
import { markAllReadAction, openNotificationAction } from "@/actions/admin";
import { EmptyState, PageHeader } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { listNotifications } from "@/lib/data";
import { relativeTime } from "@/lib/format";

export const metadata: Metadata = { title: "Inbox" };

export default async function InboxPage() {
  const user = await requireStaff();
  const items = await listNotifications(user.id);
  const unread = items.filter((n) => !n.readAt).length;
  const now = new Date();

  return (
    <>
      <PageHeader title="Inbox" description="Assignments and comments on tasks you are involved in.">
        {unread > 0 ? (
          <form action={markAllReadAction}>
            <button type="submit" className="btn btn-secondary">
              Mark all as read
            </button>
          </form>
        ) : null}
      </PageHeader>
      {items.length === 0 ? (
        <EmptyState title="Nothing yet">You are notified here when someone assigns you a task or comments on one of yours.</EmptyState>
      ) : (
        <ul className="max-w-3xl border-t border-line">
          {items.map((n) => (
            <li key={n.id} className="flex items-center gap-3 border-b border-line py-2.5">
              <span
                aria-hidden
                className={`size-2 shrink-0 rounded-full ${n.readAt ? "bg-transparent" : "bg-brand"}`}
              />
              <span className={`min-w-0 flex-1 ${n.readAt ? "text-body" : "font-semibold text-ink"}`}>
                {n.title}
                {n.readAt ? null : <span className="sr-only"> (unread)</span>}
              </span>
              <span className="shrink-0 text-muted">{relativeTime(n.createdAt, now)}</span>
              <form action={openNotificationAction.bind(null, n.id)}>
                <button type="submit" className="btn btn-secondary btn-sm">
                  Open
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
