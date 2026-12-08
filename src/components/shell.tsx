"use client";

import {
  Building2,
  CalendarCheck,
  CalendarClock,
  ChartColumn,
  Clock,
  Contact,
  FileText,
  FolderKanban,
  House,
  IdCard,
  Inbox,
  Kanban,
  Landmark,
  ListTodo,
  ReceiptText,
  ScrollText,
  Settings,
  SlidersHorizontal,
  Square,
  TreePalm,
  UserCog,
  UserPlus,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { stopTimerAction } from "@/actions/time";
import { useServerAction } from "./forms";

type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  exact?: boolean;
  /** Extra path prefixes that keep this item marked as current. */
  also?: string[];
};

const MAIN: NavItem[] = [
  { href: "/", label: "Home", icon: House, exact: true },
  { href: "/my-tasks", label: "My tasks", icon: ListTodo },
  { href: "/projects", label: "Projects", icon: FolderKanban },
  { href: "/clients", label: "Clients", icon: Building2 },
  { href: "/timesheet", label: "Timesheet", icon: Clock },
  { href: "/inbox", label: "Inbox", icon: Inbox },
];

const SALES: NavItem[] = [
  { href: "/sales", label: "Pipeline", icon: Kanban, exact: true, also: ["/sales/deals"] },
  { href: "/sales/leads", label: "Leads", icon: UserPlus },
  { href: "/sales/contacts", label: "Contacts", icon: Contact },
  { href: "/sales/follow-ups", label: "Follow-ups", icon: CalendarCheck },
  { href: "/sales/reports", label: "Reports", icon: ChartColumn },
];

const QUOTES: NavItem = { href: "/quotes", label: "Quotes", icon: FileText };
const EXPENSES: NavItem = { href: "/expenses", label: "Expenses", icon: Wallet };

/** For everyone on the team: the directory, their own leave and their own attendance. */
const PEOPLE: NavItem[] = [
  { href: "/people", label: "People", icon: IdCard },
  { href: "/leave", label: "Time off", icon: TreePalm },
  { href: "/attendance", label: "Attendance", icon: CalendarClock },
];

const FINANCE: NavItem[] = [
  { href: "/finance", label: "Invoices", icon: ReceiptText, exact: true, also: ["/finance/invoices"] },
  { href: "/finance/reports", label: "Reports", icon: ChartColumn },
];

const ADMIN: NavItem[] = [
  { href: "/admin/team", label: "Team", icon: Users },
  { href: "/admin/sales", label: "Sales settings", icon: SlidersHorizontal },
  { href: "/admin/finance", label: "Finance settings", icon: Landmark },
  { href: "/admin/people", label: "People settings", icon: UserCog },
  { href: "/admin/audit", label: "Audit log", icon: ScrollText },
  { href: "/admin/settings", label: "Settings", icon: Settings },
];


/**
 * The sections a person sees. Quotes sit with Sales for people who sell, and
 * with Finance for people who only bill. Expenses are for everyone on the team.
 */
function sections(access: { sales: boolean; finance: boolean; admin: boolean }) {
  return {
    main: [...MAIN, EXPENSES],
    people: PEOPLE,
    sales: access.sales ? [...SALES.slice(0, 2), QUOTES, ...SALES.slice(2)] : [],
    finance: access.finance ? [FINANCE[0], ...(access.sales ? [] : [QUOTES]), ...FINANCE.slice(1)] : [],
    admin: access.admin ? ADMIN : [],
  };
}

function isCurrent(item: NavItem, pathname: string): boolean {
  if (item.also?.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) return true;
  if (item.exact) return pathname === item.href;
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

function NavLink({ item, active, badge }: { item: NavItem; active: boolean; badge?: number }) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={`relative flex h-9 items-center gap-2.5 rounded-lg px-2.5 font-semibold transition-colors ${
        active ? "bg-brand-soft text-ink" : "text-body hover:bg-canvas"
      }`}
    >
      {active ? <span aria-hidden className="absolute -left-3 h-5 w-[3px] rounded-full bg-brand" /> : null}
      <Icon size={17} strokeWidth={2} aria-hidden />
      <span className="flex-1 truncate">{item.label}</span>
      {badge ? (
        <span className="tabular rounded-full bg-brand px-1.5 text-[0.8rem] font-bold leading-5 text-brand-fg">
          {badge > 99 ? "99+" : badge}
          <span className="sr-only"> new</span>
        </span>
      ) : null}
    </Link>
  );
}

/**
 * Sidebar navigation. `sales`, `finance` and `admin` add those sections. The
 * badges count unread inbox items, new leads, expenses waiting for a decision,
 * and leave requests the reader can approve.
 */
export function SideNav({
  admin,
  sales,
  finance,
  unread,
  newLeads,
  pendingExpenses,
  leaveToDecide,
}: {
  admin: boolean;
  sales: boolean;
  finance: boolean;
  unread: number;
  newLeads: number;
  pendingExpenses: number;
  leaveToDecide: number;
}) {
  const pathname = usePathname();
  const isActive = (item: NavItem) => isCurrent(item, pathname);
  const nav = sections({ sales, finance, admin });

  return (
    <nav aria-label="Main" className="flex flex-col gap-6">
      <div className="flex flex-col gap-0.5">
        {nav.main.map((item) => (
          <NavLink
            key={item.href}
            item={item}
            active={isActive(item)}
            badge={item.href === "/inbox" ? unread : item.href === "/expenses" ? pendingExpenses : undefined}
          />
        ))}
      </div>
      <div>
        <p className="mb-1 px-2.5 text-[0.86rem] font-semibold text-muted">People</p>
        <div className="flex flex-col gap-0.5">
          {nav.people.map((item) => (
            <NavLink key={item.href} item={item} active={isActive(item)} badge={item.href === "/leave" ? leaveToDecide : undefined} />
          ))}
        </div>
      </div>
      {sales ? (
        <div>
          <p className="mb-1 px-2.5 text-[0.86rem] font-semibold text-muted">Sales</p>
          <div className="flex flex-col gap-0.5">
            {nav.sales.map((item) => (
              <NavLink
                key={item.href}
                item={item}
                active={isActive(item)}
                badge={item.href === "/sales/leads" ? newLeads : undefined}
              />
            ))}
          </div>
        </div>
      ) : null}
      {finance ? (
        <div>
          <p className="mb-1 px-2.5 text-[0.86rem] font-semibold text-muted">Finance</p>
          <div className="flex flex-col gap-0.5">
            {nav.finance.map((item) => (
              <NavLink key={item.href} item={item} active={isActive(item)} />
            ))}
          </div>
        </div>
      ) : null}
      {admin ? (
        <div>
          <p className="mb-1 px-2.5 text-[0.86rem] font-semibold text-muted">Admin</p>
          <div className="flex flex-col gap-0.5">
            {ADMIN.map((item) => (
              <NavLink key={item.href} item={item} active={isActive(item)} />
            ))}
          </div>
        </div>
      ) : null}
    </nav>
  );
}

/** The same destinations as a horizontal strip, for narrow screens where the sidebar is hidden. */
export function MobileNav({ admin, sales, finance }: { admin: boolean; sales: boolean; finance: boolean }) {
  const pathname = usePathname();
  const nav = sections({ sales, finance, admin });
  const items = [...nav.main, ...nav.people, ...nav.sales, ...nav.finance, ...nav.admin];
  return (
    <nav aria-label="Main" className="flex gap-1 overflow-x-auto border-b border-line px-3 py-2 md:hidden print:hidden">
      {items.map((item) => {
        const active = isCurrent(item, pathname);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`whitespace-nowrap rounded-lg px-3 py-1.5 font-semibold ${
              active ? "bg-brand-soft text-ink" : "text-body"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

function clock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

/** The running timer in the top bar: what it is on, how long, and a stop button. */
export function TimerWidget({
  startedAt,
  label,
  href,
}: {
  startedAt: string;
  label: string;
  href: string;
}) {
  // Elapsed time depends on the viewer's clock, so it is only shown after mount.
  const [now, setNow] = useState<number | null>(null);
  const { pending, run } = useServerAction();

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const interval = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(interval);
    };
  }, []);

  const elapsed = now === null ? null : (now - new Date(startedAt).getTime()) / 1000;

  return (
    <div className="flex h-8 items-center gap-2 rounded-lg bg-brand pl-3 pr-1 text-brand-fg">
      <Link href={href} className="flex min-w-0 items-center gap-2 font-bold" title="Open the task this timer is on">
        <span className="tabular" aria-live="off">
          {elapsed === null ? "0:00:00" : clock(elapsed)}
        </span>
        <span className="hidden max-w-[16rem] truncate font-semibold sm:inline">{label}</span>
      </Link>
      <button
        type="button"
        onClick={() => run(() => stopTimerAction())}
        disabled={pending}
        className="flex size-6 items-center justify-center rounded-md bg-ink/10 hover:bg-ink/20"
        aria-label="Stop timer"
        title="Stop timer"
      >
        <Square size={11} fill="currentColor" aria-hidden />
      </button>
    </div>
  );
}
