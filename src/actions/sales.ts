"use server";

import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db, type Tx } from "@/db/client";
import {
  activities,
  activityTypeEnum,
  clients,
  contacts,
  customFieldEntityEnum,
  customFieldTypeEnum,
  customFields,
  deals,
  leads,
  pipelineStages,
  workspace,
  type CustomFieldEntity,
  type CustomValues,
} from "@/db/schema";
import { can, canUseSales, seesMoney } from "@/lib/access";
import { activeUserIdsWhere } from "@/lib/role-data";
import { audit, notify } from "@/lib/audit";
import { requireAnyCan, requireCan, type SessionUser } from "@/lib/auth";
import { isHexColor } from "@/lib/brand";
import { parseCsv, readTable } from "@/lib/csv";
import { isUniqueViolation } from "@/lib/db-errors";
import {
  fail,
  firstIssue,
  formValues,
  zCheckbox,
  zId,
  zName,
  zOptionalDate,
  zOptionalId,
  type FormState,
} from "@/lib/forms";
import { parseMoney } from "@/lib/money";
import { insertProject } from "@/lib/project-create";
import { fieldDefsFor, peopleForFields } from "@/lib/custom-field-data";
import { CUSTOM_FIELD_ENTITY_LABEL, FILE_FIELD_ENTITIES, MAX_CUSTOM_FIELDS, hasChoices, parseOptions, readCustomValues } from "@/lib/custom-fields";
import { dealRef } from "@/lib/sales";

// Shared pieces ----------------------------------------------------------------

/** An optional text field: missing or blank becomes an empty string. */
const zOpt = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep this under ${max} characters.`)
    .optional()
    .transform((v) => v ?? "");

const zOptEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(200)
  .optional()
  .transform((v) => v ?? "")
  .refine((v) => v === "" || z.email().safeParse(v).success, "Enter a valid email address.");

const zMoney = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? parseMoney(v) : 0))
  .refine((v): v is number => v !== null, "Enter the value as a number, for example 12500 or 12,500.50.");

const zOptId = zOptionalId.optional().transform((v) => v ?? null);

/**
 * Reads the custom field inputs of a submitted form. Only the fields this
 * person may see are read: values of the others (a money field, for someone
 * who may not see money) are kept exactly as stored. File fields are set on
 * the record's own page, where its attachments are, so they are kept too.
 */
async function customValuesFrom(
  user: SessionUser,
  entity: CustomFieldEntity,
  formData: FormData,
  existing: CustomValues = {},
): Promise<{ values: CustomValues } | { error: string }> {
  const defs = (await fieldDefsFor(user, entity)).filter((def) => def.type !== "file");
  const people = defs.some((def) => def.type === "person") ? new Set((await peopleForFields()).map((p) => p.id)) : undefined;
  const result = readCustomValues(
    defs,
    (name) =>
      formData
        .getAll(name)
        .filter((v): v is string => typeof v === "string")
        .join(","),
    { people },
  );
  if ("error" in result) return result;
  const kept = { ...existing };
  for (const def of defs) delete kept[def.id];
  return { values: { ...kept, ...result.values } };
}

/** The owner must be an active team member who can open Sales. Returns null for no owner. */
async function checkOwner(ownerId: string | null): Promise<{ ok: true; id: string | null } | { ok: false }> {
  if (!ownerId) return { ok: true, id: null };
  const allowed = await activeUserIdsWhere(canUseSales);
  return allowed.includes(ownerId) ? { ok: true, id: ownerId } : { ok: false };
}

/**
 * Finds the company for a deal, contact or converted lead. A typed name
 * reuses a company with the same name, so imports and quick adds do not
 * create duplicates; otherwise it is added as a prospect.
 */
async function resolveCompany(
  tx: Tx,
  input: { clientId: string | null; newCompany: string },
  user: SessionUser,
): Promise<string | null> {
  const name = input.newCompany.trim();
  if (name) {
    const [existing] = await tx
      .select({ id: clients.id })
      .from(clients)
      .where(and(sql`lower(${clients.name}) = ${name.toLowerCase()}`, isNull(clients.archivedAt)))
      .limit(1);
    if (existing) return existing.id;
    const [created] = await tx
      .insert(clients)
      .values({ name, lifecycle: "prospect", createdBy: user.id })
      .returning({ id: clients.id });
    await audit(
      { actorId: user.id, action: "prospect.create", entityType: "client", entityId: created.id, summary: `added the prospect ${name}` },
      tx,
    );
    return created.id;
  }
  if (!input.clientId) return null;
  const [found] = await tx.select({ id: clients.id }).from(clients).where(eq(clients.id, input.clientId)).limit(1);
  return found?.id ?? null;
}

async function stageName(stageId: string): Promise<string> {
  const [row] = await db.select({ name: pipelineStages.name }).from(pipelineStages).where(eq(pipelineStages.id, stageId)).limit(1);
  return row?.name ?? "";
}

async function nextDealNumber(tx: Tx): Promise<number> {
  const [row] = await tx
    .update(workspace)
    .set({ dealSeq: sql`${workspace.dealSeq} + 1` })
    .where(eq(workspace.id, 1))
    .returning({ n: workspace.dealSeq });
  if (!row) throw new Error("The workspace has not been set up.");
  return row.n;
}

async function endOfStage(tx: Tx, stageId: string): Promise<number> {
  const [row] = await tx
    .select({ max: sql<number>`coalesce(max(${deals.position}), 0)` })
    .from(deals)
    .where(and(eq(deals.stageId, stageId), eq(deals.status, "open")));
  return (row?.max ?? 0) + 1000;
}

// Deals ------------------------------------------------------------------------

const dealFields = {
  title: zName("Deal name", 160),
  clientId: zOptId,
  newCompany: zOpt(120),
  contactId: zOptId,
  amount: zMoney,
  expectedCloseDate: zOptionalDate.optional().transform((v) => v ?? null),
  stageId: zId,
  ownerId: zOptId,
  source: zOpt(80),
  notes: zOpt(5000),
};

export async function createDealAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("deals", "create");
  const parsed = z.object(dealFields).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { newCompany, clientId, ...values } = parsed.data;
  const owner = await checkOwner(values.ownerId ?? user.id);
  if (!owner.ok) return fail("Choose an owner whose role includes Sales.");
  const custom = await customValuesFrom(user, "deal", formData);
  if ("error" in custom) return fail(custom.error);
  const [stage] = await db.select({ id: pipelineStages.id }).from(pipelineStages).where(eq(pipelineStages.id, values.stageId)).limit(1);
  if (!stage) return fail("That stage no longer exists. Reload the page.");

  const deal = await db.transaction(async (tx) => {
    const company = await resolveCompany(tx, { clientId, newCompany }, user);
    const number = await nextDealNumber(tx);
    const [row] = await tx
      .insert(deals)
      .values({
        ...values,
        ownerId: owner.id,
        clientId: company,
        number,
        customValues: custom.values,
        position: await endOfStage(tx, values.stageId),
        createdBy: user.id,
      })
      .returning({ id: deals.id });
    await audit(
      { actorId: user.id, action: "deal.create", entityType: "deal", entityId: row.id, summary: `created the deal ${dealRef(number)} ${values.title}` },
      tx,
    );
    if (owner.id) {
      await notify(
        { userIds: [owner.id], actorId: user.id, event: "assigned", module: "sales", title: `You own the deal ${dealRef(number)} ${values.title}`, link: `/sales/deals/${row.id}` },
        tx,
      );
    }
    return row;
  });
  redirect(`/sales/deals/${deal.id}`);
}

export async function updateDealAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("deals", "edit");
  // Someone who may not see deal values is not shown the field, and the stored value is left alone.
  const money = seesMoney(user, "deals");
  const raw = formValues(formData);
  if (!money) raw.amount = "0";
  const parsed = z.object({ id: zId, ...dealFields }).safeParse(raw);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { id, newCompany, clientId, amount, ...values } = parsed.data;
  const [current] = await db
    .select({ number: deals.number, status: deals.status, stageId: deals.stageId, ownerId: deals.ownerId, customValues: deals.customValues })
    .from(deals)
    .where(eq(deals.id, id))
    .limit(1);
  if (!current) return fail("That deal no longer exists.");
  const owner = await checkOwner(values.ownerId);
  if (!owner.ok) return fail("Choose an owner whose role includes Sales.");
  const custom = await customValuesFrom(user, "deal", formData, current.customValues);
  if ("error" in custom) return fail(custom.error);
  // A closed deal keeps the stage it closed in, so reports stay truthful.
  const stageId = current.status === "open" ? values.stageId : current.stageId;
  const [stage] = await db.select({ id: pipelineStages.id, name: pipelineStages.name }).from(pipelineStages).where(eq(pipelineStages.id, stageId)).limit(1);
  if (!stage) return fail("That stage no longer exists. Reload the page.");
  const changes: Record<string, [unknown, unknown]> = {};
  if (stageId !== current.stageId) changes.stage = [await stageName(current.stageId), stage.name];
  if (owner.id !== current.ownerId) changes.owner = [current.ownerId, owner.id];

  await db.transaction(async (tx) => {
    const company = await resolveCompany(tx, { clientId, newCompany }, user);
    await tx
      .update(deals)
      .set({
        ...values,
        ...(money ? { amount } : {}),
        stageId,
        ownerId: owner.id,
        clientId: company,
        customValues: custom.values,
        position: stageId === current.stageId ? undefined : await endOfStage(tx, stageId),
        updatedAt: new Date(),
      })
      .where(eq(deals.id, id));
    await audit(
      { actorId: user.id, action: "deal.update", entityType: "deal", entityId: id, summary: `updated the deal ${dealRef(current.number)} ${values.title}`, changes },
      tx,
    );
    if (owner.id && owner.id !== current.ownerId) {
      await notify(
        { userIds: [owner.id], actorId: user.id, event: "assigned", module: "sales", title: `You own the deal ${dealRef(current.number)} ${values.title}`, link: `/sales/deals/${id}` },
        tx,
      );
    }
  });
  refresh();
  return { ok: "Deal saved." };
}

/** Board drag and drop, and the stage buttons on the deal page. */
export async function moveDealAction(dealId: string, stageId: string, position: number | null): Promise<FormState> {
  const user = await requireCan("deals", "edit");
  if (!zId.safeParse(dealId).success || !zId.safeParse(stageId).success) return fail("That deal could not be moved.");
  if (position !== null && !Number.isFinite(position)) return fail("That deal could not be moved.");
  const [deal] = await db
    .select({ number: deals.number, title: deals.title, status: deals.status, stageId: deals.stageId })
    .from(deals)
    .where(eq(deals.id, dealId))
    .limit(1);
  if (!deal) return fail("That deal no longer exists.");
  if (deal.status !== "open") return fail("Reopen the deal before moving it.");
  const [stage] = await db.select({ name: pipelineStages.name }).from(pipelineStages).where(eq(pipelineStages.id, stageId)).limit(1);
  if (!stage) return fail("That stage no longer exists. Reload the page.");

  await db.transaction(async (tx) => {
    await tx
      .update(deals)
      .set({ stageId, position: position ?? (await endOfStage(tx, stageId)), updatedAt: new Date() })
      .where(eq(deals.id, dealId));
    if (stageId !== deal.stageId) {
      await audit(
        { actorId: user.id, action: "deal.stage", entityType: "deal", entityId: dealId, summary: `moved ${dealRef(deal.number)} ${deal.title} to ${stage.name}`, changes: { stage: [await stageName(deal.stageId), stage.name] } },
        tx,
      );
    }
  });
  refresh();
  return {};
}

const winSchema = z.object({
  id: zId,
  createProject: zCheckbox,
  projectName: zOpt(120),
  projectKey: zOpt(6).transform((v) => v.toUpperCase()),
  budgetHours: zOpt(12),
  dueDate: zOptionalDate.optional().transform((v) => v ?? null),
});

/**
 * The handover. Marks the deal won, turns its company from a prospect into a
 * client, and (unless told not to) opens the project with the agreed value
 * and time budget. All of it happens together or not at all.
 */
export async function winDealAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("deals", "edit");
  const parsed = winSchema.safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const input = parsed.data;
  if (input.createProject) {
    if (!input.projectName) return fail("Give the project a name.");
    if (!/^[A-Z]{2,6}$/.test(input.projectKey)) return fail("The project key is 2 to 6 letters, for example WEB.");
    if (input.budgetHours !== "" && !(/^\d+(\.\d+)?$/.test(input.budgetHours) && Number(input.budgetHours) <= 100000)) {
      return fail("Enter the time budget in hours, for example 120.");
    }
  }

  try {
    const problem = await db.transaction(async (tx) => {
      const [deal] = await tx.select().from(deals).where(eq(deals.id, input.id)).for("update").limit(1);
      if (!deal) return "That deal no longer exists.";
      if (deal.status !== "open") return "This deal is already closed.";
      if (!deal.clientId) return "Add a company to the deal first, so there is a client to hand over to.";
      const [company] = await tx.select().from(clients).where(eq(clients.id, deal.clientId)).limit(1);
      if (!company) return "The deal's company no longer exists.";

      let projectId: string | null = null;
      if (input.createProject) {
        projectId = await insertProject(
          tx,
          {
            name: input.projectName,
            key: input.projectKey,
            clientId: company.id,
            dueDate: input.dueDate,
            budgetMinutes: input.budgetHours === "" ? null : Math.round(Number(input.budgetHours) * 60),
            contractValue: deal.amount,
          },
          user.id,
        );
      }
      await tx
        .update(deals)
        .set({ status: "won", closedAt: new Date(), updatedAt: new Date(), lostReason: "", projectId })
        .where(eq(deals.id, deal.id));

      // Fill the client's main contact from the deal when it has none yet.
      const patch: Partial<typeof clients.$inferInsert> = {};
      if (company.lifecycle === "prospect") patch.lifecycle = "client";
      if (!company.contactName && deal.contactId) {
        const [contact] = await tx.select().from(contacts).where(eq(contacts.id, deal.contactId)).limit(1);
        if (contact) {
          patch.contactName = contact.name;
          if (!company.contactEmail) patch.contactEmail = contact.email;
          if (!company.phone) patch.phone = contact.phone;
        }
      }
      if (Object.keys(patch).length > 0) await tx.update(clients).set(patch).where(eq(clients.id, company.id));

      await audit(
        {
          actorId: user.id,
          action: "deal.won",
          entityType: "deal",
          entityId: deal.id,
          summary: `won the deal ${dealRef(deal.number)} ${deal.title}`,
          meta: { amount: deal.amount, projectId },
          changes: { status: ["open", "won"] },
        },
        tx,
      );
      if (deal.ownerId) {
        await notify(
          { userIds: [deal.ownerId], actorId: user.id, event: "deal_won", module: "sales", title: `${dealRef(deal.number)} ${deal.title} was marked won`, link: `/sales/deals/${deal.id}` },
          tx,
        );
      }
      return null;
    });
    if (problem) return fail(problem);
  } catch (err) {
    if (isUniqueViolation(err)) return fail(`The key ${input.projectKey} is already used by another project.`);
    throw err;
  }
  refresh();
  return { ok: input.createProject ? "Deal won. The project is open." : "Deal won." };
}

export async function loseDealAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("deals", "edit");
  const parsed = z
    .object({ id: zId, reason: zName("A reason", 300) })
    .safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const [deal] = await db
    .update(deals)
    .set({ status: "lost", lostReason: parsed.data.reason, closedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(deals.id, parsed.data.id), eq(deals.status, "open")))
    .returning({ number: deals.number, title: deals.title });
  if (!deal) return fail("This deal is already closed or no longer exists.");
  await audit({
    actorId: user.id,
    action: "deal.lost",
    entityType: "deal",
    entityId: parsed.data.id,
    summary: `marked ${dealRef(deal.number)} ${deal.title} as lost`,
    meta: { reason: parsed.data.reason },
    changes: { status: ["open", "lost"], lost_reason: ["", parsed.data.reason] },
  });
  refresh();
  return { ok: "Deal marked as lost." };
}

export async function reopenDealAction(dealId: string): Promise<FormState> {
  const user = await requireCan("deals", "edit");
  if (!zId.safeParse(dealId).success) return fail("That deal could not be found.");
  const [deal] = await db
    .update(deals)
    .set({ status: "open", closedAt: null, lostReason: "", updatedAt: new Date() })
    .where(and(eq(deals.id, dealId), inArray(deals.status, ["won", "lost"])))
    .returning({ number: deals.number, title: deals.title });
  if (!deal) return fail("This deal is already open or no longer exists.");
  await audit({ actorId: user.id, action: "deal.reopen", entityType: "deal", entityId: dealId, summary: `reopened ${dealRef(deal.number)} ${deal.title}`, changes: { status: [null, "open"] } });
  refresh();
  return { ok: "Deal reopened." };
}

export async function deleteDealAction(dealId: string): Promise<FormState> {
  const admin = await requireCan("deals", "delete");
  if (!zId.safeParse(dealId).success) return fail("That deal could not be found.");
  const [deal] = await db.delete(deals).where(eq(deals.id, dealId)).returning({ number: deals.number, title: deals.title });
  if (!deal) return fail("That deal no longer exists.");
  await audit({ actorId: admin.id, action: "deal.delete", entityType: "deal", entityId: dealId, summary: `deleted the deal ${dealRef(deal.number)} ${deal.title}` });
  redirect("/sales");
}

// Leads ------------------------------------------------------------------------

const leadFields = {
  name: zName("Name"),
  email: zOptEmail,
  phone: zOpt(40),
  companyName: zOpt(120),
  source: zOpt(80),
  message: zOpt(5000),
  ownerId: zOptId,
};

export async function createLeadAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("contacts", "create");
  const parsed = z.object(leadFields).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const owner = await checkOwner(parsed.data.ownerId);
  if (!owner.ok) return fail("Choose an owner whose role includes Sales.");
  const custom = await customValuesFrom(user, "lead", formData);
  if ("error" in custom) return fail(custom.error);
  const [row] = await db
    .insert(leads)
    .values({ ...parsed.data, ownerId: owner.id, customValues: custom.values, createdBy: user.id })
    .returning({ id: leads.id });
  await audit({ actorId: user.id, action: "lead.create", entityType: "lead", entityId: row.id, summary: `added the lead ${parsed.data.name}` });
  if (owner.id) {
    await notify({ userIds: [owner.id], actorId: user.id, event: "lead_assigned", module: "sales", title: `New lead for you: ${parsed.data.name}`, link: `/sales/leads/${row.id}` });
  }
  refresh();
  return { ok: `${parsed.data.name} added.` };
}

export async function updateLeadAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("contacts", "edit");
  const parsed = z.object({ id: zId, ...leadFields }).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { id, ...values } = parsed.data;
  const [current] = await db.select({ ownerId: leads.ownerId, customValues: leads.customValues }).from(leads).where(eq(leads.id, id)).limit(1);
  if (!current) return fail("That lead no longer exists.");
  const owner = await checkOwner(values.ownerId);
  if (!owner.ok) return fail("Choose an owner whose role includes Sales.");
  const custom = await customValuesFrom(user, "lead", formData, current.customValues);
  if ("error" in custom) return fail(custom.error);
  await db.update(leads).set({ ...values, ownerId: owner.id, customValues: custom.values, updatedAt: new Date() }).where(eq(leads.id, id));
  await audit({ actorId: user.id, action: "lead.update", entityType: "lead", entityId: id, summary: `updated the lead ${values.name}` });
  if (owner.id && owner.id !== current.ownerId) {
    await notify({ userIds: [owner.id], actorId: user.id, event: "lead_assigned", module: "sales", title: `New lead for you: ${values.name}`, link: `/sales/leads/${id}` });
  }
  refresh();
  return { ok: "Lead saved." };
}

/** Moves a lead between new and working, or brings back a disqualified one. */
export async function setLeadStatusAction(leadId: string, status: string): Promise<FormState> {
  const user = await requireCan("contacts", "edit");
  const parsed = z.enum(["new", "working"]).safeParse(status);
  if (!zId.safeParse(leadId).success || !parsed.success) return fail("That lead could not be updated.");
  const [lead] = await db
    .update(leads)
    .set({ status: parsed.data, disqualifiedReason: "", updatedAt: new Date() })
    .where(and(eq(leads.id, leadId), inArray(leads.status, ["new", "working", "disqualified"])))
    .returning({ name: leads.name });
  if (!lead) return fail("A converted lead cannot be changed.");
  await audit({ actorId: user.id, action: "lead.status", entityType: "lead", entityId: leadId, summary: `marked the lead ${lead.name} as ${parsed.data}`, changes: { status: [null, parsed.data] } });
  refresh();
  return {};
}

export async function disqualifyLeadAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("contacts", "edit");
  const parsed = z.object({ id: zId, reason: zName("A reason", 300) }).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const [lead] = await db
    .update(leads)
    .set({ status: "disqualified", disqualifiedReason: parsed.data.reason, updatedAt: new Date() })
    .where(and(eq(leads.id, parsed.data.id), inArray(leads.status, ["new", "working"])))
    .returning({ name: leads.name });
  if (!lead) return fail("This lead is already closed or no longer exists.");
  await audit({ actorId: user.id, action: "lead.disqualify", entityType: "lead", entityId: parsed.data.id, summary: `disqualified the lead ${lead.name}`, meta: { reason: parsed.data.reason }, changes: { status: [null, "disqualified"] } });
  refresh();
  return { ok: "Lead disqualified." };
}

const convertSchema = z.object({
  id: zId,
  title: zName("Deal name", 160),
  amount: zMoney,
  stageId: zId,
  clientId: zOptId,
  newCompany: zOpt(120),
});

/** Turns a lead into a company, a contact and an open deal in one step. */
export async function convertLeadAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("contacts", "edit");
  const parsed = convertSchema.safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const input = parsed.data;
  const [stage] = await db.select({ id: pipelineStages.id }).from(pipelineStages).where(eq(pipelineStages.id, input.stageId)).limit(1);
  if (!stage) return fail("That stage no longer exists. Reload the page.");

  const result = await db.transaction(async (tx): Promise<{ error: string } | { dealId: string }> => {
    const [lead] = await tx.select().from(leads).where(eq(leads.id, input.id)).for("update").limit(1);
    if (!lead) return { error: "That lead no longer exists." };
    if (lead.status === "converted") return { error: "This lead has already been converted." };

    const company = await resolveCompany(tx, { clientId: input.clientId, newCompany: input.newCompany }, user);
    // Reuse the contact when this person is already on file for the company.
    let contactId: string | null = null;
    if (lead.email) {
      const [known] = await tx
        .select({ id: contacts.id })
        .from(contacts)
        .where(
          and(
            sql`lower(${contacts.email}) = ${lead.email.toLowerCase()}`,
            company ? eq(contacts.clientId, company) : isNull(contacts.clientId),
            isNull(contacts.archivedAt),
          ),
        )
        .limit(1);
      contactId = known?.id ?? null;
    }
    if (!contactId) {
      const [created] = await tx
        .insert(contacts)
        .values({ name: lead.name, email: lead.email, phone: lead.phone, clientId: company, ownerId: lead.ownerId ?? user.id, createdBy: user.id })
        .returning({ id: contacts.id });
      contactId = created.id;
    }
    const number = await nextDealNumber(tx);
    const [deal] = await tx
      .insert(deals)
      .values({
        number,
        title: input.title,
        amount: input.amount,
        stageId: input.stageId,
        clientId: company,
        contactId,
        ownerId: lead.ownerId ?? user.id,
        source: lead.source,
        notes: lead.message,
        leadId: lead.id,
        position: await endOfStage(tx, input.stageId),
        createdBy: user.id,
      })
      .returning({ id: deals.id });
    await tx.update(leads).set({ status: "converted", disqualifiedReason: "", updatedAt: new Date() }).where(eq(leads.id, lead.id));
    await audit(
      { actorId: user.id, action: "lead.convert", entityType: "lead", entityId: lead.id, summary: `converted the lead ${lead.name} into ${dealRef(number)} ${input.title}`, changes: { status: [lead.status, "converted"] } },
      tx,
    );
    return { dealId: deal.id };
  });
  if ("error" in result) return fail(result.error);
  redirect(`/sales/deals/${result.dealId}`);
}

export async function deleteLeadAction(leadId: string): Promise<FormState> {
  const admin = await requireCan("contacts", "delete");
  if (!zId.safeParse(leadId).success) return fail("That lead could not be found.");
  const [lead] = await db.delete(leads).where(eq(leads.id, leadId)).returning({ name: leads.name });
  if (!lead) return fail("That lead no longer exists.");
  await audit({ actorId: admin.id, action: "lead.delete", entityType: "lead", entityId: leadId, summary: `deleted the lead ${lead.name}` });
  redirect("/sales/leads");
}

// Contacts -----------------------------------------------------------------------

const contactFields = {
  name: zName("Name"),
  email: zOptEmail,
  phone: zOpt(40),
  jobTitle: zOpt(120),
  clientId: zOptId,
  newCompany: zOpt(120),
  notes: zOpt(5000),
  ownerId: zOptId,
};

export async function createContactAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("contacts", "create");
  const parsed = z.object(contactFields).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { newCompany, clientId, ...values } = parsed.data;
  const owner = await checkOwner(values.ownerId ?? user.id);
  if (!owner.ok) return fail("Choose an owner whose role includes Sales.");
  const custom = await customValuesFrom(user, "contact", formData);
  if ("error" in custom) return fail(custom.error);
  await db.transaction(async (tx) => {
    const company = await resolveCompany(tx, { clientId, newCompany }, user);
    const [row] = await tx
      .insert(contacts)
      .values({ ...values, ownerId: owner.id, clientId: company, customValues: custom.values, createdBy: user.id })
      .returning({ id: contacts.id });
    await audit({ actorId: user.id, action: "contact.create", entityType: "contact", entityId: row.id, summary: `added the contact ${values.name}` }, tx);
  });
  refresh();
  return { ok: `${values.name} added.` };
}

export async function updateContactAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("contacts", "edit");
  const parsed = z.object({ id: zId, ...contactFields }).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { id, newCompany, clientId, ...values } = parsed.data;
  const [current] = await db.select({ customValues: contacts.customValues }).from(contacts).where(eq(contacts.id, id)).limit(1);
  if (!current) return fail("That contact no longer exists.");
  const owner = await checkOwner(values.ownerId);
  if (!owner.ok) return fail("Choose an owner whose role includes Sales.");
  const custom = await customValuesFrom(user, "contact", formData, current.customValues);
  if ("error" in custom) return fail(custom.error);
  await db.transaction(async (tx) => {
    const company = await resolveCompany(tx, { clientId, newCompany }, user);
    await tx.update(contacts).set({ ...values, ownerId: owner.id, clientId: company, customValues: custom.values }).where(eq(contacts.id, id));
    await audit({ actorId: user.id, action: "contact.update", entityType: "contact", entityId: id, summary: `updated the contact ${values.name}` }, tx);
  });
  refresh();
  return { ok: "Contact saved." };
}

export async function setContactArchivedAction(contactId: string, archived: boolean): Promise<FormState> {
  const user = await requireCan("contacts", "edit");
  if (!zId.safeParse(contactId).success) return fail("That contact could not be found.");
  const [row] = await db
    .update(contacts)
    .set({ archivedAt: archived ? new Date() : null })
    .where(eq(contacts.id, contactId))
    .returning({ name: contacts.name });
  if (!row) return fail("That contact no longer exists.");
  await audit({ actorId: user.id, action: archived ? "contact.archive" : "contact.restore", entityType: "contact", entityId: contactId, summary: `${archived ? "archived" : "restored"} the contact ${row.name}` });
  refresh();
  return { ok: archived ? "Contact archived." : "Contact restored." };
}

// Companies ----------------------------------------------------------------------

export async function createProspectAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("contacts", "create");
  const parsed = z
    .object({ name: zName("Company name"), website: zOpt(200), phone: zOpt(40), notes: zOpt(5000) })
    .safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const [existing] = await db
    .select({ id: clients.id })
    .from(clients)
    .where(sql`lower(${clients.name}) = ${parsed.data.name.toLowerCase()}`)
    .limit(1);
  if (existing) return fail(`${parsed.data.name} is already on file.`);
  const [row] = await db
    .insert(clients)
    .values({ ...parsed.data, lifecycle: "prospect", createdBy: user.id })
    .returning({ id: clients.id });
  await audit({ actorId: user.id, action: "prospect.create", entityType: "client", entityId: row.id, summary: `added the prospect ${parsed.data.name}` });
  redirect(`/clients/${row.id}`);
}

/**
 * Makes a prospect a client without a won deal, for work agreed outside the
 * pipeline. There is deliberately no way back: a client may have projects and
 * portal users that the rest of the team needs to keep seeing.
 */
export async function promoteProspectAction(clientId: string): Promise<FormState> {
  const user = await requireCan("clients", "create");
  if (!zId.safeParse(clientId).success) return fail("That company could not be updated.");
  const [row] = await db
    .update(clients)
    .set({ lifecycle: "client" })
    .where(and(eq(clients.id, clientId), eq(clients.lifecycle, "prospect")))
    .returning({ name: clients.name });
  if (!row) return fail("That company is already a client or no longer exists.");
  await audit({ actorId: user.id, action: "prospect.promote", entityType: "client", entityId: clientId, summary: `made ${row.name} a client`, changes: { lifecycle: ["prospect", "client"] } });
  refresh();
  return { ok: `${row.name} is now a client.` };
}

// Activities ---------------------------------------------------------------------

const TARGET_COLUMN = { deal: "dealId", lead: "leadId", contact: "contactId", client: "clientId" } as const;

const activitySchema = z.object({
  targetType: z.enum(["deal", "lead", "contact", "client"]),
  targetId: zId,
  type: z.enum(activityTypeEnum.enumValues),
  subject: zName("A summary", 200),
  body: zOpt(5000),
  dueDate: zOptionalDate.optional().transform((v) => v ?? null),
  ownerId: zOptId,
});

/**
 * Logs something that happened, or plans a follow-up. With a due date the
 * entry is an open follow-up until someone ticks it; without one it is a
 * record of something already done.
 */
export async function addActivityAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireAnyCan([["contacts", "edit"], ["deals", "edit"]]);
  const parsed = activitySchema.safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { targetType, targetId, ...values } = parsed.data;
  if (values.type === "todo" && !values.dueDate) return fail("Give the to-do a due date.");
  const owner = await checkOwner(values.ownerId ?? user.id);
  if (!owner.ok) return fail("Choose an owner whose role includes Sales.");

  const table = { deal: deals, lead: leads, contact: contacts, client: clients }[targetType];
  const [target] = await db.select({ id: table.id }).from(table).where(eq(table.id, targetId)).limit(1);
  if (!target) return fail("That record no longer exists.");
  const link = { deal: `/sales/deals/${targetId}`, lead: `/sales/leads/${targetId}`, contact: `/sales/contacts/${targetId}`, client: `/clients/${targetId}` }[targetType];

  await db.transaction(async (tx) => {
    await tx.insert(activities).values({
      ...values,
      ownerId: owner.id,
      doneAt: values.dueDate ? null : new Date(),
      [TARGET_COLUMN[targetType]]: targetId,
      createdBy: user.id,
    });
    // Touching a new lead means someone has picked it up.
    if (targetType === "lead") {
      await tx.update(leads).set({ status: "working", updatedAt: new Date() }).where(and(eq(leads.id, targetId), eq(leads.status, "new")));
    }
    if (values.dueDate && owner.id) {
      await notify({ userIds: [owner.id], actorId: user.id, event: "assigned", module: "sales", title: `Follow-up for you: ${values.subject}`, link }, tx);
    }
  });
  refresh();
  return { ok: values.dueDate ? "Follow-up added." : "Logged." };
}

export async function setActivityDoneAction(activityId: string, done: boolean): Promise<FormState> {
  await requireAnyCan([["contacts", "edit"], ["deals", "edit"]]);
  if (!zId.safeParse(activityId).success) return fail("That follow-up could not be found.");
  const updated = await db
    .update(activities)
    .set({ doneAt: done ? new Date() : null })
    .where(eq(activities.id, activityId))
    .returning({ id: activities.id });
  if (updated.length === 0) return fail("That follow-up no longer exists.");
  refresh();
  return {};
}

/** People remove their own entries. Admins can remove anyone's. */
export async function deleteActivityAction(activityId: string): Promise<FormState> {
  const user = await requireAnyCan([["contacts", "edit"], ["deals", "edit"]]);
  if (!zId.safeParse(activityId).success) return fail("That entry could not be found.");
  const deleted = await db
    .delete(activities)
    .where(and(eq(activities.id, activityId), can(user, "deals", "delete") || can(user, "contacts", "delete") ? undefined : eq(activities.createdBy, user.id)))
    .returning({ id: activities.id });
  if (deleted.length === 0) return fail("You can only delete entries you added.");
  refresh();
  return {};
}

// Pipeline stages (admins) ---------------------------------------------------------

const stageFields = {
  name: zName("Stage name", 60),
  probability: z
    .string()
    .trim()
    .regex(/^\d{1,3}$/, "Enter the chance of winning as a whole number from 0 to 100.")
    .transform(Number)
    .refine((n) => n <= 100, "Enter the chance of winning as a whole number from 0 to 100."),
  color: z.string().trim().refine(isHexColor, "Choose a colour.").optional(),
};

export async function addStageAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  const parsed = z.object(stageFields).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const [{ next }] = await db.select({ next: sql<number>`coalesce(max(${pipelineStages.position}), -1) + 1` }).from(pipelineStages);
  const [row] = await db
    .insert(pipelineStages)
    .values({ name: parsed.data.name, probability: parsed.data.probability, color: parsed.data.color ?? "#8A8780", position: next })
    .returning({ id: pipelineStages.id });
  await audit({ actorId: admin.id, action: "stage.create", entityType: "pipeline_stage", entityId: row.id, summary: `added the pipeline stage ${parsed.data.name}` });
  refresh();
  return { ok: "Stage added." };
}

export async function updateStageAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  const parsed = z.object({ id: zId, ...stageFields }).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { id, color, ...values } = parsed.data;
  const updated = await db
    .update(pipelineStages)
    .set(color ? { ...values, color } : values)
    .where(eq(pipelineStages.id, id))
    .returning({ id: pipelineStages.id });
  if (updated.length === 0) return fail("That stage no longer exists.");
  await audit({ actorId: admin.id, action: "stage.update", entityType: "pipeline_stage", entityId: id, summary: `updated the pipeline stage ${values.name}` });
  refresh();
  return { ok: "Saved." };
}

export async function moveStageAction(stageId: string, direction: number): Promise<FormState> {
  await requireCan("settings", "edit");
  if (!zId.safeParse(stageId).success || (direction !== -1 && direction !== 1)) return fail("That stage could not be moved.");
  await db.transaction(async (tx) => {
    const stages = await tx.select().from(pipelineStages).orderBy(pipelineStages.position, pipelineStages.name).for("update");
    const from = stages.findIndex((s) => s.id === stageId);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= stages.length) return;
    [stages[from], stages[to]] = [stages[to], stages[from]];
    for (const [position, stage] of stages.entries()) {
      if (stage.position !== position) await tx.update(pipelineStages).set({ position }).where(eq(pipelineStages.id, stage.id));
    }
  });
  refresh();
  return {};
}

export async function deleteStageAction(stageId: string): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  if (!zId.safeParse(stageId).success) return fail("That stage could not be found.");
  const [{ n: stageCount }] = await db.select({ n: sql<number>`count(*)::int` }).from(pipelineStages);
  if (stageCount <= 1) return fail("The pipeline needs at least one stage.");
  const [{ n: inUse }] = await db.select({ n: sql<number>`count(*)::int` }).from(deals).where(eq(deals.stageId, stageId));
  if (inUse > 0) {
    return fail(`${inUse} ${inUse === 1 ? "deal is" : "deals are"} in this stage, including closed ones. Move them to another stage first.`);
  }
  const [row] = await db.delete(pipelineStages).where(eq(pipelineStages.id, stageId)).returning({ name: pipelineStages.name });
  if (!row) return fail("That stage no longer exists.");
  await audit({ actorId: admin.id, action: "stage.delete", entityType: "pipeline_stage", entityId: stageId, summary: `deleted the pipeline stage ${row.name}` });
  refresh();
  return { ok: "Stage deleted." };
}

// Custom fields (admins) -----------------------------------------------------------

export async function addCustomFieldAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  const parsed = z
    .object({
      entity: z.enum(customFieldEntityEnum.enumValues),
      label: zName("Field name", 60),
      type: z.enum(customFieldTypeEnum.enumValues),
      options: zOpt(4000),
    })
    .safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { entity, label, type } = parsed.data;
  const options = hasChoices(type) ? parseOptions(parsed.data.options) : [];
  if (hasChoices(type) && options.length < 2) return fail("A list of choices needs at least two, separated by commas.");
  if (type === "file" && !FILE_FIELD_ENTITIES.includes(entity)) return fail(`${CUSTOM_FIELD_ENTITY_LABEL[entity]} have no attachments, so a file field has nothing to point at.`);
  const existing = await db
    .select({ label: customFields.label })
    .from(customFields)
    .where(and(eq(customFields.entity, entity), isNull(customFields.archivedAt)));
  if (existing.some((f) => f.label.toLowerCase() === label.toLowerCase())) return fail(`There is already a field called ${label}.`);
  if (existing.length >= MAX_CUSTOM_FIELDS) return fail(`That is the limit of ${MAX_CUSTOM_FIELDS} custom fields on ${CUSTOM_FIELD_ENTITY_LABEL[entity].toLowerCase()}. Archive one you no longer use.`);
  const [row] = await db
    .insert(customFields)
    .values({ entity, label, type, options, position: existing.length })
    .returning({ id: customFields.id });
  await audit({ actorId: admin.id, action: "custom_field.create", entityType: "custom_field", entityId: row.id, summary: `added the ${entity} field ${label}` });
  refresh();
  return { ok: `${label} added.` };
}

export async function updateCustomFieldAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  const parsed = z.object({ id: zId, label: zName("Field name", 60), options: zOpt(4000) }).safeParse(formValues(formData));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const [field] = await db.select().from(customFields).where(eq(customFields.id, parsed.data.id)).limit(1);
  if (!field) return fail("That field no longer exists.");
  const options = hasChoices(field.type) ? parseOptions(parsed.data.options) : [];
  if (hasChoices(field.type) && options.length < 2) return fail("A list of choices needs at least two, separated by commas.");
  await db.update(customFields).set({ label: parsed.data.label, options }).where(eq(customFields.id, field.id));
  await audit({ actorId: admin.id, action: "custom_field.update", entityType: "custom_field", entityId: field.id, summary: `updated the ${field.entity} field ${parsed.data.label}` });
  refresh();
  return { ok: "Saved." };
}

/** Archiving hides a field from forms. Values already entered are kept and return if it is restored. */
export async function setCustomFieldArchivedAction(fieldId: string, archived: boolean): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  if (!zId.safeParse(fieldId).success) return fail("That field could not be found.");
  const [row] = await db
    .update(customFields)
    .set({ archivedAt: archived ? new Date() : null })
    .where(eq(customFields.id, fieldId))
    .returning({ label: customFields.label, entity: customFields.entity });
  if (!row) return fail("That field no longer exists.");
  await audit({ actorId: admin.id, action: archived ? "custom_field.archive" : "custom_field.restore", entityType: "custom_field", entityId: fieldId, summary: `${archived ? "archived" : "restored"} the ${row.entity} field ${row.label}` });
  refresh();
  return {};
}

// Enquiry form switch (admins) -------------------------------------------------------

export async function setLeadFormEnabledAction(enabled: boolean): Promise<FormState> {
  const admin = await requireCan("settings", "edit");
  await db.update(workspace).set({ leadFormEnabled: enabled === true }).where(eq(workspace.id, 1));
  await audit({ actorId: admin.id, action: "workspace.lead_form", entityType: "workspace", entityId: "1", summary: `turned the public enquiry form ${enabled ? "on" : "off"}` });
  refresh();
  return {};
}

// CSV import -----------------------------------------------------------------------

const MAX_IMPORT_BYTES = 512 * 1024;
const MAX_IMPORT_ROWS = 2000;

async function readUpload(formData: FormData): Promise<{ rows: string[][] } | { error: string }> {
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a CSV file to import." };
  if (file.size > MAX_IMPORT_BYTES) return { error: "That file is larger than 500 KB. Split it into smaller files." };
  if (!/\.csv$/i.test(file.name)) return { error: "Save the spreadsheet as CSV and choose that file." };
  const rows = parseCsv(await file.text());
  if (rows.length < 2) return { error: "The file needs a header row and at least one row of data." };
  if (rows.length - 1 > MAX_IMPORT_ROWS) return { error: `Import up to ${MAX_IMPORT_ROWS} rows at a time.` };
  return { rows };
}

function importSummary(noun: string, imported: number, skipped: string[]): FormState {
  const done = `Imported ${imported} ${noun}${imported === 1 ? "" : "s"}.`;
  if (skipped.length === 0) return imported > 0 ? { ok: done } : { error: `No ${noun}s were found in the file.` };
  const shown = skipped.slice(0, 5).join("; ");
  const more = skipped.length > 5 ? `; and ${skipped.length - 5} more` : "";
  const detail = `Skipped ${skipped.length}: ${shown}${more}.`;
  return imported > 0 ? { ok: `${done} ${detail}` } : { error: `Nothing was imported. ${detail}` };
}

const validEmail = (v: string) => v === "" || (v.length <= 200 && z.email().safeParse(v).success);

export async function importLeadsAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("contacts", "create");
  const upload = await readUpload(formData);
  if ("error" in upload) return fail(upload.error);
  const { records, found } = readTable(upload.rows, {
    name: ["full name", "contact", "contact name", "lead", "lead name"],
    email: ["e-mail", "email address"],
    phone: ["telephone", "mobile", "phone number"],
    company: ["company name", "organisation", "organization", "business"],
    source: ["lead source"],
    message: ["notes", "note", "comments", "enquiry", "inquiry"],
  });
  if (!found.has("name")) return fail('The file needs a column called "Name".');

  const skipped: string[] = [];
  const values: (typeof leads.$inferInsert)[] = [];
  records.forEach((r, i) => {
    const row = i + 2;
    if (!r.name) skipped.push(`row ${row} has no name`);
    else if (r.name.length > 120) skipped.push(`row ${row} has a name longer than 120 characters`);
    else if (!validEmail(r.email.toLowerCase())) skipped.push(`row ${row} has an invalid email`);
    else {
      values.push({
        name: r.name,
        email: r.email.toLowerCase(),
        phone: r.phone.slice(0, 40),
        companyName: r.company.slice(0, 120),
        source: (r.source || "Import").slice(0, 80),
        message: r.message.slice(0, 5000),
        createdBy: user.id,
      });
    }
  });
  if (values.length > 0) {
    await db.transaction(async (tx) => {
      for (let i = 0; i < values.length; i += 500) await tx.insert(leads).values(values.slice(i, i + 500));
      await audit({ actorId: user.id, action: "lead.import", entityType: "lead", entityId: "import", summary: `imported ${values.length} leads from a file` }, tx);
    });
  }
  refresh();
  return importSummary("lead", values.length, skipped);
}

export async function importContactsAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await requireCan("contacts", "create");
  const upload = await readUpload(formData);
  if ("error" in upload) return fail(upload.error);
  const { records, found } = readTable(upload.rows, {
    name: ["full name", "contact", "contact name"],
    email: ["e-mail", "email address"],
    phone: ["telephone", "mobile", "phone number"],
    jobTitle: ["job title", "title", "role", "position"],
    company: ["company name", "organisation", "organization", "business", "client"],
    notes: ["note", "comments"],
  });
  if (!found.has("name")) return fail('The file needs a column called "Name".');

  const skipped: string[] = [];
  let imported = 0;
  await db.transaction(async (tx) => {
    const known = new Set(
      (await tx.select({ email: sql<string>`lower(${contacts.email})` }).from(contacts).where(sql`${contacts.email} <> ''`)).map((c) => c.email),
    );
    const companies = new Map<string, string | null>();
    for (const [i, r] of records.entries()) {
      const row = i + 2;
      const email = r.email.toLowerCase();
      if (!r.name) skipped.push(`row ${row} has no name`);
      else if (r.name.length > 120) skipped.push(`row ${row} has a name longer than 120 characters`);
      else if (!validEmail(email)) skipped.push(`row ${row} has an invalid email`);
      else if (email && known.has(email)) skipped.push(`row ${row} (${email}) is already a contact`);
      else {
        const companyName = r.company.slice(0, 120);
        const key = companyName.toLowerCase();
        if (companyName && !companies.has(key)) {
          companies.set(key, await resolveCompany(tx, { clientId: null, newCompany: companyName }, user));
        }
        await tx.insert(contacts).values({
          name: r.name,
          email,
          phone: r.phone.slice(0, 40),
          jobTitle: r.jobTitle.slice(0, 120),
          notes: r.notes.slice(0, 5000),
          clientId: companyName ? (companies.get(key) ?? null) : null,
          ownerId: user.id,
          createdBy: user.id,
        });
        if (email) known.add(email);
        imported += 1;
      }
    }
    if (imported > 0) {
      await audit({ actorId: user.id, action: "contact.import", entityType: "contact", entityId: "import", summary: `imported ${imported} contacts from a file` }, tx);
    }
  });
  refresh();
  return importSummary("contact", imported, skipped);
}
