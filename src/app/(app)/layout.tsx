import { Search } from "lucide-react";
import Form from "next/form";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { LogoutButton } from "@/components/auth-forms";
import { MobileNav, SideNav, TimerWidget, type NavAccess } from "@/components/shell";
import { canSeeAutomations } from "@/lib/automation/access";
import { Avatar, Wordmark } from "@/components/ui";
import { can } from "@/lib/access";
import { requireStaff, type SessionUser } from "@/lib/auth";
import { countUnread, getRunningTimer } from "@/lib/data";
import { countPendingExpenses } from "@/lib/finance-data";
import { countLeaveToDecide } from "@/lib/people-data";
import { countNewLeads } from "@/lib/sales-data";
import { taskHref } from "@/lib/urls";
import { getWorkspace } from "@/lib/workspace";

const appName = process.env.NEXT_PUBLIC_APP_NAME ?? "The Digital Elites";

/** Workspace logo if one is set in Settings, otherwise the wordmark. */
async function Brand() {
  const ws = await getWorkspace();
  if (ws?.logoUrl) {
    // A plain img: the logo may live on any host the admin chooses.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={ws.logoUrl} alt={ws.name} className="h-9 w-auto max-w-[11rem] object-contain object-left" />;
  }
  return <Wordmark name={ws?.name ?? appName} />;
}

function navAccess(user: SessionUser): NavAccess {
  return {
    projects: can(user, "projects"),
    clients: can(user, "clients"),
    deals: can(user, "deals"),
    contacts: can(user, "contacts"),
    quotes: can(user, "quotes"),
    invoices: can(user, "invoices"),
    financeReports: can(user, "finance_reports"),
    settings: can(user, "settings"),
    audit: can(user, "audit"),
    automations: canSeeAutomations(user),
  };
}

async function Navigation() {
  const user = await requireStaff();
  const [unread, newLeads, pendingExpenses, leaveToDecide] = await Promise.all([
    countUnread(user.id),
    countNewLeads(user),
    countPendingExpenses(user),
    countLeaveToDecide(user),
  ]);
  return (
    <SideNav
      access={navAccess(user)}
      unread={unread}
      newLeads={newLeads}
      pendingExpenses={pendingExpenses}
      leaveToDecide={leaveToDecide}
    />
  );
}

async function MobileNavigation() {
  const user = await requireStaff();
  return <MobileNav access={navAccess(user)} />;
}

/** Right side of the top bar: running timer and the signed-in person. */
async function TopBarUser() {
  const user = await requireStaff();
  const timer = can(user, "projects") ? await getRunningTimer(user.id) : null;
  return (
    <>
      {timer ? (
        <TimerWidget
          startedAt={timer.startedAt.toISOString()}
          label={timer.taskTitle ? `${timer.projectKey}-${timer.taskNumber} ${timer.taskTitle}` : timer.projectKey}
          href={timer.taskId ? taskHref(timer.projectId, timer.taskId) : `/projects/${timer.projectId}`}
        />
      ) : null}
      <Link
        href="/account"
        className="flex items-center gap-2 rounded-lg px-1.5 py-1 font-semibold text-white hover:bg-white/10"
        title="Your account"
      >
        <Avatar id={user.id} name={user.name} size={24} />
        <span className="hidden sm:inline">{user.name}</span>
      </Link>
      <LogoutButton className="btn btn-sm border-white/25 bg-transparent text-white hover:bg-white/10" />
    </>
  );
}

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 flex h-12 items-center gap-3 bg-bar px-4 text-white print:hidden">
        <Form action="/search" className="relative w-full max-w-md">
          <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-white/60" aria-hidden />
          <input
            name="q"
            type="search"
            aria-label="Search tasks, projects, clients and deals"
            placeholder="Search tasks, projects, clients, deals"
            className="h-8 w-full rounded-lg border border-white/15 bg-white/10 pl-8 pr-3 text-white placeholder:text-white/55 focus:border-brand focus:outline-none"
          />
        </Form>
        <div className="ml-auto flex items-center gap-2">
          <Suspense fallback={<div className="skeleton h-7 w-28 opacity-20" />}>
            <TopBarUser />
          </Suspense>
        </div>
      </header>

      <Suspense fallback={null}>
        <MobileNavigation />
      </Suspense>

      <div className="flex flex-1">
        <aside className="sticky top-12 hidden h-[calc(100vh-3rem)] w-56 shrink-0 overflow-y-auto border-r border-line px-3 py-5 md:block print:!hidden">
          <Link href="/" className="mb-6 flex h-10 items-center px-2.5" aria-label="Home">
            <Suspense fallback={<Wordmark name={appName} />}>
              <Brand />
            </Suspense>
          </Link>
          <Suspense fallback={<div className="space-y-2 px-2.5">{[1, 2, 3, 4, 5].map((i) => <div key={i} className="skeleton h-7" />)}</div>}>
            <Navigation />
          </Suspense>
        </aside>
        <main className="min-w-0 flex-1 px-5 py-6 lg:px-8 print:p-0">{children}</main>
      </div>
    </div>
  );
}
