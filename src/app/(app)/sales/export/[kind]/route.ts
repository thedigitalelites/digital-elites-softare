import { can, seesMoney } from "@/lib/access";
import { audit } from "@/lib/audit";
import { getCurrentUser, isReady } from "@/lib/auth";
import { toCsv, type CsvCell } from "@/lib/csv";
import { DEAL_STATUS_LABEL, LEAD_STATUS_LABEL, customValueText, dealRef, type CustomFieldDef } from "@/lib/sales";
import { listContacts, listCustomFields, listDeals, listLeads } from "@/lib/sales-data";
import { getWorkspace } from "@/lib/workspace";
import type { CustomValues } from "@/db/schema";

const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : "");
const custom = (defs: CustomFieldDef[], values: CustomValues): CsvCell[] => defs.map((def) => customValueText(def, values[def.id]));

/**
 * CSV downloads of deals, leads and contacts, for roles that may export them.
 * The deal value column is left out for roles that may not see money on deals.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ kind: string }> }) {
  const user = await getCurrentUser();
  const { kind } = await params;
  const area = kind === "deals" ? "deals" : kind === "leads" || kind === "contacts" ? "contacts" : null;
  if (!user || !isReady(user) || !area || !can(user, area, "export")) return new Response("Not found", { status: 404 });

  let rows: CsvCell[][];
  if (kind === "deals") {
    const [deals, defs, ws] = await Promise.all([
      listDeals(user, { status: "all" }),
      listCustomFields(user, { entity: "deal" }),
      getWorkspace(),
    ]);
    const money = seesMoney(user, "deals");
    rows = [
      ["Deal", "Name", "Company", "Contact", "Stage", "Status", ...(money ? ["Value", "Currency"] : []), "Expected close", "Closed", "Owner", "Source", "Lost reason", "Created", ...defs.map((d) => d.label)],
      ...deals.map((d) => [
        dealRef(d.number),
        d.title,
        d.clientName,
        d.contactName,
        d.stageName,
        DEAL_STATUS_LABEL[d.status],
        ...(money ? [(d.amount ?? 0) / 100, ws?.currency ?? ""] : []),
        d.expectedCloseDate,
        day(d.closedAt),
        d.ownerName,
        d.source,
        d.lostReason,
        day(d.createdAt),
        ...custom(defs, d.customValues),
      ]),
    ];
  } else if (kind === "leads") {
    const [leads, defs] = await Promise.all([listLeads(user), listCustomFields(user, { entity: "lead" })]);
    rows = [
      ["Name", "Email", "Phone", "Company", "Source", "Status", "Owner", "Message", "Disqualified reason", "Received", ...defs.map((d) => d.label)],
      ...leads.map((l) => [
        l.name,
        l.email,
        l.phone,
        l.companyName,
        l.source,
        LEAD_STATUS_LABEL[l.status],
        l.ownerName,
        l.message,
        l.disqualifiedReason,
        day(l.createdAt),
        ...custom(defs, l.customValues),
      ]),
    ];
  } else if (kind === "contacts") {
    const [contacts, defs] = await Promise.all([listContacts(user), listCustomFields(user, { entity: "contact" })]);
    rows = [
      ["Name", "Email", "Phone", "Job title", "Company", "Owner", "Notes", "Added", ...defs.map((d) => d.label)],
      ...contacts.map((c) => [c.name, c.email, c.phone, c.jobTitle, c.clientName, c.ownerName, c.notes, day(c.createdAt), ...custom(defs, c.customValues)]),
    ];
  } else {
    return new Response("Not found", { status: 404 });
  }

  await audit({
    actorId: user.id,
    action: `${kind.slice(0, -1)}.export`,
    entityType: kind === "deals" ? "deal" : kind === "leads" ? "lead" : "contact",
    entityId: "export",
    summary: `exported ${rows.length - 1} ${kind} to a file`,
  });

  // The byte-order mark makes spreadsheet apps read the file as UTF-8.
  return new Response(`﻿${toCsv(rows)}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${kind}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
