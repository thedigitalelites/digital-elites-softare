/**
 * Read side of the Sales module. Every function takes the signed-in user and
 * refuses unless they have Sales access, so a page cannot leak deal values by
 * forgetting its guard.
 */
import "server-only";
import { and, asc, desc, eq, gte, ilike, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db/client";
import {
  activities,
  clients,
  contacts,
  customFields,
  deals,
  leads,
  pipelineStages,
  projects,
  users,
  type CustomFieldEntity,
  type DealStatus,
  type LeadStatus,
} from "@/db/schema";
import { assertCan, can, canUseSales, seesMoney } from "./access";
import { roleIdsWhere } from "./role-data";
import type { SessionUser } from "./auth";
import { addDays, escapeLike } from "./format";
import { weighted } from "./money";
import { bucketForecast, forecastMonths, winRate, type CustomFieldDef } from "./sales";

const count = sql<number>`count(*)::int`;

/** For the lists shared by the pipeline, the contact pages and the Sales settings: stages, fields and pickers. */
function assertSales(user: SessionUser): void {
  if (!canUseSales(user) && !can(user, "settings")) throw new Error("Sales access is required.");
}

// Settings -------------------------------------------------------------------

export type StageRow = typeof pipelineStages.$inferSelect;

export async function listStages(user: SessionUser): Promise<StageRow[]> {
  assertSales(user);
  return db.select().from(pipelineStages).orderBy(asc(pipelineStages.position), asc(pipelineStages.name));
}

/** Stages with the number of deals in each, for the settings page. */
export async function listStagesWithCounts(user: SessionUser) {
  assertSales(user);
  const stages = await listStages(user);
  const counts = await db.select({ stageId: deals.stageId, n: count }).from(deals).groupBy(deals.stageId);
  const byStage = new Map(counts.map((c) => [c.stageId, c.n]));
  return stages.map((s) => ({ ...s, dealCount: byStage.get(s.id) ?? 0 }));
}

export type CustomFieldRow = CustomFieldDef & { entity: CustomFieldEntity; archivedAt: Date | null };

/**
 * Custom fields of Sales records. For forms, lists and exports (no
 * `includeArchived`), money fields are left out for anyone who may not see
 * deal values, and file fields are left out because they are set on the
 * record's own page. Settings ask for everything.
 */
export async function listCustomFields(
  user: SessionUser,
  opts: { entity?: CustomFieldEntity; includeArchived?: boolean } = {},
): Promise<CustomFieldRow[]> {
  assertSales(user);
  const rows = await db
    .select({
      id: customFields.id,
      entity: customFields.entity,
      label: customFields.label,
      type: customFields.type,
      options: customFields.options,
      archivedAt: customFields.archivedAt,
    })
    .from(customFields)
    .where(
      and(
        opts.entity ? eq(customFields.entity, opts.entity) : undefined,
        opts.includeArchived ? undefined : isNull(customFields.archivedAt),
      ),
    )
    .orderBy(asc(customFields.entity), asc(customFields.position), asc(customFields.createdAt));
  if (opts.includeArchived) return rows;
  const money = seesMoney(user, "deals");
  return rows.filter((row) => row.type !== "file" && (money || row.type !== "money"));
}

// Pickers --------------------------------------------------------------------

/** Clients and prospects that are not archived, for the company picker. */
export async function listCompanyOptions(user: SessionUser) {
  assertSales(user);
  return db
    .select({ id: clients.id, name: clients.name, lifecycle: clients.lifecycle })
    .from(clients)
    .where(isNull(clients.archivedAt))
    .orderBy(asc(clients.name));
}

export async function listContactOptions(user: SessionUser) {
  assertSales(user);
  return db
    .select({ id: contacts.id, name: contacts.name, clientId: contacts.clientId })
    .from(contacts)
    .where(isNull(contacts.archivedAt))
    .orderBy(asc(contacts.name));
}

/** Team members who can use Sales, for owner pickers. */
export async function listSalesPeople(user: SessionUser) {
  assertSales(user);
  const roleIds = await roleIdsWhere(canUseSales);
  if (roleIds.length === 0) return [];
  return db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(eq(users.isActive, true), inArray(users.roleId, roleIds)))
    .orderBy(asc(users.name));
}

// Deals ----------------------------------------------------------------------

export type DealFilters = {
  status?: DealStatus | "all";
  ownerId?: string;
  clientId?: string;
  contactId?: string;
  q?: string;
};

export type DealRow = Awaited<ReturnType<typeof listDeals>>[number];

/**
 * Deals for people whose role opens the pipeline. The value of each deal is
 * returned only to roles that may see money there; for everyone else it is null.
 */
export async function listDeals(user: SessionUser, filters: DealFilters = {}) {
  assertCan(user, "deals");
  const money = seesMoney(user, "deals");
  const rows = await queryDeals(filters);
  return rows.map((row) => ({ ...row, amount: money ? row.amount : null }));
}

async function queryDeals(filters: DealFilters = {}) {
  const owner = alias(users, "owner");
  const nextDue = db
    .select({ dealId: activities.dealId, due: sql<string>`min(${activities.dueDate})`.as("due") })
    .from(activities)
    .where(and(isNull(activities.doneAt), isNotNull(activities.dueDate), isNotNull(activities.dealId)))
    .groupBy(activities.dealId)
    .as("next_due");

  const status = filters.status ?? "open";
  const where: (SQL | undefined)[] = [
    status === "all" ? undefined : eq(deals.status, status),
    filters.ownerId ? eq(deals.ownerId, filters.ownerId) : undefined,
    filters.clientId ? eq(deals.clientId, filters.clientId) : undefined,
    filters.contactId ? eq(deals.contactId, filters.contactId) : undefined,
  ];
  const q = filters.q?.trim().slice(0, 100);
  if (q) {
    const pattern = `%${escapeLike(q)}%`;
    const ref = /^d-(\d+)$/i.exec(q);
    where.push(or(ilike(deals.title, pattern), ilike(clients.name, pattern), ref ? eq(deals.number, Number(ref[1])) : undefined));
  }

  return db
    .select({
      id: deals.id,
      number: deals.number,
      title: deals.title,
      amount: deals.amount,
      status: deals.status,
      stageId: deals.stageId,
      stageName: pipelineStages.name,
      probability: pipelineStages.probability,
      position: deals.position,
      expectedCloseDate: deals.expectedCloseDate,
      closedAt: deals.closedAt,
      createdAt: deals.createdAt,
      source: deals.source,
      lostReason: deals.lostReason,
      customValues: deals.customValues,
      clientId: deals.clientId,
      clientName: clients.name,
      contactName: contacts.name,
      ownerId: deals.ownerId,
      ownerName: owner.name,
      projectId: deals.projectId,
      nextDue: nextDue.due,
    })
    .from(deals)
    .innerJoin(pipelineStages, eq(deals.stageId, pipelineStages.id))
    .leftJoin(clients, eq(deals.clientId, clients.id))
    .leftJoin(contacts, eq(deals.contactId, contacts.id))
    .leftJoin(owner, eq(deals.ownerId, owner.id))
    .leftJoin(nextDue, eq(nextDue.dealId, deals.id))
    .where(and(...where))
    .orderBy(status === "open" ? asc(deals.position) : desc(sql`coalesce(${deals.closedAt}, ${deals.createdAt})`), asc(deals.number))
    .limit(2000);
}

export async function getDeal(user: SessionUser, id: string) {
  assertCan(user, "deals");
  const owner = alias(users, "owner");
  const [deal] = await db
    .select({
      id: deals.id,
      number: deals.number,
      title: deals.title,
      amount: deals.amount,
      status: deals.status,
      stageId: deals.stageId,
      stageName: pipelineStages.name,
      probability: pipelineStages.probability,
      expectedCloseDate: deals.expectedCloseDate,
      closedAt: deals.closedAt,
      createdAt: deals.createdAt,
      source: deals.source,
      lostReason: deals.lostReason,
      notes: deals.notes,
      customValues: deals.customValues,
      clientId: deals.clientId,
      clientName: clients.name,
      clientLifecycle: clients.lifecycle,
      contactId: deals.contactId,
      contactName: contacts.name,
      contactEmail: contacts.email,
      contactPhone: contacts.phone,
      ownerId: deals.ownerId,
      ownerName: owner.name,
      projectId: deals.projectId,
      projectName: projects.name,
      leadId: deals.leadId,
    })
    .from(deals)
    .innerJoin(pipelineStages, eq(deals.stageId, pipelineStages.id))
    .leftJoin(clients, eq(deals.clientId, clients.id))
    .leftJoin(contacts, eq(deals.contactId, contacts.id))
    .leftJoin(owner, eq(deals.ownerId, owner.id))
    .leftJoin(projects, eq(deals.projectId, projects.id))
    .where(eq(deals.id, id))
    .limit(1);
  if (!deal) return null;
  return { ...deal, amount: seesMoney(user, "deals") ? deal.amount : null };
}

// Activities -----------------------------------------------------------------

export type ActivityTarget = { dealId?: string; leadId?: string; contactId?: string; clientId?: string };
export type ActivityRow = Awaited<ReturnType<typeof listActivities>>[number];

function activitySelect() {
  const owner = alias(users, "activity_owner");
  const author = alias(users, "activity_author");
  return {
    owner,
    author,
    columns: {
      id: activities.id,
      type: activities.type,
      subject: activities.subject,
      body: activities.body,
      dueDate: activities.dueDate,
      doneAt: activities.doneAt,
      createdAt: activities.createdAt,
      ownerId: activities.ownerId,
      ownerName: owner.name,
      createdBy: activities.createdBy,
      authorName: author.name,
      dealId: activities.dealId,
      dealTitle: deals.title,
      leadId: activities.leadId,
      leadName: leads.name,
      contactId: activities.contactId,
      contactName: contacts.name,
      clientId: activities.clientId,
      clientName: clients.name,
    },
  };
}

/**
 * The timeline for one record. A company's timeline also includes what was
 * logged on its deals and contacts, so the whole relationship reads in one place.
 */
export async function listActivities(user: SessionUser, target: ActivityTarget) {
  assertSales(user);
  let where: SQL | undefined;
  if (target.dealId) where = eq(activities.dealId, target.dealId);
  else if (target.leadId) where = eq(activities.leadId, target.leadId);
  else if (target.contactId) where = eq(activities.contactId, target.contactId);
  else if (target.clientId) {
    where = or(
      eq(activities.clientId, target.clientId),
      inArray(activities.dealId, db.select({ id: deals.id }).from(deals).where(eq(deals.clientId, target.clientId))),
      inArray(
        activities.contactId,
        db.select({ id: contacts.id }).from(contacts).where(eq(contacts.clientId, target.clientId)),
      ),
    );
  }
  if (!where) return [];
  const { owner, author, columns } = activitySelect();
  return db
    .select(columns)
    .from(activities)
    .leftJoin(owner, eq(activities.ownerId, owner.id))
    .leftJoin(author, eq(activities.createdBy, author.id))
    .leftJoin(deals, eq(activities.dealId, deals.id))
    .leftJoin(leads, eq(activities.leadId, leads.id))
    .leftJoin(contacts, eq(activities.contactId, contacts.id))
    .leftJoin(clients, eq(activities.clientId, clients.id))
    .where(where)
    .orderBy(desc(activities.createdAt))
    .limit(200);
}

/** Open follow-ups: anything with a due date that is not done yet, soonest first. */
export async function listFollowUps(user: SessionUser, opts: { ownerId?: string } = {}) {
  assertSales(user);
  const { owner, author, columns } = activitySelect();
  return db
    .select(columns)
    .from(activities)
    .leftJoin(owner, eq(activities.ownerId, owner.id))
    .leftJoin(author, eq(activities.createdBy, author.id))
    .leftJoin(deals, eq(activities.dealId, deals.id))
    .leftJoin(leads, eq(activities.leadId, leads.id))
    .leftJoin(contacts, eq(activities.contactId, contacts.id))
    .leftJoin(clients, eq(activities.clientId, clients.id))
    .where(
      and(
        isNull(activities.doneAt),
        isNotNull(activities.dueDate),
        opts.ownerId ? eq(activities.ownerId, opts.ownerId) : undefined,
      ),
    )
    .orderBy(asc(activities.dueDate), asc(activities.createdAt))
    .limit(300);
}

// Leads ----------------------------------------------------------------------

export type LeadRow = Awaited<ReturnType<typeof listLeads>>[number];

export async function listLeads(user: SessionUser, opts: { status?: LeadStatus | "all" } = {}) {
  assertCan(user, "contacts");
  const status = opts.status ?? "all";
  return db
    .select({
      id: leads.id,
      name: leads.name,
      email: leads.email,
      phone: leads.phone,
      companyName: leads.companyName,
      source: leads.source,
      message: leads.message,
      status: leads.status,
      disqualifiedReason: leads.disqualifiedReason,
      customValues: leads.customValues,
      ownerId: leads.ownerId,
      ownerName: users.name,
      createdAt: leads.createdAt,
    })
    .from(leads)
    .leftJoin(users, eq(leads.ownerId, users.id))
    .where(status === "all" ? undefined : eq(leads.status, status))
    .orderBy(desc(leads.createdAt))
    .limit(2000);
}

export async function countLeadsByStatus(user: SessionUser): Promise<Record<LeadStatus, number>> {
  assertCan(user, "contacts");
  const rows = await db.select({ status: leads.status, n: count }).from(leads).groupBy(leads.status);
  const out: Record<LeadStatus, number> = { new: 0, working: 0, converted: 0, disqualified: 0 };
  for (const row of rows) out[row.status] = row.n;
  return out;
}

/** New leads waiting for someone, for the navigation badge. Zero for people without Sales access. */
export async function countNewLeads(user: SessionUser): Promise<number> {
  if (!can(user, "contacts")) return 0;
  const [row] = await db.select({ n: count }).from(leads).where(eq(leads.status, "new"));
  return row?.n ?? 0;
}

export async function getLead(user: SessionUser, id: string) {
  assertCan(user, "contacts");
  const [lead] = await db
    .select({
      id: leads.id,
      name: leads.name,
      email: leads.email,
      phone: leads.phone,
      companyName: leads.companyName,
      source: leads.source,
      message: leads.message,
      status: leads.status,
      disqualifiedReason: leads.disqualifiedReason,
      customValues: leads.customValues,
      ownerId: leads.ownerId,
      ownerName: users.name,
      createdAt: leads.createdAt,
    })
    .from(leads)
    .leftJoin(users, eq(leads.ownerId, users.id))
    .where(eq(leads.id, id))
    .limit(1);
  if (!lead) return null;
  const [deal] = await db
    .select({ id: deals.id, number: deals.number, title: deals.title })
    .from(deals)
    .where(eq(deals.leadId, id))
    .limit(1);
  return { lead, deal: deal ?? null };
}

// Contacts -------------------------------------------------------------------

export type ContactRow = Awaited<ReturnType<typeof listContacts>>[number];

export async function listContacts(
  user: SessionUser,
  opts: { q?: string; clientId?: string; includeArchived?: boolean } = {},
) {
  assertCan(user, "contacts");
  const q = opts.q?.trim().slice(0, 100);
  const pattern = q ? `%${escapeLike(q)}%` : null;
  return db
    .select({
      id: contacts.id,
      name: contacts.name,
      email: contacts.email,
      phone: contacts.phone,
      jobTitle: contacts.jobTitle,
      notes: contacts.notes,
      customValues: contacts.customValues,
      clientId: contacts.clientId,
      clientName: clients.name,
      ownerId: contacts.ownerId,
      ownerName: users.name,
      archivedAt: contacts.archivedAt,
      createdAt: contacts.createdAt,
    })
    .from(contacts)
    .leftJoin(clients, eq(contacts.clientId, clients.id))
    .leftJoin(users, eq(contacts.ownerId, users.id))
    .where(
      and(
        opts.includeArchived ? undefined : isNull(contacts.archivedAt),
        opts.clientId ? eq(contacts.clientId, opts.clientId) : undefined,
        pattern
          ? or(ilike(contacts.name, pattern), ilike(contacts.email, pattern), ilike(clients.name, pattern))
          : undefined,
      ),
    )
    .orderBy(asc(contacts.name))
    .limit(2000);
}

export async function getContact(user: SessionUser, id: string) {
  assertCan(user, "contacts");
  const [contact] = await db
    .select({
      id: contacts.id,
      name: contacts.name,
      email: contacts.email,
      phone: contacts.phone,
      jobTitle: contacts.jobTitle,
      notes: contacts.notes,
      customValues: contacts.customValues,
      clientId: contacts.clientId,
      clientName: clients.name,
      ownerId: contacts.ownerId,
      archivedAt: contacts.archivedAt,
    })
    .from(contacts)
    .leftJoin(clients, eq(contacts.clientId, clients.id))
    .where(eq(contacts.id, id))
    .limit(1);
  return contact ?? null;
}

// Reports --------------------------------------------------------------------

const REPORT_DAYS = 90;

export async function getSalesReport(user: SessionUser, today: string) {
  assertCan(user, "deals");
  // Counts and rates are for everyone who sees the pipeline. Every amount is zeroed, and `money`
  // is false, for roles that may not see money there; the page then leaves the money columns out.
  const money = seesMoney(user, "deals");
  const since = new Date(`${addDays(today, -REPORT_DAYS)}T00:00:00Z`);
  const [stages, open, closed, leadRows] = await Promise.all([
    listStages(user),
    queryDeals({ status: "open" }).then((rows) => (money ? rows : rows.map((r) => ({ ...r, amount: 0 })))),
    db
      .select({
        status: deals.status,
        amount: money ? deals.amount : sql<number>`0`.mapWith(Number),
        lostReason: deals.lostReason,
        ownerId: deals.ownerId,
        days: sql<number>`greatest(0, extract(epoch from (${deals.closedAt} - ${deals.createdAt})) / 86400)::float`,
      })
      .from(deals)
      .where(and(inArray(deals.status, ["won", "lost"]), gte(deals.closedAt, since)))
      .limit(5000),
    db
      .select({ source: leads.source, status: leads.status, n: count })
      .from(leads)
      .where(gte(leads.createdAt, since))
      .groupBy(leads.source, leads.status),
  ]);

  const byStage = stages.map((stage) => {
    const inStage = open.filter((d) => d.stageId === stage.id);
    const total = inStage.reduce((sum, d) => sum + d.amount, 0);
    return { id: stage.id, name: stage.name, color: stage.color, probability: stage.probability, count: inStage.length, total, weighted: weighted(total, stage.probability) };
  });
  const openTotal = byStage.reduce((sum, s) => sum + s.total, 0);
  const openWeighted = byStage.reduce((sum, s) => sum + s.weighted, 0);

  const won = closed.filter((d) => d.status === "won");
  const lost = closed.filter((d) => d.status === "lost");
  const wonTotal = won.reduce((sum, d) => sum + d.amount, 0);

  const owners = new Map<string, { name: string; openCount: number; openTotal: number; openWeighted: number; wonCount: number; wonTotal: number }>();
  const ownerEntry = (id: string | null, name: string | null) => {
    const key = id ?? "none";
    let entry = owners.get(key);
    if (!entry) {
      entry = { name: name ?? "Unassigned", openCount: 0, openTotal: 0, openWeighted: 0, wonCount: 0, wonTotal: 0 };
      owners.set(key, entry);
    }
    return entry;
  };
  for (const d of open) {
    const entry = ownerEntry(d.ownerId, d.ownerName);
    entry.openCount += 1;
    entry.openTotal += d.amount;
    entry.openWeighted += weighted(d.amount, d.probability);
  }
  const names = new Map(open.map((d) => [d.ownerId, d.ownerName]));
  const missing = [...new Set(won.map((d) => d.ownerId).filter((id): id is string => !!id && !names.has(id)))];
  if (missing.length > 0) {
    const rows = await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, missing));
    for (const row of rows) names.set(row.id, row.name);
  }
  for (const d of won) {
    const entry = ownerEntry(d.ownerId, d.ownerId ? (names.get(d.ownerId) ?? null) : null);
    entry.wonCount += 1;
    entry.wonTotal += d.amount;
  }

  const lostReasons = new Map<string, { count: number; total: number }>();
  for (const d of lost) {
    const key = d.lostReason.trim() || "No reason given";
    const entry = lostReasons.get(key) ?? { count: 0, total: 0 };
    entry.count += 1;
    entry.total += d.amount;
    lostReasons.set(key, entry);
  }

  const sources = new Map<string, { total: number; converted: number }>();
  for (const row of leadRows) {
    const key = row.source.trim() || "Not recorded";
    const entry = sources.get(key) ?? { total: 0, converted: 0 };
    entry.total += row.n;
    if (row.status === "converted") entry.converted += row.n;
    sources.set(key, entry);
  }

  return {
    money,
    days: REPORT_DAYS,
    openCount: open.length,
    openTotal,
    openWeighted,
    byStage,
    forecast: bucketForecast(open, forecastMonths(today, 6)),
    wonCount: won.length,
    wonTotal,
    lostCount: lost.length,
    winRate: winRate(won.length, lost.length),
    averageWon: money && won.length > 0 ? Math.round(wonTotal / won.length) : null,
    averageDaysToWin: won.length > 0 ? Math.round(won.reduce((sum, d) => sum + d.days, 0) / won.length) : null,
    owners: [...owners.values()].sort((a, b) => b.openWeighted - a.openWeighted || a.name.localeCompare(b.name)),
    lostReasons: [...lostReasons.entries()].map(([reason, v]) => ({ reason, ...v })).sort((a, b) => b.count - a.count),
    sources: [...sources.entries()].map(([source, v]) => ({ source, ...v })).sort((a, b) => b.total - a.total),
  };
}

// Search ---------------------------------------------------------------------

export async function searchSales(user: SessionUser, query: string) {
  const q = query.trim().slice(0, 100);
  if (!canUseSales(user) || q.length < 2) return { deals: [], contacts: [], leads: [] };
  const pattern = `%${escapeLike(q)}%`;
  const [dealRows, contactRows, leadRows] = await Promise.all([
    can(user, "deals") ? listDeals(user, { status: "all", q }).then((rows) => rows.slice(0, 15)) : [],
    !can(user, "contacts")
      ? []
      : db
      .select({ id: contacts.id, name: contacts.name, clientName: clients.name })
      .from(contacts)
      .leftJoin(clients, eq(contacts.clientId, clients.id))
      .where(and(isNull(contacts.archivedAt), or(ilike(contacts.name, pattern), ilike(contacts.email, pattern))))
      .orderBy(asc(contacts.name))
      .limit(10),
    !can(user, "contacts")
      ? []
      : db
      .select({ id: leads.id, name: leads.name, companyName: leads.companyName, status: leads.status })
      .from(leads)
      .where(or(ilike(leads.name, pattern), ilike(leads.companyName, pattern), ilike(leads.email, pattern)))
      .orderBy(desc(leads.createdAt))
      .limit(10),
  ]);
  return { deals: dealRows, contacts: contactRows, leads: leadRows };
}
