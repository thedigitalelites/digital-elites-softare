"use client";

import { BarChart3, Building2, CalendarCheck, CalendarClock, ChartColumn, ClipboardCheck, Clock, Contact, FileText, FolderKanban, HardDrive, House, IdCard, Inbox, Kanban, Landmark, LayoutTemplate, ListTodo, Mail, Plug, ReceiptText, ScrollText, Settings, ShieldCheck, SlidersHorizontal, Square, TextCursorInput, TreePalm, Upload, UserCog, UserPlus, Users, Wallet, Webhook, Workflow, type LucideIcon } from "lucide-react";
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

/** What the signed-in person's role opens. Worked out on the server and passed in. */
export type NavAccess = {
  projects: boolean;
  clients: boolean;
  deals: boolean;
  contacts: boolean;
  quotes: boolean;
  invoices: boolean;
  financeReports: boolean;
  settings: boolean;
  audit: boolean;
  /** Settings viewers, and module leads, who may switch their module's ready-made automations. */
  automations: boolean;
};

const HOME: NavItem = { href: "/", label: "Home", icon: House, exact: true };
const MY_TASKS: NavItem = { href: "/my-tasks", label: "My tasks", icon: ListTodo };
const PROJECTS: NavItem = { href: "/projects", label: "Projects", icon: FolderKanban };
const CLIENTS: NavItem = { href: "/clients", label: "Clients", icon: Building2 };
const TIMESHEET: NavItem = { href: "/timesheet", label: "Timesheet", icon: Clock };
const WORKLOAD: NavItem = { href: "/workload", label: "Workload", icon: BarChart3 };
const QA_REPORT: NavItem = { href: "/qa", label: "QA", icon: ClipboardCheck };
const INBOX: NavItem = { href: "/inbox", label: "Inbox", icon: Inbox };
const EXPENSES: NavItem = { href: "/expenses", label: "Expenses", icon: Wallet };

const PIPELINE: NavItem = { href: "/sales", label: "Pipeline", icon: Kanban, exact: true, also: ["/sales/deals"] };
const LEADS: NavItem = { href: "/sales/leads", label: "Leads", icon: UserPlus };
const QUOTES: NavItem = { href: "/quotes", label: "Quotes", icon: FileText };
const CONTACTS: NavItem = { href: "/sales/contacts", label: "Contacts", icon: Contact };
const FOLLOW_UPS: NavItem = { href: "/sales/follow-ups", label: "Follow-ups", icon: CalendarCheck };
const SALES_REPORTS: NavItem = { href: "/sales/reports", label: "Reports", icon: ChartColumn };

/** For everyone on the team: the directory, their own leave and their own attendance. */
const PEOPLE: NavItem[] = [
  { href: "/people", label: "People", icon: IdCard },
  { href: "/leave", label: "Time off", icon: TreePalm },
  { href: "/attendance", label: "Attendance", icon: CalendarClock },
];

const INVOICES: NavItem = { href: "/finance", label: "Invoices", icon: ReceiptText, exact: true, also: ["/finance/invoices"] };
const FINANCE_REPORTS: NavItem = { href: "/finance/reports", label: "Reports", icon: ChartColumn };

const SETTINGS_PAGES: NavItem[] = [
  { href: "/admin/team", label: "Team", icon: Users },
  { href: "/admin/roles", label: "Roles", icon: ShieldCheck },
  { href: "/admin/sales", label: "Sales settings", icon: SlidersHorizontal },
  { href: "/admin/finance", label: "Finance settings", icon: Landmark },
  { href: "/admin/people", label: "People settings", icon: UserCog },
  { href: "/admin/email", label: "Email", icon: Mail },
  { href: "/admin/system", label: "Files and backups", icon: HardDrive },
  { href: "/admin/import", label: "Import", icon: Upload },
];
const AUTOMATIONS: NavItem = { href: "/admin/automations", label: "Automations", icon: Workflow };
/** Settings for the things automations are built from and connect to. */
const AUTOMATION_PAGES: NavItem[] = [
  { href: "/admin/templates", label: "Templates", icon: LayoutTemplate },
  { href: "/admin/custom-fields", label: "Custom fields", icon: TextCursorInput },
  { href: "/admin/api", label: "API and webhooks", icon: Webhook },
  { href: "/admin/integrations", label: "Integrations", icon: Plug },
];
const AUDIT: NavItem = { href: "/admin/audit", label: "Audit log", icon: ScrollText };
const SETTINGS: NavItem = { href: "/admin/settings", label: "Settings", icon: Settings };

const only = (items: (NavItem | false)[]): NavItem[] => items.filter((item): item is NavItem => item !== false);

/**
 * The sections a person sees, from what their role opens. Quotes sit with
 * Sales for people who sell, and with Finance for people who only bill.
 * Expenses, the inbox and the People pages are for everyone on the team.
 */
function sections(a: NavAccess) {
  const sells = a.deals || a.contacts;
  return {
    main: only([HOME, a.projects && MY_TASKS, a.projects && PROJECTS, a.projects && WORKLOAD, a.projects && QA_REPORT, a.clients && CLIENTS, a.projects && TIMESHEET, INBOX, EXPENSES]),
    people: PEOPLE,
    sales: only([a.deals && PIPELINE, a.contacts && LEADS, sells && a.quotes && QUOTES, a.contacts && CONTACTS, sells && FOLLOW_UPS, a.deals && SALES_REPORTS]),
    finance: only([a.invoices && INVOICES, !sells && a.quotes && QUOTES, a.financeReports && FINANCE_REPORTS]),
    automation: only([a.automations && AUTOMATIONS, ...(a.settings ? AUTOMATION_PAGES : [])]),
    admin: only([...(a.settings ? SETTINGS_PAGES : []), a.audit && AUDIT, a.settings && SETTINGS]),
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
 * Sidebar navigation, built from what the person's role opens. The badges count
 * unread inbox items, new leads, expenses waiting for a decision, and leave
 * requests the reader can approve.
 */
export function SideNav({
  access,
  unread,
  newLeads,
  pendingExpenses,
  leaveToDecide,
}: {
  access: NavAccess;
  unread: number;
  newLeads: number;
  pendingExpenses: number;
  leaveToDecide: number;
}) {
  const pathname = usePathname();
  const isActive = (item: NavItem) => isCurrent(item, pathname);
  const nav = sections(access);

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
      {nav.sales.length > 0 ? (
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
      {nav.finance.length > 0 ? (
        <div>
          <p className="mb-1 px-2.5 text-[0.86rem] font-semibold text-muted">Finance</p>
          <div className="flex flex-col gap-0.5">
            {nav.finance.map((item) => (
              <NavLink key={item.href} item={item} active={isActive(item)} />
            ))}
          </div>
        </div>
      ) : null}
      {nav.automation.length > 0 ? (
        <div>
          <p className="mb-1 px-2.5 text-[0.86rem] font-semibold text-muted">Automation</p>
          <div className="flex flex-col gap-0.5">
            {nav.automation.map((item) => (
              <NavLink key={item.href} item={item} active={isActive(item)} />
            ))}
          </div>
        </div>
      ) : null}
      {nav.admin.length > 0 ? (
        <div>
          <p className="mb-1 px-2.5 text-[0.86rem] font-semibold text-muted">Admin</p>
          <div className="flex flex-col gap-0.5">
            {nav.admin.map((item) => (
              <NavLink key={item.href} item={item} active={isActive(item)} />
            ))}
          </div>
        </div>
      ) : null}
    </nav>
  );
}

/** The same destinations as a horizontal strip, for narrow screens where the sidebar is hidden. */
export function MobileNav({ access }: { access: NavAccess }) {
  const pathname = usePathname();
  const nav = sections(access);
  const items = [...nav.main, ...nav.people, ...nav.sales, ...nav.finance, ...nav.automation, ...nav.admin];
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
