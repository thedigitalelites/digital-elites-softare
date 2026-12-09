/**
 * Project templates: turning a template, a start date and a team into dated
 * tasks, and the service templates the suite installs. No database here.
 */
import type { Priority, Recurrence, TemplateData, TemplateItem } from "@/db/schema";
import { addDays } from "./format";

export type PlannedTask = {
  title: string;
  description: string;
  list: string | null;
  startDate: string | null;
  dueDate: string | null;
  priority: Priority;
  /** The role the task is for, and the person filling it on this project (if anyone). */
  role: string | null;
  assigneeId: string | null;
  type: string | null;
  estimateMinutes: number | null;
  checklist: string[];
  subtasks: string[];
  recurrence: Recurrence | null;
  isMilestone: boolean;
  clientVisible: boolean;
};

const PRIORITIES: Priority[] = ["urgent", "high", "normal", "low"];
const day = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(3650, Math.round(value))) : null);

/** Role names of a template, tidied: no blanks, no repeats, at most twelve. */
export function templateRoles(data: TemplateData): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const role of data.roles ?? []) {
    const name = String(role).trim().slice(0, 60);
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      out.push(name);
    }
  }
  return out.slice(0, 12);
}

/**
 * The tasks a template makes for a project starting on `start`. "Day 3 after
 * start" is three calendar days on; day 0 is the start date itself. `team`
 * maps a role name to the person who fills it.
 */
export function planFromTemplate(data: TemplateData, start: string, team: Record<string, string | undefined> = {}): { lists: string[]; tasks: PlannedTask[] } {
  const lists = [...new Set((data.lists ?? []).map((l) => String(l).trim()).filter(Boolean))];
  const byRole = new Map(Object.entries(team).map(([role, id]) => [role.trim().toLowerCase(), id]));
  const tasks = (data.items ?? []).map((item: TemplateItem): PlannedTask => {
    const due = day(item.dueInDays);
    const begin = day(item.startInDays);
    const role = item.role?.trim() || null;
    const list = item.list?.trim() || null;
    return {
      title: item.title,
      description: item.description ?? "",
      list: list && lists.some((l) => l.toLowerCase() === list.toLowerCase()) ? lists.find((l) => l.toLowerCase() === list.toLowerCase())! : null,
      startDate: begin !== null && (due === null || begin <= due) ? addDays(start, begin) : null,
      dueDate: due !== null ? addDays(start, due) : null,
      priority: PRIORITIES.includes(item.priority as Priority) ? (item.priority as Priority) : "normal",
      role,
      assigneeId: (role && byRole.get(role.toLowerCase())) || null,
      type: item.type?.trim() || null,
      estimateMinutes: typeof item.estimateMinutes === "number" && item.estimateMinutes > 0 ? Math.round(item.estimateMinutes) : null,
      checklist: (item.checklist ?? []).map((c) => String(c).trim()).filter(Boolean),
      subtasks: (item.subtasks ?? []).map((c) => String(c).trim()).filter(Boolean),
      recurrence: item.recurrence ?? null,
      isMilestone: item.milestone === true,
      clientVisible: item.clientVisible === true,
    };
  });
  return { lists, tasks };
}

/** The last due date in a plan: a sensible due date for the project itself. */
export function planEnd(tasks: PlannedTask[]): string | null {
  return tasks.reduce<string | null>((latest, t) => (t.dueDate && (!latest || t.dueDate > latest) ? t.dueDate : latest), null);
}

// Service templates ----------------------------------------------------------

type Seed = { key: string; kind: "project" | "checklist"; name: string; description: string; data: TemplateData };

// No day is named, so each task comes round on the day of its own date: the 3rd again if it was due on the 3rd.
const MONTHLY: Recurrence = { every: "month", interval: 1, mode: "schedule" };
const WEEKLY: Recurrence = { every: "week", interval: 1, mode: "schedule" };
const h = (hours: number) => Math.round(hours * 60);

/** QA checklists a reviewer works through. Linked to a task type when installed. */
export const QA_CHECKLISTS: (Seed & { forType: string })[] = [
  {
    key: "qa_website_launch",
    kind: "checklist",
    forType: "QA",
    name: "Website launch checklist",
    description: "What to check before a site goes live.",
    data: {
      items: [
        { title: "Every page loads on phone, tablet and desktop" },
        { title: "Forms send and the thank-you message shows" },
        { title: "Page titles and descriptions are set on every page" },
        { title: "Analytics and Search Console are connected" },
        { title: "No broken links or placeholder text" },
        { title: "Redirects from the old addresses work" },
        { title: "Favicon, social share image and 404 page are in place" },
        { title: "Page speed is acceptable on mobile" },
      ],
    },
  },
  {
    key: "qa_seo_monthly",
    kind: "checklist",
    forType: "SEO",
    name: "SEO monthly checklist",
    description: "What to check before monthly SEO work is signed off.",
    data: {
      items: [
        { title: "Changes match the month's plan" },
        { title: "Titles, headings and internal links follow the keyword map" },
        { title: "No pages were de-indexed or blocked by mistake" },
        { title: "Rankings and traffic figures are from the right date range" },
        { title: "The report reads clearly for the client" },
      ],
    },
  },
  {
    key: "qa_content",
    kind: "checklist",
    forType: "Content",
    name: "Content checklist",
    description: "What to check before a piece of content is approved.",
    data: {
      items: [
        { title: "Matches the brief and the target keyword" },
        { title: "Spelling, grammar and facts are checked" },
        { title: "Brand voice and formatting are right" },
        { title: "Links work and images have alt text" },
        { title: "Original: no copied passages" },
      ],
    },
  },
];

export const SERVICE_TEMPLATES: Seed[] = [
  {
    key: "svc_website_build",
    kind: "project",
    name: "Website build",
    description: "A new website on Wix, Webflow or WordPress, from discovery to launch.",
    data: {
      lists: ["Discovery", "Design", "Build", "Launch"],
      roles: ["Project lead", "Designer", "Developer", "Content writer"],
      qaRequired: true,
      automations: ["task_overdue", "task_qa"],
      items: [
        { title: "Kickoff call and goals", list: "Discovery", dueInDays: 2, role: "Project lead", estimateMinutes: h(1), clientVisible: true },
        { title: "Collect brand assets, logins and content", list: "Discovery", dueInDays: 5, role: "Project lead", checklist: ["Logo files", "Brand colours and fonts", "Domain and hosting logins", "Existing copy and photos"] },
        { title: "Sitemap and page list", list: "Discovery", startInDays: 3, dueInDays: 7, role: "Designer", estimateMinutes: h(3), clientVisible: true },
        { title: "Homepage design", list: "Design", startInDays: 7, dueInDays: 14, role: "Designer", type: "Design", estimateMinutes: h(10), clientVisible: true },
        { title: "Inner page designs", list: "Design", startInDays: 14, dueInDays: 21, role: "Designer", type: "Design", estimateMinutes: h(12), clientVisible: true },
        { title: "Design approved by client", list: "Design", dueInDays: 23, role: "Project lead", milestone: true, clientVisible: true },
        { title: "Write page copy", list: "Build", startInDays: 14, dueInDays: 24, role: "Content writer", type: "Content", estimateMinutes: h(8) },
        { title: "Build pages on the chosen platform", list: "Build", startInDays: 23, dueInDays: 35, role: "Developer", estimateMinutes: h(24), subtasks: ["Global styles and navigation", "Homepage", "Inner pages", "Forms and integrations"] },
        { title: "On-page SEO basics", list: "Build", startInDays: 33, dueInDays: 37, role: "Developer", type: "SEO", estimateMinutes: h(4) },
        { title: "Pre-launch QA", list: "Launch", startInDays: 37, dueInDays: 39, role: "Project lead", type: "QA", estimateMinutes: h(3) },
        { title: "Client review and sign-off", list: "Launch", dueInDays: 41, role: "Project lead", clientVisible: true },
        { title: "Go live", list: "Launch", dueInDays: 42, role: "Developer", milestone: true, clientVisible: true, checklist: ["Connect the domain", "Check SSL", "Submit the sitemap", "Test every form on the live site"] },
        { title: "Handover and training", list: "Launch", dueInDays: 45, role: "Project lead", estimateMinutes: h(1), clientVisible: true },
      ],
    },
  },
  {
    key: "svc_monthly_seo",
    kind: "project",
    name: "Monthly SEO retainer",
    description: "The month's SEO work, repeating every month from the start date.",
    data: {
      lists: ["Plan", "On-page", "Content", "Links and local", "Reporting"],
      roles: ["SEO specialist", "Content writer", "Project lead"],
      qaRequired: true,
      automations: ["task_overdue", "task_qa"],
      items: [
        { title: "Plan the month's priorities", list: "Plan", dueInDays: 2, role: "SEO specialist", type: "SEO", estimateMinutes: h(2), recurrence: MONTHLY },
        { title: "Technical health check", list: "On-page", startInDays: 2, dueInDays: 6, role: "SEO specialist", type: "SEO", estimateMinutes: h(3), recurrence: MONTHLY, checklist: ["Crawl errors", "Index coverage", "Core Web Vitals", "Broken links"] },
        { title: "On-page improvements for target pages", list: "On-page", startInDays: 5, dueInDays: 12, role: "SEO specialist", type: "SEO", estimateMinutes: h(6), recurrence: MONTHLY },
        { title: "Write and publish this month's content", list: "Content", startInDays: 5, dueInDays: 18, role: "Content writer", type: "Content", estimateMinutes: h(8), recurrence: MONTHLY, clientVisible: true },
        { title: "Link building and citations", list: "Links and local", startInDays: 10, dueInDays: 22, role: "SEO specialist", type: "SEO", estimateMinutes: h(5), recurrence: MONTHLY },
        { title: "Google Business Profile update", list: "Links and local", dueInDays: 14, role: "SEO specialist", type: "SEO", estimateMinutes: h(1), recurrence: MONTHLY },
        { title: "Rank and traffic review", list: "Reporting", dueInDays: 26, role: "SEO specialist", type: "SEO", estimateMinutes: h(2), recurrence: MONTHLY },
        { title: "Monthly report to the client", list: "Reporting", startInDays: 27, dueInDays: 29, role: "Project lead", estimateMinutes: h(2), recurrence: MONTHLY, clientVisible: true },
      ],
    },
  },
  {
    key: "svc_technical_seo_audit",
    kind: "project",
    name: "Technical SEO audit",
    description: "A one-off audit with a prioritised list of fixes.",
    data: {
      lists: ["Crawl", "Findings", "Delivery"],
      roles: ["SEO specialist", "Project lead"],
      qaRequired: true,
      items: [
        { title: "Get access: Search Console, Analytics, CMS", list: "Crawl", dueInDays: 2, role: "Project lead", checklist: ["Search Console", "Analytics", "CMS login"] },
        { title: "Full site crawl", list: "Crawl", startInDays: 2, dueInDays: 4, role: "SEO specialist", type: "SEO", estimateMinutes: h(3) },
        { title: "Indexing and crawl budget review", list: "Findings", startInDays: 4, dueInDays: 6, role: "SEO specialist", type: "SEO", estimateMinutes: h(3) },
        { title: "Speed and Core Web Vitals review", list: "Findings", startInDays: 4, dueInDays: 7, role: "SEO specialist", type: "SEO", estimateMinutes: h(3) },
        { title: "Structured data, canonicals and redirects", list: "Findings", startInDays: 6, dueInDays: 8, role: "SEO specialist", type: "SEO", estimateMinutes: h(3) },
        { title: "Write the audit with priorities", list: "Delivery", startInDays: 8, dueInDays: 11, role: "SEO specialist", type: "Content", estimateMinutes: h(5) },
        { title: "Present the audit to the client", list: "Delivery", dueInDays: 14, role: "Project lead", milestone: true, clientVisible: true },
      ],
    },
  },
  {
    key: "svc_google_ads_monthly",
    kind: "project",
    name: "Google Ads monthly",
    description: "Managing a Google Ads account month by month.",
    data: {
      lists: ["Optimise", "Reporting"],
      roles: ["Ads specialist", "Project lead"],
      items: [
        { title: "Search terms review and negatives", list: "Optimise", dueInDays: 4, role: "Ads specialist", estimateMinutes: h(1), recurrence: WEEKLY },
        { title: "Budget and bid check", list: "Optimise", dueInDays: 7, role: "Ads specialist", estimateMinutes: h(1), recurrence: WEEKLY },
        { title: "New ad copy test", list: "Optimise", startInDays: 7, dueInDays: 14, role: "Ads specialist", type: "Content", estimateMinutes: h(2), recurrence: MONTHLY },
        { title: "Conversion tracking check", list: "Optimise", dueInDays: 20, role: "Ads specialist", estimateMinutes: h(1), recurrence: MONTHLY },
        { title: "Monthly performance report", list: "Reporting", startInDays: 27, dueInDays: 29, role: "Project lead", estimateMinutes: h(2), recurrence: MONTHLY, clientVisible: true },
      ],
    },
  },
  {
    key: "svc_social_media_monthly",
    kind: "project",
    name: "Social media monthly",
    description: "A month of social content: plan, create, approve, schedule, report.",
    data: {
      lists: ["Plan", "Create", "Publish", "Reporting"],
      roles: ["Social media manager", "Designer", "Project lead"],
      qaRequired: true,
      items: [
        { title: "Content calendar for the month", list: "Plan", dueInDays: 3, role: "Social media manager", type: "Content", estimateMinutes: h(3), recurrence: MONTHLY, clientVisible: true },
        { title: "Design the month's graphics", list: "Create", startInDays: 3, dueInDays: 9, role: "Designer", type: "Design", estimateMinutes: h(8), recurrence: MONTHLY },
        { title: "Write captions and hashtags", list: "Create", startInDays: 3, dueInDays: 9, role: "Social media manager", type: "Content", estimateMinutes: h(4), recurrence: MONTHLY },
        { title: "Client approval of the month's posts", list: "Publish", dueInDays: 11, role: "Project lead", recurrence: MONTHLY, clientVisible: true },
        { title: "Schedule the approved posts", list: "Publish", dueInDays: 13, role: "Social media manager", estimateMinutes: h(2), recurrence: MONTHLY },
        { title: "Reply to comments and messages", list: "Publish", dueInDays: 7, role: "Social media manager", estimateMinutes: h(1), recurrence: WEEKLY },
        { title: "Monthly social report", list: "Reporting", dueInDays: 29, role: "Project lead", estimateMinutes: h(2), recurrence: MONTHLY, clientVisible: true },
      ],
    },
  },
  {
    key: "svc_client_onboarding",
    kind: "project",
    name: "Client onboarding",
    description: "Everything to do in a new client's first two weeks.",
    data: {
      lists: ["Welcome", "Access", "Baseline"],
      roles: ["Account manager", "SEO specialist"],
      items: [
        { title: "Send the welcome email and portal invitation", list: "Welcome", dueInDays: 1, role: "Account manager" },
        { title: "Book the kickoff call", list: "Welcome", dueInDays: 2, role: "Account manager", clientVisible: true },
        { title: "Kickoff call: goals, KPIs and contacts", list: "Welcome", dueInDays: 5, role: "Account manager", milestone: true, clientVisible: true },
        { title: "Collect brand assets and billing contact", list: "Access", dueInDays: 5, role: "Account manager", checklist: ["Logo and brand guide", "Billing contact", "Preferred channel and meeting time"] },
        { title: "Verify access to the client's tools", list: "Access", dueInDays: 7, role: "SEO specialist", checklist: ["GA4", "Search Console", "Google Business Profile", "CMS", "Google Ads"] },
        { title: "Capture the baseline report", list: "Baseline", startInDays: 7, dueInDays: 10, role: "SEO specialist", type: "SEO", estimateMinutes: h(3) },
        { title: "Set up tracking", list: "Baseline", startInDays: 7, dueInDays: 11, role: "SEO specialist", estimateMinutes: h(2) },
        { title: "First-month plan approved by the client", list: "Baseline", dueInDays: 14, role: "Account manager", milestone: true, clientVisible: true },
      ],
    },
  },
  {
    key: "svc_client_offboarding",
    kind: "project",
    name: "Client offboarding",
    description: "Closing a client account cleanly.",
    data: {
      lists: ["Handover", "Close"],
      roles: ["Account manager"],
      items: [
        { title: "Final deliverables and handover document", list: "Handover", dueInDays: 5, role: "Account manager", clientVisible: true },
        { title: "Return or transfer access, and remove ours", list: "Handover", dueInDays: 7, role: "Account manager", checklist: ["GA4", "Search Console", "Google Business Profile", "CMS", "Hosting", "Ads accounts"] },
        { title: "Export the client's files and reports", list: "Handover", dueInDays: 7, role: "Account manager" },
        { title: "Final invoice and settlement", list: "Close", dueInDays: 10, role: "Account manager" },
        { title: "Exit survey", list: "Close", dueInDays: 12, role: "Account manager" },
        { title: "Ask for a testimonial or case study", list: "Close", dueInDays: 14, role: "Account manager" },
        { title: "Archive the project and mark the client as past", list: "Close", dueInDays: 15, role: "Account manager", milestone: true },
      ],
    },
  },
  {
    key: "svc_employee_onboarding",
    kind: "project",
    name: "Employee onboarding",
    description: "A new team member's first weeks: documents, accounts, first tasks.",
    data: {
      lists: ["Documents", "Accounts", "First week", "Probation"],
      roles: ["HR", "Manager"],
      items: [
        { title: "Signed offer letter, contract and NDA", list: "Documents", dueInDays: 0, role: "HR", checklist: ["Offer letter", "Contract", "NDA", "ID copy", "Emergency contact"] },
        { title: "Create accounts and tool access", list: "Accounts", dueInDays: 1, role: "HR", checklist: ["Work email", "Suite login and role", "Claude seat", "Canva", "Password manager"] },
        { title: "Welcome message and buddy", list: "First week", dueInDays: 1, role: "Manager" },
        { title: "SOP reading list", list: "First week", dueInDays: 5, role: "Manager" },
        { title: "First tasks assigned", list: "First week", dueInDays: 3, role: "Manager" },
        { title: "30-day review", list: "Probation", dueInDays: 30, role: "Manager", milestone: true },
        { title: "60-day review", list: "Probation", dueInDays: 60, role: "Manager", milestone: true },
        { title: "90-day review", list: "Probation", dueInDays: 90, role: "Manager", milestone: true },
      ],
    },
  },
  {
    key: "svc_employee_offboarding",
    kind: "project",
    name: "Employee offboarding",
    description: "A team member's last weeks: handover, access, settlement.",
    data: {
      lists: ["Handover", "Access", "Close"],
      roles: ["HR", "Manager"],
      items: [
        { title: "Record the last working day", list: "Handover", dueInDays: 0, role: "HR" },
        { title: "Handover document and task reassignment", list: "Handover", dueInDays: 7, role: "Manager" },
        { title: "Remove access to every tool", list: "Access", dueInDays: 14, role: "HR", checklist: ["Work email", "Suite login", "Claude seat", "Canva", "Shared passwords rotated"] },
        { title: "Equipment returned", list: "Access", dueInDays: 14, role: "HR" },
        { title: "Final settlement", list: "Close", dueInDays: 16, role: "HR" },
        { title: "Experience letter", list: "Close", dueInDays: 16, role: "HR" },
        { title: "Exit interview", list: "Close", dueInDays: 13, role: "Manager" },
      ],
    },
  },
];
