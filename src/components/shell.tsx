"use client";

import {
  Building2,
  CalendarCheck,
  ChartColumn,
  Clock,
  Contact,
  FolderKanban,
  House,
  Inbox,
  Kanban,
  ListTodo,
  ScrollText,
  Settings,
  SlidersHorizontal,
  Square,
  UserPlus,
  Users,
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

const ADMIN: NavItem[] = [
  { href: "/admin/team", label: "Team", icon: Users },
  { href: "/admin/sales", label: "Sales settings", icon: SlidersHorizontal },
  { href: "/admin/audit", label: "Audit log", icon: ScrollText },
  { href: "/admin/settings", label: "Settings", icon: Settings },
];

const PLANNED = ["Finance", "Employee"];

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
 * Sidebar navigation. `sales` and `admin` add those sections; `unread` badges
 * the inbox and `newLeads` badges the leads inbox.
 */
export function SideNav({
  admin,
  sales,
  unread,
  newLeads,
}: {
  admin: boolean;
  sales: boolean;
  unread: number;
  newLeads: number;
}) {
  const pathname = usePathname();
  const isActive = (item: NavItem) => isCurrent(item, pathname);

  return (
    <nav aria-label="Main" className="flex flex-col gap-6">
      <div className="flex flex-col gap-0.5">
        {MAIN.map((item) => (
          <NavLink
            key={item.href}
            item={item}
            active={isActive(item)}
            badge={item.href === "/inbox" ? unread : undefined}
          />
        ))}
      </div>
      {sales ? (
        <div>
          <p className="mb-1 px-2.5 text-[0.86rem] font-semibold text-muted">Sales</p>
          <div className="flex flex-col gap-0.5">
            {SALES.map((item) => (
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
      <div>
        <p className="mb-1 px-2.5 text-[0.86rem] font-semibold text-muted">Planned modules</p>
        <ul className="flex flex-col">
          {PLANNED.map((name) => (
            <li key={name} className="flex h-8 items-center px-2.5 text-faint">
              {name}
            </li>
          ))}
        </ul>
      </div>
    </nav>
  );
}

/** The same destinations as a horizontal strip, for narrow screens where the sidebar is hidden. */
export function MobileNav({ admin, sales }: { admin: boolean; sales: boolean }) {
  const pathname = usePathname();
  const items = [...MAIN, ...(sales ? SALES : []), ...(admin ? ADMIN : [])];
  return (
    <nav aria-label="Main" className="flex gap-1 overflow-x-auto border-b border-line px-3 py-2 md:hidden">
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
