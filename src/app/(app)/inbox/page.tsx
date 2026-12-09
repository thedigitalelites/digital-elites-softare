import type { Metadata } from "next";
import Link from "next/link";
import { markAllReadAction, openNotificationAction } from "@/actions/admin";
import { Tabs } from "@/components/sales-ui";
import { EmptyState, PageHeader } from "@/components/ui";
import { requireStaff } from "@/lib/auth";
import { countUnreadByModule, listNotifications } from "@/lib/data";
import { relativeTime } from "@/lib/format";
import { MODULE_KEYS, MODULES, type ModuleKey } from "@/lib/notifications";
import { one, type SearchParams } from "@/lib/urls";

export const metadata: Metadata = { title: "Inbox" };

export default async function InboxPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const user = await requireStaff();
  const sp = await searchParams;
  const moduleParam = one(sp.module);
  const moduleKey = MODULE_KEYS.includes(moduleParam as ModuleKey) ? (moduleParam as ModuleKey) : undefined;
  const unreadOnly = one(sp.show) === "unread";
  const [items, unreadBy] = await Promise.all([listNotifications(user.id, { module: moduleKey, unreadOnly }), countUnreadByModule(user.id)]);
  const unreadTotal = Object.values(unreadBy).reduce((sum, n) => sum + n, 0);
  const unreadHere = moduleKey ? (unreadBy[moduleKey] ?? 0) : unreadTotal;
  const now = new Date();
  const href = (m: ModuleKey | undefined, unread: boolean) => {
    const params = new URLSearchParams();
    if (m) params.set("module", m);
    if (unread) params.set("show", "unread");
    const qs = params.toString();
    return qs ? `/inbox?${qs}` : "/inbox";
  };

  return (
    <>
      <PageHeader title="Inbox" description="Everything the suite has told you, newest first. Choose what reaches you, and how, in your notification settings.">
        <Link href="/account/notifications" className="btn btn-ghost">
          Notification settings
        </Link>
        {unreadHere > 0 ? (
          <form action={markAllReadAction.bind(null, moduleKey ?? "")}>
            <button type="submit" className="btn btn-secondary">
              {moduleKey ? `Mark ${MODULES[moduleKey]} as read` : "Mark all as read"}
            </button>
          </form>
        ) : null}
      </PageHeader>

      <Tabs
        items={[
          { href: href(undefined, unreadOnly), label: "All", active: !moduleKey, count: unreadTotal || undefined },
          ...MODULE_KEYS.map((m) => ({ href: href(m, unreadOnly), label: MODULES[m], active: moduleKey === m, count: unreadBy[m] || undefined })),
        ]}
      />
      <p className="mb-4">
        <Link href={href(moduleKey, !unreadOnly)} className="link" aria-pressed={unreadOnly}>
          {unreadOnly ? "Show read ones too" : "Show unread only"}
        </Link>
      </p>

      {items.length === 0 ? (
        <EmptyState title={unreadOnly ? "Nothing unread" : "Nothing yet"}>
          {unreadOnly ? "You are up to date." : "You are told here when something needs you: an assignment, a comment, an approval, a new lead."}
        </EmptyState>
      ) : (
        <ul className="max-w-3xl border-t border-line">
          {items.map((n) => (
            <li key={n.id} className="flex items-center gap-3 border-b border-line py-2.5">
              <span aria-hidden className={`size-2 shrink-0 rounded-full ${n.readAt ? "bg-transparent" : "bg-brand"}`} />
              <span className={`min-w-0 flex-1 ${n.readAt ? "text-body" : "font-semibold text-ink"}`}>
                {n.title}
                {n.readAt ? null : <span className="sr-only"> (unread)</span>}
              </span>
              {moduleKey ? null : <span className="chip hidden sm:inline-flex">{MODULES[n.module as ModuleKey] ?? n.module}</span>}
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
